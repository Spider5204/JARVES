import csv
import io
import json
import os
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from functools import wraps
from pathlib import Path

import bleach
from flask import (
    Flask, abort, jsonify, redirect, render_template, request,
    send_file, session, url_for
)
from werkzeug.security import check_password_hash
from werkzeug.utils import secure_filename

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = Path(os.environ.get("WORKVAULT_DATA", BASE_DIR / "data")).resolve()
UPLOAD_DIR = DATA_DIR / "uploads"
DB_PATH = DATA_DIR / "workvault.db"
DATA_DIR.mkdir(parents=True, exist_ok=True)
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

SECRET_KEY = os.environ.get("WORKVAULT_SECRET")
PASSWORD = os.environ.get("WORKVAULT_PASSWORD")
PASSWORD_HASH = os.environ.get("WORKVAULT_PASSWORD_HASH")
if not SECRET_KEY:
    raise RuntimeError("Set WORKVAULT_SECRET before starting WorkVault.")
if not PASSWORD and not PASSWORD_HASH:
    raise RuntimeError("Set WORKVAULT_PASSWORD or WORKVAULT_PASSWORD_HASH before starting WorkVault.")

app = Flask(__name__)
app.secret_key = SECRET_KEY
app.config.update(
    MAX_CONTENT_LENGTH=100 * 1024 * 1024,
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=os.environ.get("WORKVAULT_HTTPS", "").lower() == "true",
)

ALLOWED_EXTENSIONS = {
    ".pdf", ".doc", ".docx", ".txt", ".md", ".rtf", ".csv",
    ".xls", ".xlsx", ".ppt", ".pptx", ".png", ".jpg", ".jpeg",
    ".gif", ".webp", ".zip"
}
SAFE_DOCUMENT_TAGS = {
    "p", "br", "strong", "b", "em", "i", "u", "h1", "h2", "h3",
    "ul", "ol", "li", "blockquote", "a"
}


@contextmanager
def get_db():
    connection = sqlite3.connect(DB_PATH)
    connection.row_factory = sqlite3.Row
    try:
        yield connection
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()


def init_db():
    with get_db() as connection:
        connection.execute("""
            CREATE TABLE IF NOT EXISTS items (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                kind TEXT NOT NULL,
                parent_id TEXT,
                stored_name TEXT,
                content TEXT,
                favorite INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
        """)
        connection.execute(
            "CREATE INDEX IF NOT EXISTS idx_items_parent ON items(parent_id)"
        )


def timestamp():
    return datetime.now(timezone.utc).isoformat()


def csrf_token():
    token = session.get("csrf_token")
    if not token:
        token = uuid.uuid4().hex
        session["csrf_token"] = token
    return token


def require_csrf():
    supplied = request.headers.get("X-CSRF-Token") or request.form.get("csrf")
    if not supplied or supplied != session.get("csrf_token"):
        abort(403)


def login_required(view):
    @wraps(view)
    def wrapped(*args, **kwargs):
        if not session.get("logged_in"):
            if request.path.startswith("/api/"):
                return jsonify(error="Authentication required"), 401
            return redirect(url_for("login"))
        return view(*args, **kwargs)
    return wrapped


def serialize_item(row):
    item = dict(row)
    item.pop("stored_name", None)
    item["favorite"] = bool(item["favorite"])
    return item


def folder_exists(folder_id):
    if not folder_id:
        return True
    with get_db() as connection:
        return connection.execute(
            "SELECT 1 FROM items WHERE id=? AND kind='folder'", (folder_id,)
        ).fetchone() is not None


