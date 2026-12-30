const $ = (selector) => document.querySelector(selector);
let parent = null;
let view = "home";
let current = null;
let grid = [];

async function api(url, options = {}) {
  const headers = { ...(options.headers || {}), "X-CSRF-Token": window.WORKVAULT_CSRF };
  if (options.body && typeof options.body !== "string" && !(options.body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(options.body);
  }
  const response = await fetch(url, { ...options, headers });
  let data = {};
  try { data = await response.json(); } catch (_) {}
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}

function toast(message) {
  $("#toast").textContent = message;
  $("#toast").classList.remove("hidden");
  clearTimeout(window.toastTimer);
  window.toastTimer = setTimeout(() => $("#toast").classList.add("hidden"), 2600);
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

function fileIcon(item) {
  if (item.kind === "folder") return ["▰", "folder"];
  if (item.kind === "document") return ["▤", "doc"];
  if (item.kind === "spreadsheet") return ["▦", "sheet"];
  const extension = (item.name.split(".").pop() || "").toLowerCase();
  return extension === "pdf" ? ["PDF", "pdf"] : ["↧", "file"];
}

async function loadItems() {
  try {
    let url = view === "favorites"
      ? "/api/items?favorites=1"
      : "/api/items?parent=" + encodeURIComponent(parent || "");
    const query = $("#search").value.trim();
    if (query) url = "/api/items?q=" + encodeURIComponent(query);

    const items = await api(url);
    $("#pageTitle").textContent = view === "favorites"
      ? "Favourites" : query ? "Search results" : "My workspace";

    $("#crumbs").innerHTML = parent
      ? '<button class="crumb" id="rootCrumb">My workspace</button> / <span>Folder</span>'
      : "";
    if (parent) $("#rootCrumb").onclick = () => { parent = null; loadItems(); };

    const area = $("#content");
    if (!items.length) {
      area.innerHTML = `
        <div class="empty">
          <div class="empty-icon">${query ? "⌕" : "▱"}</div>
          <h2>${query ? "No matching files" : "Your workspace is empty"}</h2>
          <p>${query ? "Try another search term." : "Create a document, spreadsheet or folder, or upload your existing files."}</p>
          <button class="primary" id="emptyNew">＋ Create your first item</button>
        </div>`;
      $("#emptyNew").onclick = openModal;
      return;
    }

    area.innerHTML = `
      <div class="section-head">
        <b>${query ? "Search results" : view === "favorites" ? "Saved favourites" : "Your files"}</b>
        <span>${items.length} item${items.length === 1 ? "" : "s"}</span>
      </div>
      <div class="file-grid">
        ${items.map((item) => {
          const [symbol, className] = fileIcon(item);
          const kindName = item.kind === "folder" ? "Folder"
            : item.kind === "document" ? "Document"
            : item.kind === "spreadsheet" ? "Spreadsheet" : "File";
          return `
            <article class="file-card" data-id="${escapeHtml(item.id)}">
              <div class="card-top">
                <span class="file-icon ${className}">${symbol}</span>
                <button class="star ${item.favorite ? "on" : ""}" data-fav="${escapeHtml(item.id)}" title="Favourite" aria-label="Toggle favourite">${item.favorite ? "★" : "☆"}</button>
              </div>
              <button class="file-title" data-open="${escapeHtml(item.id)}">${escapeHtml(item.name)}</button>
              <div class="file-meta">${kindName} · ${new Date(item.updated_at).toLocaleDateString()}</div>
              <div class="card-actions">
                <button data-open="${escapeHtml(item.id)}">Open</button>
                <button data-delete="${escapeHtml(item.id)}">Delete</button>
              </div>
            </article>`;
        }).join("")}
      </div>`;

    area.querySelectorAll("[data-open]").forEach((button) => {
      button.onclick = () => openItem(button.dataset.open);
    });
    area.querySelectorAll("[data-fav]").forEach((button) => {
      button.onclick = async () => {
        try {
          await api("/api/item/" + button.dataset.fav + "/favorite", { method: "POST" });
          await loadItems();
        } catch (error) { toast(error.message); }
      };
    });
    area.querySelectorAll("[data-delete]").forEach((button) => {
      button.onclick = async () => {
        if (!confirm("Delete this item? This cannot be undone.")) return;
        try {
          await api("/api/item/" + button.dataset.delete, { method: "DELETE" });
          toast("Item deleted");
          await loadItems();
        } catch (error) { toast(error.message); }
      };
    });
  } catch (error) {
    toast(error.message);
  }
}

function openModal() { $("#modal").classList.remove("hidden"); }
function closeModal() { $("#modal").classList.add("hidden"); }

async function createItem(kind) {
  const defaults = {
    folder: "New folder",
    document: "Untitled document",
    spreadsheet: "Untitled spreadsheet"
  };
  const name = prompt(kind === "folder" ? "Folder name"
    : kind === "document" ? "Document name" : "Spreadsheet name", defaults[kind]);
  if (!name || !name.trim()) return;

  try {
    const endpoint = kind === "folder" ? "/api/folders"
      : kind === "document" ? "/api/documents" : "/api/spreadsheets";
    const item = await api(endpoint, {
      method: "POST",
      body: { name: name.trim(), parent }
    });
    closeModal();
    if (kind !== "folder") await openItem(item.id);
    else await loadItems();
  } catch (error) {
    toast(error.message);
  }
}

async function openItem(id) {
  try {
    const item = await api("/api/item/" + id);
    if (item.kind === "folder") {
      parent = id;
      view = "home";
      $("#search").value = "";
      await loadItems();
      return;
    }
    if (item.kind === "file") {
      const extension = item.name.split(".").pop().toLowerCase();
      if (extension === "pdf") window.open("/api/preview/" + id, "_blank", "noopener");
      else window.location.href = "/api/download/" + id;
      return;
    }

    current = item;
    $("#editor").classList.remove("hidden");
    $(".app-shell").classList.add("in-editor");
    $("#editorName").value = item.name;
    $("#saveStatus").textContent = "Saved";
    $("#docArea").classList.toggle("hidden", item.kind !== "document");
    $("#docToolbar").classList.toggle("hidden", item.kind !== "document");
    $("#sheetArea").classList.toggle("hidden", item.kind !== "spreadsheet");

    if (item.kind === "document") {
      $("#docArea").innerHTML = item.content || "";
    } else {
      try { grid = JSON.parse(item.content || "[]"); }
      catch (_) { grid = [[""]]; }
      if (!Array.isArray(grid) || !grid.length) grid = [[""]];
      renderGrid();
    }
  } catch (error) {
    toast(error.message);
  }
}

function renderGrid() {
  const table = $("#sheetTable");
  table.innerHTML = grid.map((row, rowIndex) => `
    <tr>
      <th>${rowIndex + 1}</th>
      ${row.map((value, columnIndex) => `
        <td contenteditable="true" data-r="${rowIndex}" data-c="${columnIndex}">${escapeHtml(value)}</td>
      `).join("")}
    </tr>`
  ).join("");
  table.querySelectorAll("td").forEach((cell) => {
    cell.addEventListener("input", () => {
      grid[Number(cell.dataset.r)][Number(cell.dataset.c)] = cell.textContent;
      $("#saveStatus").textContent = "Unsaved changes";
    });
  });
}

async function saveCurrentItem() {
  if (!current) return;
  const content = current.kind === "document" ? $("#docArea").innerHTML : JSON.stringify(grid);
  try {
    await api("/api/item/" + current.id, {
      method: "PUT",
      body: { name: $("#editorName").value, content }
    });
    current.name = $("#editorName").value;
    $("#saveStatus").textContent = "Saved just now";
    toast("Saved successfully");
  } catch (error) {
    toast(error.message);
  }
}

function closeEditor() {
  if (!current) return;
  if (!confirm("Return to your files? Save changes first if needed.")) return;
  $("#editor").classList.add("hidden");
  $(".app-shell").classList.remove("in-editor");
  current = null;
  loadItems();
}

$("#newButton").onclick = openModal;
$("#closeModal").onclick = closeModal;
$("#makeDoc").onclick = () => createItem("document");
$("#makeSheet").onclick = () => createItem("spreadsheet");
$("#makeFolder").onclick = () => createItem("folder");
$("#newDocSide").onclick = () => createItem("document");
$("#newSheetSide").onclick = () => createItem("spreadsheet");
$("#uploadTrigger").onclick = () => $("#fileInput").click();

$("#fileInput").onchange = async (event) => {
  for (const file of event.target.files) {
    const formData = new FormData();
    formData.append("file", file);
    formData.append("parent", parent || "");
    try {
      await api("/api/upload", { method: "POST", body: formData });
      toast("Uploaded " + file.name);
    } catch (error) {
      toast(error.message);
    }
  }
  event.target.value = "";
  closeModal();
  await loadItems();
};

$("#saveButton").onclick = saveCurrentItem;
$("#backToFiles").onclick = closeEditor;
$("#docArea").addEventListener("input", () => {
  $("#saveStatus").textContent = "Unsaved changes";
});
$("#editorName").addEventListener("input", () => {
  $("#saveStatus").textContent = "Unsaved changes";
});
$("#docToolbar").onclick = (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  document.execCommand(button.dataset.cmd, false, button.dataset.value || null);
  $("#docArea").focus();
  $("#saveStatus").textContent = "Unsaved changes";
};
$("#addRow").onclick = () => {
  grid.push(Array(grid[0]?.length || 5).fill(""));
  renderGrid();
  $("#saveStatus").textContent = "Unsaved changes";
};
$("#addCol").onclick = () => {
  grid.forEach((row) => row.push(""));
  renderGrid();
  $("#saveStatus").textContent = "Unsaved changes";
};
$("#exportCsv").onclick = () => {
  if (current) window.location.href = "/api/export/" + current.id + ".csv";
};
$("#search").oninput = () => {
  view = "home";
  parent = null;
  clearTimeout(window.searchTimer);
  window.searchTimer = setTimeout(loadItems, 220);
};

document.querySelectorAll("[data-view]").forEach((button) => {
  button.onclick = () => {
    view = button.dataset.view;
    parent = null;
    $("#search").value = "";
    document.querySelectorAll(".nav").forEach((nav) => nav.classList.remove("active"));
    button.classList.add("active");
    loadItems();
  };
});

loadItems();
