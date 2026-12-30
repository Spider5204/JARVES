# JARVES — WorkVault

A private, single-user work dashboard built with Flask, SQLite, and vanilla JavaScript. It supports folders, uploads, PDF preview, document editing, spreadsheet editing, search, favourites, downloads, and CSV export.

## Requirements

- Python 3.10+
- A modern browser

## Run locally (Windows PowerShell)

~~~powershell
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
$env:WORKVAULT_PASSWORD = "choose-a-long-password"
$env:WORKVAULT_SECRET = "replace-with-a-long-random-secret"
python app.py
~~~

Open http://127.0.0.1:5000.

On macOS/Linux:

~~~bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
export WORKVAULT_PASSWORD="choose-a-long-password"
export WORKVAULT_SECRET="replace-with-a-long-random-secret"
python app.py
~~~

## Run with Docker

~~~bash
docker build -t workvault .
docker run -d --name workvault -p 5000:5000 \
  -e WORKVAULT_PASSWORD='choose-a-long-password' \
  -e WORKVAULT_SECRET='replace-with-a-long-random-secret' \
  -v workvault-data:/app/data workvault
~~~

Open http://localhost:5000.

## Deploy online

Use a Python-capable host (Render, Railway, or a VPS) with start command gunicorn app:app. Configure WORKVAULT_PASSWORD, WORKVAULT_SECRET, and WORKVAULT_DATA to a persistent mounted disk path such as /var/data. Set WORKVAULT_HTTPS=true when the public endpoint uses HTTPS. Enable HTTPS and back up the complete data directory. Do not commit .env or data/.

## Current scope and limitations

- Rich-text documents are stored as HTML in SQLite; this is not a complete Microsoft Word/DOCX-compatible editor.
- Spreadsheet editing uses a simple grid and exports CSV; XLSX import/export and formulas are not implemented.
- PDFs can be previewed in the browser; other supported uploads can be downloaded.
- This is a single-user starter, not a multi-user team drive.
- Non-empty folder deletion is blocked.
- Uploads are limited to 100 MB.
- The app refuses to start unless a password (or password hash) and a separate secret key are configured.

## Project structure

~~~text
app.py
requirements.txt
Dockerfile
.env.example
templates/  # HTML pages
static/     # CSS and JavaScript
data/       # created at runtime; never commit
~~~