def create_item(name, kind, parent_id=None, content=None, stored_name=None):
    name = (name or "").strip()
    if not name:
        return jsonify(error="A name is required."), 400
    if parent_id and not folder_exists(parent_id):
        return jsonify(error="The selected parent folder does not exist."), 400

    item_id = uuid.uuid4().hex
    created = timestamp()
    with get_db() as connection:
        connection.execute(
            """INSERT INTO items
               (id, name, kind, parent_id, stored_name, content, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            (item_id, name, kind, parent_id, stored_name, content, created, created)
        )
        row = connection.execute(
            "SELECT * FROM items WHERE id=?", (item_id,)
        ).fetchone()
    return jsonify(serialize_item(row)), 201


@app.after_request
def add_security_headers(response):
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "same-origin")
    response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    return response


@app.route("/login", methods=["GET", "POST"])
def login():
    error = None
    if request.method == "POST":
        supplied = request.form.get("password", "")
        valid = (
            check_password_hash(PASSWORD_HASH, supplied)
            if PASSWORD_HASH else supplied == PASSWORD
        )
        if valid:
            session.clear()
            session["logged_in"] = True
            csrf_token()
            return redirect(url_for("home"))
        error = "Incorrect password."
    return render_template("login.html", error=error)


@app.post("/logout")
@login_required
def logout():
    require_csrf()
    session.clear()
    return redirect(url_for("login"))


@app.get("/")
@login_required
def home():
    return render_template("index.html", csrf=csrf_token())


@app.get("/api/items")
@login_required
def list_items():
    query = request.args.get("q", "").strip()
    parent_id = request.args.get("parent") or None
    with get_db() as connection:
        if query:
            rows = connection.execute(
                """SELECT * FROM items WHERE name LIKE ?
                   ORDER BY kind='folder' DESC, updated_at DESC""",
                (f"%{query}%",)
            ).fetchall()
        elif request.args.get("favorites") == "1":
            rows = connection.execute(
                "SELECT * FROM items WHERE favorite=1 ORDER BY updated_at DESC"
            ).fetchall()
        else:
            rows = connection.execute(
                """SELECT * FROM items WHERE parent_id IS ?
                   ORDER BY kind='folder' DESC, name COLLATE NOCASE""",
                (parent_id,)
            ).fetchall()
    return jsonify([serialize_item(row) for row in rows])


@app.post("/api/folders")
@login_required
def create_folder():
    require_csrf()
    data = request.get_json(silent=True) or {}
    return create_item(data.get("name"), "folder", data.get("parent") or None)


@app.post("/api/documents")
@login_required
def create_document():
    require_csrf()
    data = request.get_json(silent=True) or {}
    name = data.get("name") or "Untitled document"
    parent_id = data.get("parent") or None
    initial_content = "<h2>Untitled document</h2><p>Start writing here...</p>"
    return create_item(name, "document", parent_id, initial_content)


@app.post("/api/spreadsheets")
@login_required
def create_spreadsheet():
    require_csrf()
    data = request.get_json(silent=True) or {}
    name = data.get("name") or "Untitled spreadsheet"
    parent_id = data.get("parent") or None
    grid = [["" for _ in range(5)] for _ in range(5)]
    return create_item(name, "spreadsheet", parent_id, json.dumps(grid))


@app.post("/api/upload")
@login_required
def upload():
    require_csrf()
    uploaded = request.files.get("file")
    parent_id = request.form.get("parent") or None
    if not uploaded or not uploaded.filename:
        return jsonify(error="Choose a file to upload."), 400
    if parent_id and not folder_exists(parent_id):
        return jsonify(error="The selected folder does not exist."), 400

    original_name = secure_filename(uploaded.filename)
    extension = Path(original_name).suffix.lower()
    if not original_name or extension not in ALLOWED_EXTENSIONS:
        return jsonify(error="This file type is not allowed."), 400

    stored_name = f"{uuid.uuid4().hex}{extension}"
    uploaded.save(UPLOAD_DIR / stored_name)
    return create_item(original_name, "file", parent_id, stored_name=stored_name)


@app.get("/api/item/<item_id>")
@login_required
def get_item(item_id):
    with get_db() as connection:
        row = connection.execute(
            "SELECT * FROM items WHERE id=?", (item_id,)
        ).fetchone()
    if not row:
        abort(404)
    item = serialize_item(row)
    item["content"] = row["content"]
    return jsonify(item)


@app.put("/api/item/<item_id>")
@login_required
def update_item(item_id):
    require_csrf()
    data = request.get_json(silent=True) or {}
    with get_db() as connection:
        row = connection.execute(
            "SELECT * FROM items WHERE id=?", (item_id,)
        ).fetchone()
        if not row:
            abort(404)
        name = (data.get("name", row["name"]) or row["name"]).strip()
        content = data.get("content", row["content"])
        if row["kind"] == "document" and isinstance(content, str):
            content = bleach.clean(
                content,
                tags=SAFE_DOCUMENT_TAGS,
                attributes={"a": ["href", "title"]},
                protocols={"http", "https", "mailto"},
                strip=True,
            )
        elif row["kind"] != "spreadsheet":
            content = row["content"]
        connection.execute(
            "UPDATE items SET name=?, content=?, updated_at=? WHERE id=?",
            (name, content, timestamp(), item_id)
        )
        updated = connection.execute(
            "SELECT * FROM items WHERE id=?", (item_id,)
        ).fetchone()
    return jsonify(serialize_item(updated))


@app.post("/api/item/<item_id>/favorite")
@login_required
def toggle_favorite(item_id):
    require_csrf()
    with get_db() as connection:
        row = connection.execute(
            "SELECT favorite FROM items WHERE id=?", (item_id,)
        ).fetchone()
        if not row:
            abort(404)
        value = 0 if row["favorite"] else 1
        connection.execute(
            "UPDATE items SET favorite=?, updated_at=? WHERE id=?",
            (value, timestamp(), item_id)
        )
    return jsonify(favorite=bool(value))


@app.delete("/api/item/<item_id>")
@login_required
def delete_item(item_id):
    require_csrf()
    with get_db() as connection:
        row = connection.execute(
            "SELECT * FROM items WHERE id=?", (item_id,)
        ).fetchone()
        if not row:
            abort(404)
        if row["kind"] == "folder":
            child = connection.execute(
                "SELECT 1 FROM items WHERE parent_id=? LIMIT 1", (item_id,)
            ).fetchone()
            if child:
                return jsonify(
                    error="This folder is not empty. Delete or move its contents first."
                ), 409
        if row["stored_name"]:
            (UPLOAD_DIR / row["stored_name"]).unlink(missing_ok=True)
        connection.execute("DELETE FROM items WHERE id=?", (item_id,))
    return jsonify(ok=True)


@app.get("/api/download/<item_id>")
@login_required
def download(item_id):
    with get_db() as connection:
        row = connection.execute(
            "SELECT * FROM items WHERE id=? AND kind='file'", (item_id,)
        ).fetchone()
    if not row or not row["stored_name"]:
        abort(404)
    return send_file(
        UPLOAD_DIR / row["stored_name"],
        as_attachment=True,
        download_name=row["name"]
    )


@app.get("/api/preview/<item_id>")
@login_required
def preview(item_id):
    with get_db() as connection:
        row = connection.execute(
            "SELECT * FROM items WHERE id=? AND kind='file'", (item_id,)
        ).fetchone()
    if not row or not row["stored_name"]:
        abort(404)
    return send_file(
        UPLOAD_DIR / row["stored_name"],
        as_attachment=False,
        download_name=row["name"]
    )


@app.get("/api/export/<item_id>.csv")
@login_required
def export_csv(item_id):
    with get_db() as connection:
        row = connection.execute(
            "SELECT * FROM items WHERE id=? AND kind='spreadsheet'", (item_id,)
        ).fetchone()
    if not row:
        abort(404)
    grid = json.loads(row["content"] or "[]")
    output = io.StringIO()
    csv.writer(output).writerows(grid)
    memory_file = io.BytesIO(output.getvalue().encode("utf-8-sig"))
    memory_file.seek(0)
    filename = secure_filename(row["name"]) or "spreadsheet"
    return send_file(
        memory_file, as_attachment=True, download_name=f"{filename}.csv",
        mimetype="text/csv"
    )


@app.errorhandler(413)
def file_too_large(_error):
    return jsonify(error="The upload exceeds the 100 MB limit."), 413


init_db()

if __name__ == "__main__":
    print("WorkVault running at http://127.0.0.1:5000")
    app.run(
        host="127.0.0.1",
        port=int(os.environ.get("PORT", "5000")),
        debug=False
    )
