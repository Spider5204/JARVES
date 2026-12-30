(() => {
  "use strict";
  const cfg = window.WORKVAULT_CONFIG;
  if (!window.supabase?.createClient || !cfg) {
    document.body.textContent = "WorkVault configuration or Supabase library failed to load.";
    return;
  }
  const db = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_PUBLISHABLE_KEY);
  const bucket = cfg.STORAGE_BUCKET || "workvault-files";
  const $ = s => document.querySelector(s);
  const state = { user:null, view:"files", folder:null, item:null, sheet:[], dirty:false, blob:null, blobUrl:null };
  const allowed = new Set("pdf doc docx txt md rtf csv xls xlsx ppt pptx png jpg jpeg gif webp zip".split(" "));

  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
  const toast = (msg, bad=false) => {
    $("#toast").textContent=msg; $("#toast").classList.toggle("bad",bad); $("#toast").classList.remove("hidden");
    clearTimeout(window.wvToast); window.wvToast=setTimeout(()=>$("#toast").classList.add("hidden"),3500);
  };
  const authMessage = (msg,bad=false) => { $("#authMessage").textContent=msg; $("#authMessage").classList.toggle("bad-text",bad); };
  const dirty = yes => { state.dirty=yes; $("#saveState").textContent=yes?"Unsaved changes":"Saved"; $("#saveState").classList.toggle("unsaved",yes); };

  function showAuth(message="") {
    state.user=null; $("#appView").classList.add("hidden"); $("#editorView").classList.add("hidden");
    $("#authView").classList.remove("hidden"); authMessage(message);
  }
  function showApp(user) {
    state.user=user; $("#authView").classList.add("hidden"); $("#editorView").classList.add("hidden"); $("#appView").classList.remove("hidden");
    $("#userEmail").textContent=user.email||"Signed in"; $("#userAvatar").textContent=(user.email||"U").slice(0,1).toUpperCase();
    loadItems();
  }

  let authMode="signin";
  $("#toggleAuth").onclick=()=>{
    authMode=authMode==="signin"?"signup":"signin";
    const sign=authMode==="signup";
    $("#authTitle").textContent=sign?"Create your account":"Welcome back";
    $("#authDescription").textContent=sign?"Create an account for your private workspace.":"Sign in to access your documents and files.";
    $("#authSubmit").textContent=sign?"Create account":"Sign in";
    $("#authPassword").autocomplete=sign?"new-password":"current-password";
    authMessage("");
  };
  $("#authForm").onsubmit=async e=>{
    e.preventDefault(); const email=$("#authEmail").value.trim(), password=$("#authPassword").value;
    const b=$("#authSubmit"); b.disabled=true; authMessage(authMode==="signup"?"Creating account…":"Signing in…");
    try {
      if(authMode==="signup") {
        const {data,error}=await db.auth.signUp({email,password,options:{emailRedirectTo:location.href.split("#")[0]}});
        if(error) throw error;
        if(data.session) showApp(data.user);
        else authMessage("Account created. Check your email for the verification link, then sign in here.");
      } else {
        const {data,error}=await db.auth.signInWithPassword({email,password}); if(error) throw error; showApp(data.user);
      }
    } catch(err) { authMessage(err.message||"Authentication failed.",true); }
    finally { b.disabled=false; }
  };
  $("#forgotPassword").onclick=async()=>{
    const email=$("#authEmail").value.trim(); if(!email) return authMessage("Enter your email address first.",true);
    const {error}=await db.auth.resetPasswordForEmail(email,{redirectTo:location.href.split("#")[0]});
    authMessage(error?error.message:"Password reset instructions have been sent if this email belongs to an account.",!!error);
  };
  $("#signOut").onclick=async()=>{const {error}=await db.auth.signOut();if(error)toast(error.message,true);else showAuth("Signed out.");};

  function fileIcon(x) {
    if(x.kind==="folder")return ["▰","folder"];
    if(x.kind==="document")return ["▤","doc"];
    if(x.kind==="spreadsheet")return ["▦","sheet"];
    const ext=(x.name.split(".").pop()||"").toLowerCase();
    if(ext==="pdf")return ["PDF","pdf"];
    if(["csv","xls","xlsx"].includes(ext))return ["XLS","sheet"];
    if(["doc","docx","txt","md","rtf"].includes(ext))return ["DOC","doc"];
    return ["↧","file"];
  }

  async function breadcrumbs() {
    const root=$("#breadcrumbs"); root.innerHTML="";
    const add=(name,fn,current=false)=>{
      if(root.childElementCount){const sep=document.createElement("span");sep.textContent="/";sep.className="crumb-sep";root.append(sep);}
      if(current){const span=document.createElement("span");span.textContent=name;span.className="crumb-current";root.append(span);}
      else {const b=document.createElement("button");b.className="crumb-button";b.textContent=name;b.onclick=fn;root.append(b);}
    };
    add("All files",()=>{state.folder=null;state.view="files";loadItems();});
    const trail=[];let id=state.folder;
    while(id&&trail.length<30){
      const {data,error}=await db.from("workvault_items").select("id,name,parent_id").eq("id",id).eq("user_id",state.user.id).maybeSingle();
      if(error||!data)break;trail.unshift(data);id=data.parent_id;
    }
    trail.forEach((f,i)=>add(f.name,()=>{state.folder=f.id;loadItems();},i===trail.length-1));
  }

  async function loadItems() {
    if(!state.user)return;
    const area=$("#fileArea");area.innerHTML='<div class="loading-state">Loading…</div>';
    const term=$("#searchInput").value.trim();
    let q=db.from("workvault_items").select("*").eq("user_id",state.user.id);
    if(term){q=q.ilike("name","%"+term+"%");$("#pageTitle").textContent="Search results";}
    else if(state.view==="favorites"){q=q.eq("favorite",true);$("#pageTitle").textContent="Favourites";}
    else {q=state.folder?q.eq("parent_id",state.folder):q.is("parent_id",null);$("#pageTitle").textContent=state.folder?"Folder contents":"All files";}
    const {data,error}=await q.order("kind").order("name");
    if(error){
      area.innerHTML='<div class="setup-warning"><h2>Finish connecting Supabase</h2><p>Run <b>supabase/schema.sql</b> in Supabase Dashboard → SQL Editor, then reload this page.</p></div><p class="small-error"></p>';
      area.querySelector(".small-error").textContent=error.message;return;
    }
    await breadcrumbs();
    if(!data?.length){
      area.innerHTML='<div class="empty-state"><div class="empty-art">▱</div><h2>Your workspace is ready</h2><p>Create a folder, document or spreadsheet, or upload your existing files.</p><button class="button primary" id="emptyCreate">＋ Create something</button></div>';
      $("#emptyCreate").onclick=openCreate;return;
    }
    area.innerHTML='<div class="section-heading"><b>'+(term?"Search matches":state.view==="favorites"?"Your favourites":"Your files")+'</b><span>'+data.length+' items</span></div><div class="file-grid">'+data.map(x=>{
      const [symbol,kind]=fileIcon(x);
      return '<article class="file-card"><div class="file-card-top"><span class="kind-icon '+kind+'">'+symbol+'</span><button class="favorite-button '+(x.favorite?"on":"")+'" data-fav="'+esc(x.id)+'">'+(x.favorite?"★":"☆")+'</button></div><button class="file-name" data-open="'+esc(x.id)+'">'+esc(x.name)+'</button><div class="file-meta">'+esc(x.kind)+' · '+new Date(x.updated_at).toLocaleDateString()+'</div><div class="file-actions"><button data-open="'+esc(x.id)+'">Open</button><button data-rename="'+esc(x.id)+'">Rename</button><button data-delete="'+esc(x.id)+'">Delete</button></div></article>';
    }).join("")+'</div>';
    area.querySelectorAll("[data-open]").forEach(b=>b.onclick=()=>openItem(b.dataset.open));
    area.querySelectorAll("[data-fav]").forEach(b=>b.onclick=()=>favorite(b.dataset.fav));
    area.querySelectorAll("[data-rename]").forEach(b=>b.onclick=()=>rename(b.dataset.rename));
    area.querySelectorAll("[data-delete]").forEach(b=>b.onclick=()=>removeItem(b.dataset.delete));
  }

  async function create(kind) {
    const def={folder:"New folder",document:"Untitled document",spreadsheet:"Untitled spreadsheet"};
    const name=prompt(kind==="folder"?"Folder name:":kind==="document"?"Document name:":"Spreadsheet name:",def[kind]);
    if(!name?.trim())return;
    const content=kind==="document"?"<h2>Untitled document</h2><p>Start writing here…</p>":kind==="spreadsheet"?JSON.stringify(Array.from({length:10},()=>Array(6).fill(""))):null;
    const {data,error}=await db.from("workvault_items").insert({user_id:state.user.id,parent_id:state.folder,name:name.trim(),kind,content}).select().single();
    if(error)return toast(error.message,true);
    $("#createDialog").classList.add("hidden");
    if(kind==="folder")loadItems();else openItem(data.id);
  }

  async function openItem(id) {
    const {data:x,error}=await db.from("workvault_items").select("*").eq("id",id).eq("user_id",state.user.id).single();
    if(error)return toast(error.message,true);
    if(x.kind==="folder"){state.folder=x.id;state.view="files";$("#searchInput").value="";loadItems();return;}
    if(x.kind==="file"){return openFile(x);}
    state.item=x;state.sheet=[];
    $("#appView").classList.add("hidden");$("#editorView").classList.remove("hidden");$("#editorName").value=x.name;
    const doc=x.kind==="document";
    $("#documentEditor").classList.toggle("hidden",!doc);$("#documentToolbar").classList.toggle("hidden",!doc);
    $("#spreadsheetEditor").classList.toggle("hidden",doc);
    if(doc)$("#documentEditor").innerHTML=window.DOMPurify?DOMPurify.sanitize(x.content||"",{USE_PROFILES:{html:true}}):esc(x.content||"");
    else {try{state.sheet=JSON.parse(x.content||"[]");}catch(_){state.sheet=[];}if(!Array.isArray(state.sheet)||!state.sheet.length)state.sheet=Array.from({length:10},()=>Array(6).fill(""));renderSheet();}
    markDirty(false);
  }

  function markDirty(v){state.dirty=v;$("#saveState").textContent=v?"Unsaved changes":"Saved";$("#saveState").classList.toggle("unsaved",v);}
  function renderSheet(){
    $("#sheetTable").innerHTML=state.sheet.map((row,r)=>'<tr><th>'+(r+1)+'</th>'+row.map((v,c)=>'<td contenteditable="true" data-r="'+r+'" data-c="'+c+'">'+esc(v)+'</td>').join("")+'</tr>').join("");
    $("#sheetTable").querySelectorAll("td").forEach(td=>td.oninput=()=>{state.sheet[+td.dataset.r][+td.dataset.c]=td.textContent||"";markDirty(true);});
  }
  async function saveItem(){
    if(!state.item)return;const name=$("#editorName").value.trim();if(!name)return toast("Enter a name first.",true);
    let content=state.item.kind==="document"?$("#documentEditor").innerHTML:JSON.stringify(state.sheet);
    if(state.item.kind==="document"&&window.DOMPurify)content=DOMPurify.sanitize(content,{USE_PROFILES:{html:true}});
    $("#saveButton").disabled=true;
    const {error}=await db.from("workvault_items").update({name,content}).eq("id",state.item.id).eq("user_id",state.user.id);
    $("#saveButton").disabled=false;if(error)return toast(error.message,true);
    state.item.name=name;state.item.content=content;markDirty(false);toast("Saved successfully.");
  }
  async function closeEditor(){
    if(state.dirty){if(confirm("Save your changes before leaving?")){await saveItem();if(state.dirty)return;}else if(!confirm("Discard unsaved changes?"))return;}
    state.item=null;$("#editorView").classList.add("hidden");$("#appView").classList.remove("hidden");loadItems();
  }

  async function favorite(id){
    const {data:x,error}=await db.from("workvault_items").select("favorite").eq("id",id).eq("user_id",state.user.id).single();
    if(error)return toast(error.message,true);
    const {error:e}=await db.from("workvault_items").update({favorite:!x.favorite}).eq("id",id).eq("user_id",state.user.id);
    if(e)toast(e.message,true);else loadItems();
  }
  async function rename(id){
    const {data:x,error}=await db.from("workvault_items").select("name").eq("id",id).eq("user_id",state.user.id).single();
    if(error)return toast(error.message,true);
    const name=prompt("New name:",x.name);if(!name?.trim())return;
    const {error:e}=await db.from("workvault_items").update({name:name.trim()}).eq("id",id).eq("user_id",state.user.id);
    if(e)toast(e.message,true);else loadItems();
  }
  async function removeItem(id){
    const {data:x,error}=await db.from("workvault_items").select("*").eq("id",id).eq("user_id",state.user.id).single();
    if(error)return toast(error.message,true);
    if(x.kind==="folder"){
      const {count,error:e}=await db.from("workvault_items").select("id",{count:"exact",head:true}).eq("user_id",state.user.id).eq("parent_id",id);
      if(e)return toast(e.message,true);if(count)return toast("Folder is not empty. Delete its contents first.",true);
    }
    if(!confirm('Delete "'+x.name+'"? This cannot be undone.'))return;
    if(x.kind==="file"&&x.storage_path){const {error:e}=await db.storage.from(bucket).remove([x.storage_path]);if(e)return toast(e.message,true);}
    const {error:e}=await db.from("workvault_items").delete().eq("id",id).eq("user_id",state.user.id);
    if(e)toast(e.message,true);else{toast("Deleted");loadItems();}
  }

  function safeName(n){return n.normalize("NFKD").replace(/[^a-zA-Z0-9._-]+/g,"_").replace(/^\\.+/,"").slice(-150)||"upload";}
  async function uploadFiles(files){
    for(const f of files){
      const ext=(f.name.split(".").pop()||"").toLowerCase();
      if(!allowed.has(ext)){toast("Unsupported file type: "+f.name,true);continue;}
      if(f.size>100*1024*1024){toast(f.name+" exceeds 100 MB.",true);continue;}
      const path=state.user.id+"/"+crypto.randomUUID()+"/"+safeName(f.name);
      const {error:u}=await db.storage.from(bucket).upload(path,f,{upsert:false,contentType:f.type||"application/octet-stream"});
      if(u){toast("Upload failed: "+u.message,true);continue;}
      const {error:e}=await db.from("workvault_items").insert({user_id:state.user.id,parent_id:state.folder,name:f.name,kind:"file",storage_path:path,mime_type:f.type||"application/octet-stream",size_bytes:f.size});
      if(e){await db.storage.from(bucket).remove([path]);toast("Could not save file record: "+e.message,true);}else toast("Uploaded "+f.name);
    }
    $("#uploadInput").value="";loadItems();
  }
  async function openFile(item){
    const {data,error}=await db.storage.from(bucket).download(item.storage_path);if(error)return toast(error.message,true);
    state.blob=data;if(state.blobUrl)URL.revokeObjectURL(state.blobUrl);state.blobUrl=URL.createObjectURL(data);
    if(item.name.toLowerCase().endsWith(".pdf")){
      $("#previewName").textContent=item.name;$("#pdfPreview").src=state.blobUrl;$("#previewDialog").classList.remove("hidden");
    }else{const a=document.createElement("a");a.href=state.blobUrl;a.download=item.name;a.click();}
  }
  function closePreview(){
    $("#previewDialog").classList.add("hidden");$("#pdfPreview").removeAttribute("src");
    if(state.blobUrl)URL.revokeObjectURL(state.blobUrl);state.blobUrl=null;state.blob=null;
  }

  function openCreate(){$("#createDialog").classList.remove("hidden");}
  $("#newButton").onclick=openCreate;
  $("#closeCreate").onclick=()=>$("#createDialog").classList.add("hidden");
  $("#createDialog").onclick=e=>{if(e.target===$("#createDialog"))$("#createDialog").classList.add("hidden");};
  document.querySelectorAll("[data-create]").forEach(b=>b.onclick=()=>create(b.dataset.create));
  $("#sideNewDocument").onclick=()=>create("document");
  $("#sideNewSpreadsheet").onclick=()=>create("spreadsheet");
  $("#sideNewFolder").onclick=()=>create("folder");
  $("#uploadInput").onchange=e=>{if(e.target.files?.length)uploadFiles([...e.target.files]);};
  document.querySelectorAll(".nav-link[data-view]").forEach(b=>b.onclick=()=>{
    state.view=b.dataset.view;state.folder=null;$("#searchInput").value="";
    document.querySelectorAll(".nav-link[data-view]").forEach(n=>n.classList.toggle("active",n===b));loadItems();
  });
  let searchTimer;$("#searchInput").oninput=()=>{clearTimeout(searchTimer);searchTimer=setTimeout(loadItems,250);};
  $("#saveButton").onclick=saveItem;$("#backButton").onclick=closeEditor;
  $("#editorName").oninput=()=>markDirty(true);$("#documentEditor").oninput=()=>markDirty(true);
  $("#documentToolbar").onclick=e=>{
    const b=e.target.closest("button[data-command]");if(!b)return;
    document.execCommand(b.dataset.command,false,b.dataset.value||null);$("#documentEditor").focus();markDirty(true);
  };
  $("#addRow").onclick=()=>{state.sheet.push(Array(state.sheet[0]?.length||6).fill(""));renderSheet();markDirty(true);};
  $("#addColumn").onclick=()=>{state.sheet.forEach(r=>r.push(""));renderSheet();markDirty(true);};
  $("#exportCsv").onclick=()=>{
    const csv=state.sheet.map(r=>r.map(v=>'"'+String(v??"").replace(/"/g,'""')+'"').join(",")).join("\\r\\n");
    const url=URL.createObjectURL(new Blob(["\\ufeff"+csv],{type:"text/csv;charset=utf-8"}));
    const a=document.createElement("a");a.href=url;a.download=(state.item?.name||"spreadsheet").replace(/\\.[^.]+$/,"")+".csv";a.click();URL.revokeObjectURL(url);
  };
  $("#closePreview").onclick=closePreview;$("#previewDialog").onclick=e=>{if(e.target===$("#previewDialog"))closePreview();};
  $("#downloadPreview").onclick=()=>{if(!state.blobUrl)return;const a=document.createElement("a");a.href=state.blobUrl;a.download=$("#previewName").textContent;a.click();};
  window.addEventListener("beforeunload",e=>{if(state.dirty){e.preventDefault();e.returnValue="";}});

  db.auth.onAuthStateChange((_event,session)=>{if(session?.user)showApp(session.user);else showAuth();});
  db.auth.getSession().then(({data,error})=>{if(error)showAuth(error.message);else if(data.session?.user)showApp(data.session.user);else showAuth();});
})();
