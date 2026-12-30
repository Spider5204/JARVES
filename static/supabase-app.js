(() => {
  "use strict";

  const cfg = window.WORKVAULT_CONFIG;
  if (!window.supabase?.createClient || !cfg) {
    document.body.textContent = "WorkVault configuration or Supabase library failed to load.";
    return;
  }
  if (!window.XLSX) {
    document.body.textContent = "The spreadsheet engine could not load. Refresh the page and check your internet connection.";
    return;
  }

  const db = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_PUBLISHABLE_KEY);
  const bucket = cfg.STORAGE_BUCKET || "workvault-files";
  const $ = (selector) => document.querySelector(selector);
  const state = {
    user: null,
    view: "files",
    folder: null,
    item: null,
    editorKind: null,
    workbook: null,
    activeSheet: null,
    selectedCell: { r: 0, c: 0 },
    sheet: [],
    dirty: false,
    importedFile: null,
    blob: null,
    blobUrl: null,
    clipboard: ""
  };

  const allowed = new Set("pdf doc docx txt md rtf csv xls xlsx ppt pptx png jpg jpeg gif webp zip".split(" "));
  const spreadsheetExtensions = new Set(["csv", "xls", "xlsx"]);

  function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[char]);
  }

  function notify(message, bad = false) {
    const toast = $("#toast");
    toast.textContent = message;
    toast.classList.toggle("bad", bad);
    toast.classList.remove("hidden");
    clearTimeout(window.workVaultToastTimer);
    window.workVaultToastTimer = setTimeout(() => toast.classList.add("hidden"), 3500);
  }

  function authMessage(message, bad = false) {
    $("#authMessage").textContent = message;
    $("#authMessage").classList.toggle("bad-text", bad);
  }

  function markDirty(value) {
    state.dirty = value;
    $("#saveState").textContent = value ? "Unsaved changes" : "Saved";
    $("#saveState").classList.toggle("unsaved", value);
    if ($("#sheetStatus")) $("#sheetStatus").textContent = value ? "Changes not saved" : "Ready";
  }

  function showAuth(message = "") {
    state.user = null;
    $("#appView").classList.add("hidden");
    $("#editorView").classList.add("hidden");
    $("#authView").classList.remove("hidden");
    authMessage(message);
  }

  function showApp(user) {
    state.user = user;
    $("#authView").classList.add("hidden");
    $("#editorView").classList.add("hidden");
    $("#appView").classList.remove("hidden");
    $("#userEmail").textContent = user.email || "Signed in";
    $("#userAvatar").textContent = (user.email || "U").slice(0, 1).toUpperCase();
    loadItems();
  }

  let authMode = "signin";
  $("#toggleAuth").addEventListener("click", () => {
    authMode = authMode === "signin" ? "signup" : "signin";
    const signup = authMode === "signup";
    $("#authTitle").textContent = signup ? "Create your account" : "Welcome back";
    $("#authDescription").textContent = signup
      ? "Create an account for your private workspace."
      : "Sign in to access your documents and files.";
    $("#authSubmit").textContent = signup ? "Create account" : "Sign in";
    $("#authPassword").autocomplete = signup ? "new-password" : "current-password";
    authMessage("");
  });

  $("#authForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const email = $("#authEmail").value.trim();
    const password = $("#authPassword").value;
    const button = $("#authSubmit");
    button.disabled = true;
    authMessage(authMode === "signup" ? "Creating account…" : "Signing in…");
    try {
      if (authMode === "signup") {
        const { data, error } = await db.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: window.location.href.split("#")[0] }
        });
        if (error) throw error;
        if (data.session) showApp(data.user);
        else authMessage("Account created. Check your email for the verification link, then sign in.");
      } else {
        const { data, error } = await db.auth.signInWithPassword({ email, password });
        if (error) throw error;
        showApp(data.user);
      }
    } catch (error) {
      authMessage(error.message || "Authentication failed.", true);
    } finally {
      button.disabled = false;
    }
  });

  $("#forgotPassword").addEventListener("click", async () => {
    const email = $("#authEmail").value.trim();
    if (!email) return authMessage("Enter your email address first.", true);
    const { error } = await db.auth.resetPasswordForEmail(email, {
      redirectTo: window.location.href.split("#")[0]
    });
    authMessage(
      error ? error.message : "Password reset instructions have been sent if this email belongs to an account.",
      !!error
    );
  });

  $("#signOut").addEventListener("click", async () => {
    const { error } = await db.auth.signOut();
    if (error) notify(error.message, true);
    else showAuth("You have signed out.");
  });

  function fileIcon(item) {
    if (item.kind === "folder") return ["▰", "folder"];
    if (item.kind === "document") return ["▤", "doc"];
    if (item.kind === "spreadsheet") return ["▦", "sheet"];
    const extension = (item.name.split(".").pop() || "").toLowerCase();
    if (extension === "pdf") return ["PDF", "pdf"];
    if (["xls", "xlsx", "csv"].includes(extension)) return ["XLS", "sheet"];
    if (["doc", "docx", "txt", "rtf", "md"].includes(extension)) return ["DOC", "doc"];
    return ["↧", "file"];
  }

  async function loadBreadcrumbs() {
    const container = $("#breadcrumbs");
    const trail = [];
    let cursor = state.folder;
    while (cursor && trail.length < 30) {
      const { data, error } = await db.from("workvault_items")
        .select("id,name,parent_id")
        .eq("id", cursor)
        .eq("user_id", state.user.id)
        .maybeSingle();
      if (error || !data) break;
      trail.unshift(data);
      cursor = data.parent_id;
    }

    container.innerHTML = "";
    const root = document.createElement("button");
    root.className = "crumb-button";
    root.textContent = "All files";
    root.onclick = () => { state.folder = null; state.view = "files"; loadItems(); };
    container.append(root);
    trail.forEach((folder, index) => {
      const separator = document.createElement("span");
      separator.className = "crumb-sep";
      separator.textContent = "/";
      container.append(separator);
      if (index === trail.length - 1) {
        const current = document.createElement("span");
        current.className = "crumb-current";
        current.textContent = folder.name;
        container.append(current);
      } else {
        const button = document.createElement("button");
        button.className = "crumb-button";
        button.textContent = folder.name;
        button.onclick = () => { state.folder = folder.id; loadItems(); };
        container.append(button);
      }
    });
  }

  async function loadItems() {
    if (!state.user) return;
    const area = $("#fileArea");
    area.innerHTML = '<div class="loading-state">Loading…</div>';
    const term = $("#searchInput").value.trim();
    let query = db.from("workvault_items").select("*").eq("user_id", state.user.id);

    if (term) {
      query = query.ilike("name", "%" + term.replace(/[%_]/g, "\\$&") + "%");
      $("#pageTitle").textContent = "Search results";
    } else if (state.view === "favorites") {
      query = query.eq("favorite", true);
      $("#pageTitle").textContent = "Favourites";
    } else {
      query = state.folder ? query.eq("parent_id", state.folder) : query.is("parent_id", null);
      $("#pageTitle").textContent = state.folder ? "Folder contents" : "All files";
    }

    const { data: items, error } = await query.order("kind").order("name");
    if (error) {
      area.innerHTML = '<div class="setup-warning"><h2>Supabase setup is not finished</h2><p>Run <strong>supabase/schema.sql</strong> in your Supabase SQL Editor, then reload this page.</p><p class="small-error"></p></div>';
      area.querySelector(".small-error").textContent = error.message;
      return;
    }

    await loadBreadcrumbs();
    const list = items || [];
    if (!list.length) {
      area.innerHTML = '<div class="empty-state"><div class="empty-art">▱</div><h2>Your workspace is ready</h2><p>Create a folder, start a document or spreadsheet, or upload your existing files.</p><button class="button primary" id="emptyCreate" type="button">＋ Create something</button></div>';
      $("#emptyCreate").onclick = openCreate;
      return;
    }

    area.innerHTML = '<div class="section-heading"><b>' +
      (term ? "Search matches" : state.view === "favorites" ? "Your favourites" : "Your files") +
      '</b><span>' + list.length + ' item' + (list.length === 1 ? "" : "s") + '</span></div><div class="file-grid">' +
      list.map((item) => {
        const [symbol, kind] = fileIcon(item);
        return '<article class="file-card"><div class="file-card-top"><span class="kind-icon ' + kind + '">' + symbol +
          '</span><button class="favorite-button ' + (item.favorite ? "on" : "") + '" data-fav="' + esc(item.id) + '">' +
          (item.favorite ? "★" : "☆") + '</button></div><button class="file-name" data-open="' + esc(item.id) + '">' +
          esc(item.name) + '</button><div class="file-meta">' + esc(item.kind) + ' · ' +
          new Date(item.updated_at).toLocaleDateString() + '</div><div class="file-actions">' +
          '<button data-open="' + esc(item.id) + '">Open</button><button data-rename="' + esc(item.id) +
          '">Rename</button><button data-delete="' + esc(item.id) + '">Delete</button></div></article>';
      }).join("") + '</div>';

    area.querySelectorAll("[data-open]").forEach((button) => button.onclick = () => openItem(button.dataset.open));
    area.querySelectorAll("[data-fav]").forEach((button) => button.onclick = () => toggleFavorite(button.dataset.fav));
    area.querySelectorAll("[data-rename]").forEach((button) => button.onclick = () => renameItem(button.dataset.rename));
    area.querySelectorAll("[data-delete]").forEach((button) => button.onclick = () => deleteItem(button.dataset.delete));
  }

  function openCreate() { $("#createDialog").classList.remove("hidden"); }

  async function createItem(kind) {
    const defaults = { folder: "New folder", document: "Untitled document", spreadsheet: "Book1" };
    const name = window.prompt(
      kind === "folder" ? "Folder name:" : kind === "document" ? "Document name:" : "Spreadsheet name:",
      defaults[kind]
    );
    if (!name || !name.trim()) return;

    let content = null;
    if (kind === "document") content = "<h2>Untitled document</h2><p>Start writing here…</p>";
    if (kind === "spreadsheet") {
      const initial = Array.from({ length: 40 }, () => Array(20).fill(""));
      content = JSON.stringify({ format: "workvault-grid-v1", sheets: [{ name: "Sheet1", data: initial }] });
    }

    const { data, error } = await db.from("workvault_items").insert({
      user_id: state.user.id,
      parent_id: state.folder,
      name: name.trim(),
      kind,
      content
    }).select().single();

    if (error) return notify(error.message, true);
    $("#createDialog").classList.add("hidden");
    if (kind === "folder") loadItems();
    else openItem(data.id);
  }

  function makeWorkbookFromSavedContent(content) {
    let saved;
    try { saved = JSON.parse(content || "[]"); } catch (_) { saved = []; }
    const workbook = XLSX.utils.book_new();

    const makeSheet = (data) => {
      const rows = Array.isArray(data) && data.length ? data : [[""]];
      const worksheet = XLSX.utils.aoa_to_sheet(rows);
      rows.forEach((row, r) => (row || []).forEach((value, col) => {
        if (typeof value === "string" && value.startsWith("=") && value.length > 1) {
          const address = XLSX.utils.encode_cell({ r, c: col });
          worksheet[address] = { t: "n", f: value.slice(1) };
        }
      }));
      return worksheet;
    };

    if (Array.isArray(saved)) {
      const sheet = makeSheet(saved);
      XLSX.utils.book_append_sheet(workbook, sheet, "Sheet1");
    } else if (saved && Array.isArray(saved.sheets)) {
      saved.sheets.forEach((entry, index) => {
        const sheet = makeSheet(entry.data);
        const baseName = String(entry.name || ("Sheet" + (index + 1))).slice(0, 31);
        let name = baseName || ("Sheet" + (index + 1));
        let suffix = 1;
        while (workbook.SheetNames.includes(name)) {
          const tail = "_" + suffix++;
          name = baseName.slice(0, 31 - tail.length) + tail;
        }
        XLSX.utils.book_append_sheet(workbook, sheet, name);
      });
    } else {
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([[""]]), "Sheet1");
    }

    if (!workbook.SheetNames.length) XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([[""]]), "Sheet1");
    return workbook;
  }

  function worksheetToSavedData(workbook) {
    return {
      format: "workvault-grid-v1",
      sheets: workbook.SheetNames.map((name) => {
        const worksheet = workbook.Sheets[name];
        const range = worksheet["!ref"] ? XLSX.utils.decode_range(worksheet["!ref"]) : { s: { r: 0, c: 0 }, e: { r: 39, c: 19 } };
        const data = [];
        for (let row = range.s.r; row <= range.e.r; row++) {
          const values = [];
          for (let col = range.s.c; col <= range.e.c; col++) {
            const cell = worksheet[XLSX.utils.encode_cell({ r: row, c: col })];
            values.push(cell ? (cell.f ? "=" + cell.f : cell.v ?? "") : "");
          }
          data.push(values);
        }
        return { name, data };
      })
    };
  }

  async function openItem(id) {
    const { data: item, error } = await db.from("workvault_items")
      .select("*").eq("id", id).eq("user_id", state.user.id).single();
    if (error) return notify(error.message, true);

    if (item.kind === "folder") {
      state.folder = item.id;
      state.view = "files";
      $("#searchInput").value = "";
      return loadItems();
    }

    if (item.kind === "file") return openFile(item);

    state.item = item;
    state.importedFile = null;
    state.editorKind = item.kind;
    $("#appView").classList.add("hidden");
    $("#editorView").classList.remove("hidden");
    $("#editorName").value = item.name;

    const isDocument = item.kind === "document";
    $("#documentEditor").classList.toggle("hidden", !isDocument);
    $("#documentToolbar").classList.toggle("hidden", !isDocument);
    $("#spreadsheetEditor").classList.toggle("hidden", isDocument);

    if (isDocument) {
      $("#documentEditor").innerHTML = window.DOMPurify
        ? DOMPurify.sanitize(item.content || "", { USE_PROFILES: { html: true } })
        : esc(item.content || "");
    } else {
      state.workbook = makeWorkbookFromSavedContent(item.content);
      state.activeSheet = state.workbook.SheetNames[0];
      state.selectedCell = { r: 0, c: 0 };
      renderWorkbook();
    }
    markDirty(false);
  }

  async function openFile(item) {
    const extension = (item.name.split(".").pop() || "").toLowerCase();
    const { data: blob, error } = await db.storage.from(bucket).download(item.storage_path);
    if (error) return notify(error.message, true);

    if (spreadsheetExtensions.has(extension)) {
      try {
        const bytes = await blob.arrayBuffer();
        state.workbook = XLSX.read(bytes, {
          type: "array",
          cellStyles: true,
          cellFormula: true,
          cellDates: true,
          dense: false
        });
        if (!state.workbook.SheetNames.length) throw new Error("This spreadsheet contains no worksheets.");
        state.item = item;
        state.importedFile = {
          storagePath: item.storage_path,
          extension,
          originalName: item.name,
          mimeType: item.mime_type || blob.type
        };
        state.editorKind = "spreadsheet";
        state.activeSheet = state.workbook.SheetNames[0];
        state.selectedCell = { r: 0, c: 0 };
        $("#appView").classList.add("hidden");
        $("#editorView").classList.remove("hidden");
        $("#editorName").value = item.name;
        $("#documentEditor").classList.add("hidden");
        $("#documentToolbar").classList.add("hidden");
        $("#spreadsheetEditor").classList.remove("hidden");
        renderWorkbook();
        markDirty(false);
      } catch (parseError) {
        notify("Could not read this spreadsheet: " + parseError.message, true);
      }
      return;
    }

    state.blob = blob;
    if (state.blobUrl) URL.revokeObjectURL(state.blobUrl);
    state.blobUrl = URL.createObjectURL(blob);
    if (extension === "pdf") {
      $("#previewName").textContent = item.name;
      $("#pdfPreview").src = state.blobUrl;
      $("#previewDialog").classList.remove("hidden");
    } else {
      const link = document.createElement("a");
      link.href = state.blobUrl;
      link.download = item.name;
      link.click();
    }
  }

  function activeWorksheet() {
    if (!state.workbook || !state.activeSheet) return null;
    return state.workbook.Sheets[state.activeSheet];
  }

  function cellAddress(row, col) {
    return XLSX.utils.encode_cell({ r: row, c: col });
  }

  function columnLabel(index) {
    let label = "";
    let value = index + 1;
    while (value > 0) {
      const remainder = (value - 1) % 26;
      label = String.fromCharCode(65 + remainder) + label;
      value = Math.floor((value - 1) / 26);
    }
    return label;
  }

  function getCellDisplay(cell) {
    if (!cell) return "";
    if (cell.f && (cell.v === undefined || cell.v === null)) return "=" + cell.f;
    if (cell.z && typeof cell.v === "number") {
      try { return XLSX.SSF.format(cell.z, cell.v); } catch (_) {}
    }
    if (cell.w !== undefined && cell.w !== null && cell.w !== "") return String(cell.w);
    return cell.v === undefined || cell.v === null ? "" : String(cell.v);
  }

  function updateWorksheetCell(row, col, rawValue) {
    const worksheet = activeWorksheet();
    if (!worksheet) return;
    const address = cellAddress(row, col);
    const previous = worksheet[address] || {};
    const cell = { ...previous };
    delete cell.v;
    delete cell.w;
    delete cell.f;
    delete cell.F;
    delete cell.t;

    const value = String(rawValue ?? "");
    if (value === "") {
      if (cell.s || cell.z) {
        cell.t = "z";
        worksheet[address] = cell;
      } else {
        delete worksheet[address];
      }
    } else if (value.startsWith("=") && value.length > 1) {
      cell.f = value.slice(1);
      cell.t = "n";
      worksheet[address] = cell;
    } else if (value.trim() !== "" && Number.isFinite(Number(value.trim()))) {
      cell.t = "n";
      cell.v = Number(value);
      worksheet[address] = cell;
    } else if (value === "TRUE" || value === "FALSE") {
      cell.t = "b";
      cell.v = value === "TRUE";
      worksheet[address] = cell;
    } else {
      cell.t = "s";
      cell.v = value;
      worksheet[address] = cell;
    }

    const oldRange = worksheet["!ref"]
      ? XLSX.utils.decode_range(worksheet["!ref"])
      : { s: { r: 0, c: 0 }, e: { r: 0, c: 0 } };
    oldRange.s.r = Math.min(oldRange.s.r, row);
    oldRange.s.c = Math.min(oldRange.s.c, col);
    oldRange.e.r = Math.max(oldRange.e.r, row);
    oldRange.e.c = Math.max(oldRange.e.c, col);
    worksheet["!ref"] = XLSX.utils.encode_range(oldRange);
  }

  function showSelectedCell(row, col) {
    state.selectedCell = { r: row, c: col };
    $("#cellNameBox").value = columnLabel(col) + (row + 1);
    const cell = activeWorksheet()?.[cellAddress(row, col)];
    $("#formulaInput").value = cell?.f ? "=" + cell.f : cell?.v ?? "";
    const formats = { General: "", Number: "0.00", Currency: "$#,##0.00", Percentage: "0.00%", Date: "yyyy-mm-dd", Text: "@" };
    const formatName = Object.keys(formats).find((name) => (formats[name] || "") === (cell?.z || ""));
    if ($("#numberFormatSelect")) $("#numberFormatSelect").value = formatName || "General";
    $("#sheetTable").querySelectorAll(".selected-cell").forEach((node) => node.classList.remove("selected-cell"));
    const selected = $("#sheetTable").querySelector('[data-cell="' + row + "-" + col + '"]');
    if (selected) selected.classList.add("selected-cell");
  }

  function renderWorkbookTabs() {
    const tabs = $("#sheetTabs");
    tabs.innerHTML = "";
    state.workbook.SheetNames.forEach((name) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "sheet-tab" + (name === state.activeSheet ? " active" : "");
      button.textContent = name;
      button.addEventListener("click", () => {
        state.activeSheet = name;
        state.selectedCell = { r: 0, c: 0 };
        renderWorkbook();
      });
      tabs.append(button);
    });
  }

  function renderWorkbook() {
    const worksheet = activeWorksheet();
    if (!worksheet) return;
    const range = worksheet["!ref"]
      ? XLSX.utils.decode_range(worksheet["!ref"])
      : { s: { r: 0, c: 0 }, e: { r: 0, c: 0 } };
    const rowCount = Math.max(40, Math.min(500, range.e.r + 1));
    const colCount = Math.max(20, Math.min(60, range.e.c + 1));
    const table = $("#sheetTable");

    let html = '<thead><tr><th class="corner-cell"></th>';
    for (let col = 0; col < colCount; col++) {
      html += '<th class="column-heading" data-heading-col="' + col + '">' + columnLabel(col) + '</th>';
    }
    html += '</tr></thead><tbody>';
    for (let row = 0; row < rowCount; row++) {
      html += '<tr><th class="row-heading">' + (row + 1) + '</th>';
      for (let col = 0; col < colCount; col++) {
        const cell = worksheet[cellAddress(row, col)];
        const display = getCellDisplay(cell);
        html += '<td class="excel-cell" contenteditable="true" spellcheck="false" data-row="' + row +
          '" data-col="' + col + '" data-cell="' + row + '-' + col + '">' + esc(display) + '</td>';
      }
      html += '</tr>';
    }
    html += '</tbody>';
    table.innerHTML = html;

    table.querySelectorAll(".excel-cell").forEach((cellElement) => {
      const row = Number(cellElement.dataset.row);
      const col = Number(cellElement.dataset.col);
      cellElement.addEventListener("focus", () => showSelectedCell(row, col));
      cellElement.addEventListener("click", () => showSelectedCell(row, col));
      cellElement.addEventListener("input", () => {
        updateWorksheetCell(row, col, cellElement.textContent || "");
        showSelectedCell(row, col);
        markDirty(true);
      });
      cellElement.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          const next = Math.min(row + 1, 499);
          focusCell(next, col);
        } else if (event.key === "Tab") {
          event.preventDefault();
          focusCell(row, Math.min(col + 1, 59));
        }
      });
    });

    renderWorkbookTabs();
    showSelectedCell(state.selectedCell.r, state.selectedCell.c);
    $("#sheetStatus").textContent = state.importedFile
      ? "Imported " + state.importedFile.extension.toUpperCase() + " workbook"
      : "Ready";
  }

  function focusCell(row, col) {
    showSelectedCell(row, col);
    const cell = $("#sheetTable").querySelector('[data-cell="' + row + "-" + col + '"]');
    if (cell) cell.focus();
  }

  function applyFormulaBar() {
    const { r, c } = state.selectedCell;
    const raw = $("#formulaInput").value;
    updateWorksheetCell(r, c, raw);
    renderWorkbook();
    markDirty(true);
    focusCell(r, c);
  }

  function exportCsv() {
    const worksheet = activeWorksheet();
    if (!worksheet) return;
    const csv = XLSX.utils.sheet_to_csv(worksheet);
    const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = (stripSpreadsheetExtension($("#editorName").value) || "spreadsheet") + ".csv";
    link.click();
    URL.revokeObjectURL(url);
  }

  function exportXlsx() {
    if (!state.workbook) return;
    try {
      const bytes = XLSX.write(state.workbook, { bookType: "xlsx", type: "array", compression: true });
      const blob = new Blob([bytes], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      let name = $("#editorName").value.trim() || "Workbook";
      name = stripSpreadsheetExtension(name) + ".xlsx";
      link.href = url;
      link.download = name;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      notify("Could not export workbook: " + error.message, true);
    }
  }

  async function saveItem() {
    if (!state.item) return;
    const enteredName = $("#editorName").value.trim();
    if (!enteredName) return notify("Enter a name first.", true);
    $("#saveButton").disabled = true;

    try {
      if (state.editorKind === "document") {
        let content = $("#documentEditor").innerHTML;
        if (window.DOMPurify) content = DOMPurify.sanitize(content, { USE_PROFILES: { html: true } });
        const { error } = await db.from("workvault_items")
          .update({ name: enteredName, content })
          .eq("id", state.item.id)
          .eq("user_id", state.user.id);
        if (error) throw error;
        state.item.name = enteredName;
        state.item.content = content;
      } else if (state.importedFile) {
        await saveImportedSpreadsheet(enteredName);
      } else {
        const content = JSON.stringify(worksheetToSavedData(state.workbook));
        const { error } = await db.from("workvault_items")
          .update({ name: enteredName, content })
          .eq("id", state.item.id)
          .eq("user_id", state.user.id);
        if (error) throw error;
        state.item.name = enteredName;
        state.item.content = content;
      }
      markDirty(false);
      notify("Saved successfully.");
    } catch (error) {
      notify(error.message || "Could not save changes.", true);
    } finally {
      $("#saveButton").disabled = false;
    }
  }

  async function saveImportedSpreadsheet(enteredName) {
    const originalExtension = state.importedFile.extension;
    let outputBlob;
    let outputName = enteredName;
    let outputMime;
    if (originalExtension === "csv") {
      const worksheet = activeWorksheet();
      const csv = XLSX.utils.sheet_to_csv(worksheet);
      outputBlob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" });
      outputName = stripSpreadsheetExtension(enteredName) + ".csv";
      outputMime = "text/csv";
    } else {
      const bytes = XLSX.write(state.workbook, { bookType: "xlsx", type: "array", compression: true });
      outputBlob = new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      outputName = stripSpreadsheetExtension(enteredName) + ".xlsx";
      outputMime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    }

    const oldPath = state.importedFile.storagePath;
    const newPath = state.user.id + "/" + crypto.randomUUID() + "/" + safeFileName(outputName);
    const { error: uploadError } = await db.storage.from(bucket).upload(newPath, outputBlob, {
      upsert: false,
      contentType: outputMime,
      cacheControl: "3600"
    });
    if (uploadError) throw uploadError;

    const { error: rowError } = await db.from("workvault_items").update({
      name: outputName,
      storage_path: newPath,
      mime_type: outputMime,
      size_bytes: outputBlob.size
    }).eq("id", state.item.id).eq("user_id", state.user.id);

    if (rowError) {
      await db.storage.from(bucket).remove([newPath]);
      throw rowError;
    }

    const { error: removeError } = await db.storage.from(bucket).remove([oldPath]);
    if (removeError) notify("Saved the new workbook, but the old storage copy could not be removed: " + removeError.message, true);
    state.importedFile.storagePath = newPath;
    state.importedFile.extension = originalExtension === "csv" ? "csv" : "xlsx";
    state.item.storage_path = newPath;
    state.item.name = outputName;
    state.item.size_bytes = outputBlob.size;
    state.item.mime_type = outputMime;
    $("#editorName").value = outputName;
  }

  async function closeEditor() {
    if (state.dirty) {
      const shouldSave = window.confirm("You have unsaved changes. Save before leaving?");
      if (shouldSave) {
        await saveItem();
        if (state.dirty) return;
      } else if (!window.confirm("Discard your unsaved changes?")) {
        return;
      }
    }
    state.item = null;
    state.editorKind = null;
    state.workbook = null;
    state.importedFile = null;
    $("#editorView").classList.add("hidden");
    $("#appView").classList.remove("hidden");
    loadItems();
  }

  async function toggleFavorite(id) {
    const { data: item, error: readError } = await db.from("workvault_items")
      .select("favorite").eq("id", id).eq("user_id", state.user.id).single();
    if (readError) return notify(readError.message, true);
    const { error } = await db.from("workvault_items")
      .update({ favorite: !item.favorite }).eq("id", id).eq("user_id", state.user.id);
    if (error) notify(error.message, true);
    else loadItems();
  }

  async function renameItem(id) {
    const { data: item, error: readError } = await db.from("workvault_items")
      .select("name").eq("id", id).eq("user_id", state.user.id).single();
    if (readError) return notify(readError.message, true);
    const name = window.prompt("New name:", item.name);
    if (!name || !name.trim()) return;
    const { error } = await db.from("workvault_items")
      .update({ name: name.trim() }).eq("id", id).eq("user_id", state.user.id);
    if (error) notify(error.message, true);
    else loadItems();
  }

  async function deleteItem(id) {
    const { data: item, error: readError } = await db.from("workvault_items")
      .select("*").eq("id", id).eq("user_id", state.user.id).single();
    if (readError) return notify(readError.message, true);

    if (item.kind === "folder") {
      const { count, error } = await db.from("workvault_items")
        .select("id", { count: "exact", head: true })
        .eq("user_id", state.user.id).eq("parent_id", id);
      if (error) return notify(error.message, true);
      if (count > 0) return notify("This folder is not empty. Delete its contents first.", true);
    }
    if (!window.confirm('Delete "' + item.name + '"? This cannot be undone.')) return;
    if (item.kind === "file" && item.storage_path) {
      const { error } = await db.storage.from(bucket).remove([item.storage_path]);
      if (error) return notify(error.message, true);
    }
    const { error } = await db.from("workvault_items").delete()
      .eq("id", id).eq("user_id", state.user.id);
    if (error) notify(error.message, true);
    else { notify("Item deleted"); loadItems(); }
  }

  function stripSpreadsheetExtension(name) { const dot = name.lastIndexOf("."); return dot > 0 ? name.slice(0, dot) : name; }
  function safeFileName(name) {
    let safe = name.normalize("NFKD").replace(/[^a-zA-Z0-9._-]+/g, "_").slice(-150); while (safe.startsWith(".")) safe = safe.slice(1); return safe || "upload";
  }

  async function uploadFiles(files) {
    for (const file of files) {
      const extension = (file.name.split(".").pop() || "").toLowerCase();
      if (!allowed.has(extension)) {
        notify("Unsupported file type: " + file.name, true);
        continue;
      }
      if (file.size > 100 * 1024 * 1024) {
        notify(file.name + " exceeds the 100 MB per-file limit.", true);
        continue;
      }
      const path = state.user.id + "/" + crypto.randomUUID() + "/" + safeFileName(file.name);
      const { error: uploadError } = await db.storage.from(bucket).upload(path, file, {
        upsert: false,
        contentType: file.type || "application/octet-stream",
        cacheControl: "3600"
      });
      if (uploadError) {
        notify("Upload failed: " + uploadError.message, true);
        continue;
      }
      const { error: rowError } = await db.from("workvault_items").insert({
        user_id: state.user.id,
        parent_id: state.folder,
        name: file.name,
        kind: "file",
        storage_path: path,
        mime_type: file.type || "application/octet-stream",
        size_bytes: file.size
      });
      if (rowError) {
        await db.storage.from(bucket).remove([path]);
        notify("Could not save file record: " + rowError.message, true);
      } else {
        notify("Uploaded " + file.name);
      }
    }
    $("#uploadInput").value = "";
    await loadItems();
  }

  function closePreview() {
    $("#previewDialog").classList.add("hidden");
    $("#pdfPreview").removeAttribute("src");
    if (state.blobUrl) URL.revokeObjectURL(state.blobUrl);
    state.blobUrl = null;
    state.blob = null;
  }

  async function closeFilePreview() {
    closePreview();
  }

  async function clipboardCopy(cut) {
    const { r, c } = state.selectedCell;
    const cell = activeWorksheet()?.[cellAddress(r, c)];
    const text = cell?.f ? "=" + cell.f : cell?.v ?? "";
    try {
      await navigator.clipboard.writeText(String(text));
      state.clipboard = String(text);
      if (cut) {
        updateWorksheetCell(r, c, "");
        renderWorkbook();
        focusCell(r, c);
        markDirty(true);
      }
      notify(cut ? "Cell cut" : "Cell copied");
    } catch (_) {
      notify("Clipboard permission is not available in this browser.", true);
    }
  }

  async function clipboardPaste() {
    try {
      const text = await navigator.clipboard.readText();
      const rows = text.replace(/\r/g, "").replace(/\n$/, "").split("\n").map((line) => line.split("\t"));
      const start = state.selectedCell;
      rows.forEach((row, r) => row.forEach((value, c) => updateWorksheetCell(start.r + r, start.c + c, value)));
      renderWorkbook();
      focusCell(start.r, start.c);
      markDirty(true);
      notify("Pasted into the sheet");
    } catch (_) {
      if (!state.clipboard) return notify("Clipboard permission is not available.", true);
      updateWorksheetCell(state.selectedCell.r, state.selectedCell.c, state.clipboard);
      renderWorkbook();
      focusCell(state.selectedCell.r, state.selectedCell.c);
      markDirty(true);
    }
  }

  function addSheet() {
    let index = state.workbook.SheetNames.length + 1;
    let name = "Sheet" + index;
    while (state.workbook.SheetNames.includes(name)) name = "Sheet" + (++index);
    const worksheet = XLSX.utils.aoa_to_sheet([[""]]);
    XLSX.utils.book_append_sheet(state.workbook, worksheet, name);
    state.activeSheet = name;
    state.selectedCell = { r: 0, c: 0 };
    renderWorkbook();
    markDirty(true);
  }

  function addRowsOrColumns(addRows) {
    const worksheet = activeWorksheet();
    if (!worksheet) return;
    const range = worksheet["!ref"]
      ? XLSX.utils.decode_range(worksheet["!ref"])
      : { s: { r: 0, c: 0 }, e: { r: 0, c: 0 } };
    if (addRows) range.e.r += 1;
    else range.e.c += 1;
    worksheet["!ref"] = XLSX.utils.encode_range(range);
    renderWorkbook();
    markDirty(true);
  }

  function focusCell(row, col) {
    const r = Math.max(0, Math.min(499, row));
    const c = Math.max(0, Math.min(59, col));
    showSelectedCell(r, c);
    const element = $("#sheetTable").querySelector('[data-cell="' + r + "-" + c + '"]');
    if (element) element.focus();
  }

  function closeCreateDialog() {
    $("#createDialog").classList.add("hidden");
  }

  $("#newButton").addEventListener("click", openCreate);
  $("#closeCreate").addEventListener("click", closeCreateDialog);
  $("#createDialog").addEventListener("click", (event) => {
    if (event.target === $("#createDialog")) closeCreateDialog();
  });
  document.querySelectorAll("[data-create]").forEach((button) => {
    button.addEventListener("click", () => createItem(button.dataset.create));
  });
  $("#sideNewDocument").addEventListener("click", () => createItem("document"));
  $("#sideNewSpreadsheet").addEventListener("click", () => createItem("spreadsheet"));
  $("#sideNewFolder").addEventListener("click", () => createItem("folder"));
  $("#uploadInput").addEventListener("change", (event) => {
    if (event.target.files?.length) uploadFiles(Array.from(event.target.files));
  });
  document.querySelectorAll(".nav-link[data-view]").forEach((button) => {
    button.addEventListener("click", () => {
      state.view = button.dataset.view;
      state.folder = null;
      $("#searchInput").value = "";
      document.querySelectorAll(".nav-link[data-view]").forEach((nav) => nav.classList.toggle("active", nav === button));
      loadItems();
    });
  });

  let searchTimer;
  $("#searchInput").addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(loadItems, 220);
  });

  $("#saveButton").addEventListener("click", saveItem);
  $("#backButton").addEventListener("click", closeEditor);
  $("#editorName").addEventListener("input", () => markDirty(true));
  $("#documentEditor").addEventListener("input", () => markDirty(true));
  $("#documentToolbar").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-command]");
    if (!button) return;
    document.execCommand(button.dataset.command, false, button.dataset.value || null);
    $("#documentEditor").focus();
    markDirty(true);
  });

  $("#formulaInput").addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      const { r, c } = state.selectedCell;
      updateWorksheetCell(r, c, $("#formulaInput").value);
      renderWorkbook();
      focusCell(r, c);
      markDirty(true);
    }
  });

  $("#cellNameBox").addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    try {
      const target = XLSX.utils.decode_cell($("#cellNameBox").value.trim().toUpperCase());
      focusCell(target.r, target.c);
    } catch (_) {
      notify("Enter a valid cell reference, such as B12.", true);
    }
  });

  $("#addRow").addEventListener("click", () => addRowsOrColumns(true));
  $("#addColumn").addEventListener("click", () => addRowsOrColumns(false));
  $("#addSheet").addEventListener("click", addSheet);
  $("#exportCsv").addEventListener("click", exportCsv);
  $("#downloadXlsx").addEventListener("click", exportXlsx);
  $("#cutCell").addEventListener("click", () => clipboardCopy(true));
  $("#copyCell").addEventListener("click", () => clipboardCopy(false));
  $("#pasteCell").addEventListener("click", clipboardPaste);

  $("#numberFormatSelect").addEventListener("change", () => {
    const worksheet = activeWorksheet();
    if (!worksheet) return;
    const { r, c } = state.selectedCell;
    const address = cellAddress(r, c);
    const cell = worksheet[address] || { t: "z" };
    const formats = { General: null, Number: "0.00", Currency: "$#,##0.00", Percentage: "0.00%", Date: "yyyy-mm-dd", Text: "@" };
    const format = formats[$("#numberFormatSelect").value];
    if (format) cell.z = format;
    else delete cell.z;
    delete cell.w;
    worksheet[address] = cell;
    renderWorkbook();
    focusCell(r, c);
    markDirty(true);
  });

  $("#backButton").addEventListener("click", closeEditor);
  $("#closePreview").addEventListener("click", closeFilePreview);
  $("#previewDialog").addEventListener("click", (event) => {
    if (event.target === $("#previewDialog")) closeFilePreview();
  });
  $("#downloadPreview").addEventListener("click", () => {
    if (!state.blobUrl) return;
    const link = document.createElement("a");
    link.href = state.blobUrl;
    link.download = $("#previewName").textContent || "document.pdf";
    link.click();
  });

  window.addEventListener("beforeunload", (event) => {
    if (state.dirty) {
      event.preventDefault();
      event.returnValue = "";
    }
  });

  db.auth.onAuthStateChange((_event, session) => {
    if (session?.user) showApp(session.user);
    else showAuth();
  });
  db.auth.getSession().then(({ data, error }) => {
    if (error) showAuth(error.message);
    else if (data.session?.user) showApp(data.session.user);
    else showAuth();
  });
})();
