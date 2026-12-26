"use strict";

// Localize long-lived controls in place so switching language never restarts an upload or log stream.
function resourceButton(key, cls, action, symbol) {
  const node = button(tr(key), cls, action, symbol);
  node.dataset.tip = node.dataset.aria = key;
  if (!node.classList.contains("icon")) node.dataset.i18n = key;
  return node;
}

function searchBox(placeholder, action) {
  const label = el("label", "search");
  const input = el("input");
  input.type = "search";
  input.dataset.placeholder = input.dataset.aria = placeholder;
  input.placeholder = tr(placeholder);
  input.setAttribute("aria-label", tr(placeholder));
  input.oninput = () => action(input.value);
  label.append(icon("search"), input);
  return label;
}

function selectBox(name, options, change) {
  const select = el("select");
  select.dataset.aria = name;
  select.setAttribute("aria-label", tr(name));
  for (const [key, label] of Object.entries(options)) {
    const option = new Option(label ? tr(label) : key,key);
    if (label) option.dataset.i18n = label;
    select.add(option);
  }
  select.onchange = () => change(select.value);
  return select;
}

async function downloadFile(path, filename) {
  const a = document.createElement("a");
  a.download = filename;
  a.href = path;
  try {
    if (globalThis.runatlasDemo) return downloadBlob(await api(path, null, true), filename);
    // Cookie sessions can stream native downloads straight to disk. Legacy tokens need a header.
    if (accountHeaders().Authorization) {
      if (window.showSaveFilePicker) {
        const target = await window.showSaveFilePicker({suggestedName: filename});
        const response = await apiResponse(path);
        return await response.body.pipeTo(await target.createWritable());
      }
      const blob = await api(path, null, true);
      a.href = URL.createObjectURL(blob);
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    }
    a.click();
  } catch (e) {
    if (e.name !== "AbortError") message(e.message);
  }
}

function showLogs(content, path) {
  const root = el("section", "logs");
  root.dataset.path = path;
  const pageSize = 100;
  // Navigation also refreshes project metadata immediately after mounting.
  let initialRead = true;
  root.reload = force => {
    const mounted = initialRead;
    initialRead = false;
    if (following && !pending && !(mounted && force && rows.length)) return load();
  };
  const bar = el("div", "row resource-bar");
  const consoleBox = el("div", "console");
  const count = el("span", "caption");
  const paging = el("div", "row paging");
  const error = el("p", "error");
  let rows = [], query = "", stream = "", timer, following = true;
  let pending = null, hasOlder = false, previousTop = 0;
  const times = selectBox("timestamps", {show:"showTimes",hide:"hideTimes"},
    value => consoleBox.classList.toggle("no-times",value === "hide"));
  const filter = selectBox("stream", {"":"allStreams",stdout:null,stderr:null,import:"imported"},
    value => { stream = value; latest(); });
  const search = searchBox("searchLogs", value => {
    clearTimeout(timer);
    timer = setTimeout(() => { query = value; latest(); }, 220);
  });
  const follow = resourceButton("follow", "soft", () => {
    if (following) pause();
    else latest();
  }, "down");
  const copy = resourceButton("copy", "icon", async () => {
    try {
      await navigator.clipboard.writeText(rows.map(r => r.message).join("\n"));
      copy.replaceChildren("✓");
      setTimeout(() => copy.replaceChildren(icon("copy")), 1200);
    } catch { error.textContent = tr("copyFailed"); }
  }, "copy");
  const older = resourceButton("older", "soft", () => {
    if (!hasOlder || consoleBox.scrollTop > 120) consoleBox.scrollBy(0,-consoleBox.clientHeight);
    else loadEarlier(true);
  }, "back");
  const newer = resourceButton("newer", "soft", () => {
    consoleBox.scrollBy(0,consoleBox.clientHeight);
  }, "arrow");
  const last = resourceButton("latest", "soft", latest, "down");
  bar.append(times, filter, search, follow, copy, resourceButton("downloadLogs", "icon soft",
    () => downloadFile(path + "/output.log", "output.log"), "download"));
  paging.append(count, el("div","spacer"),older,newer,last);
  root.append(bar, error, consoleBox, paging);
  content.append(root);
  function lineCount() {
    count.textContent = rows.length
      ? tr("logRange", {from:rows[0].line, to:rows.at(-1).line, n:rows.length})
      : tr("lines", {n:0});
  }
  root.addEventListener("languagechange", lineCount);
  function pause() {
    following = false;
    follow.classList.remove("active");
  }
  let revealLatest = true;
  function alignTail() {
    if (!following || !rows.length || !root.isConnected) return;
    consoleBox.scrollTop = consoleBox.scrollHeight;
    previousTop = consoleBox.scrollTop;
    syncPaging();
  }
  // A change in width or font can rewrap the last lines after the first paint.
  const observer = new ResizeObserver(alignTail);
  observer.observe(consoleBox);
  document.fonts.ready.then(alignTail);
  function latest() {
    revealLatest = true;
    pending?.abort();
    following = true;
    follow.classList.add("active");
    hasOlder = false;
    rows = [];
    previousTop = 0;
    consoleBox.replaceChildren();
    syncPaging();
    lineCount();
    load();
  }
  function syncPaging() {
    older.disabled = !hasOlder && consoleBox.scrollTop <= 1;
    newer.disabled = consoleBox.scrollTop + consoleBox.clientHeight >= consoleBox.scrollHeight - 1;
  }
  function loadEarlier(manual = false) {
    if (!hasOlder || !rows.length || pending) return;
    pause();
    load(rows[0].line,manual);
  }
  consoleBox.onscroll = () => {
    const up = consoleBox.scrollTop < previousTop;
    previousTop = consoleBox.scrollTop;
    if (up && consoleBox.scrollTop + consoleBox.clientHeight < consoleBox.scrollHeight - 36) {
      pause();
    }
    syncPaging();
    if (up && consoleBox.scrollTop <= 120) loadEarlier();
  };
  function logRow(r) {
    const row = el("div", "logline " + r.stream);
    const d = new Date(r.timestamp * 1000);
    const timestamp = d.toLocaleDateString("sv-SE") + " " + d.toTimeString().slice(0,8);
    row.append(el("span", "lineno", r.line), el("time", "", r.stream === "import" ? "—" : timestamp),
               el("span","stream",r.stream), el("span","output",r.message));
    return row;
  }
  async function load(before = null, manual = false) {
    const request = new AbortController();
    pending = request;
    const params = new URLSearchParams({q:query, stream, limit:pageSize});
    if (before !== null) params.set("before",before);
    try {
      const response = await apiResponse(path + "/logs?" + params,null,"GET",request.signal);
      const result = await response.json();
      if (request.signal.aborted || !root.isConnected) return;
      error.textContent = "";
      if (before !== null) {
        const height = consoleBox.scrollHeight, top = consoleBox.scrollTop;
        hasOlder = result.older && result.rows.length > 0;
        consoleBox.prepend(...result.rows.map(logRow));
        rows = result.rows.concat(rows);
        // Preserve the same visible line even for wrapped messages.
        consoleBox.scrollTop = top + consoleBox.scrollHeight - height -
          (manual ? consoleBox.clientHeight : 0);
        previousTop = consoleBox.scrollTop;
        lineCount();
        return;
      }
      if (!following && rows.length) return;
      hasOlder = result.older;
      // Console lines are append-only. During live tailing, keep the
      // overlapping suffix of the previous page, including its DOM nodes.
      const offset = rows.findIndex(r => r.line === result.rows[0]?.line);
      const overlap = offset < 0 ? 0 : rows.length - offset;
      const keep = overlap && overlap <= result.rows.length &&
        rows.slice(offset).every((r,i) => r.line === result.rows[i].line) ? overlap : 0;
      if (keep) {
        for (let i = 0; i < offset; i++) consoleBox.firstChild.remove();
      } else consoleBox.replaceChildren();
      rows = result.rows;
      lineCount();
      consoleBox.append(...rows.slice(keep).map(logRow));
      if (!rows.length) {
        const blank = el("div","no-logs");
        blank.dataset.i18n = query || stream ? "noMatches" : "noLogs";
        blank.append(tr(blank.dataset.i18n));
        if (!query && !stream) {
          const help = el("p","",tr("collectLogs"));
          help.dataset.i18n = "collectLogs";
          blank.append(help);
        }
        consoleBox.append(blank);
      }
      alignTail();
      if (revealLatest && rows.length) {
        revealLatest = false;
        requestAnimationFrame(() => {
          if (!following || !root.isConnected || !rows.length) return;
          alignTail();
          consoleBox.lastElementChild.scrollIntoView({block:"nearest",inline:"nearest"});
          previousTop = consoleBox.scrollTop;
        });
      }
    } catch (e) {
      if (!request.signal.aborted) error.textContent = e.message;
    } finally {
      if (pending === request) {
        pending = null;
        syncPaging();
        if (!request.signal.aborted && !following && before === null && consoleBox.scrollTop <= 120) loadEarlier();
      }
    }
  }
  latest();
  disposers.push(() => {
    clearTimeout(timer);
    observer.disconnect();
    pending?.abort();
  });
}

function bytes(n) {
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return n.toFixed(i ? 1 : 0) + " " + units[i];
}

function sendFile(path, name, file, progress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", path + "/files?path=" + encodeURIComponent(name));
    for (const [name,value] of Object.entries(accountHeaders())) xhr.setRequestHeader(name,value);
    xhr.setRequestHeader("Content-Type","application/octet-stream");
    xhr.upload.onprogress = event => progress(event.loaded);
    xhr.responseType = "json";
    xhr.onload = () => xhr.status === 201 ? resolve(xhr.response)
      : reject(new Error(xhr.response?.error || "HTTP " + xhr.status));
    xhr.onerror = () => reject(new Error(tr("uploadFailed")));
    xhr.send(file);
  });
}

const previewTypes = new Map(Object.entries({
  png:"image/png", jpg:"image/jpeg", jpeg:"image/jpeg", webp:"image/webp",
  gif:"image/gif", avif:"image/avif", bmp:"image/bmp", svg:"image/svg+xml",
  mp4:"video/mp4", webm:"video/webm", mov:"video/quicktime",
  wav:"audio/wav", mp3:"audio/mpeg", ogg:"audio/ogg", m4a:"audio/mp4", pdf:"application/pdf"
}));
const mediaLimit = 64 * 1024 * 1024;

function previewFile(root, path, file, version, download) {
  const dialog = el("dialog","file-preview");
  dialog.setAttribute("aria-labelledby","preview-name");
  const header = el("div","row preview-head");
  const name = el("h2","",file.path);
  name.id = "preview-name";
  name.title = file.path;
  const actions = el("div","row");
  const close = resourceButton("close","icon",() => dialog.close(),"close");
  close.autofocus = true;
  actions.append(resourceButton("download","soft",download,"download"),close);
  header.append(icon("file"),name);
  if (version) header.append(el("small","count","v" + version));
  header.append(actions);
  const body = el("div","preview-body");
  body.tabIndex = 0;
  const footer = el("div","row preview-footer");
  const info = file.lines !== undefined ? tr("lines",{n:file.lines}) :
    file.size === undefined ? tr("generated") : bytes(file.size);
  const page = el("span","caption");
  const offsets = [0];
  let next, objectURL;
  const previous = resourceButton("previewPrevious","icon soft",() => { offsets.pop(); read(); },"back");
  const forward = resourceButton("previewNext","icon soft",() => { offsets.push(next); read(); },"arrow");
  footer.append(el("span","caption",info),el("div","spacer"),page,previous,forward);
  dialog.append(header,body,footer);
  root.append(dialog);
  const controller = new AbortController();
  const endpoint = path + "/" + file.endpoint;
  const ext = file.path.split(".").at(-1).toLowerCase();
  const type = previewTypes.get(ext);
  function notice(text) {
    const box = el("div","preview-notice");
    box.append(el("p","",text));
    if (file.sha256) box.append(el("small","caption","SHA-256 " + file.sha256));
    body.replaceChildren(box);
  }
  async function media() {
    if (file.size > mediaLimit) return notice(tr("previewLimit",{size:bytes(mediaLimit)}));
    const pdf = type === "application/pdf";
    if (pdf && !navigator.pdfViewerEnabled) return notice(tr("previewUnsupported"));
    const response = await apiResponse(endpoint,null,"GET",controller.signal);
    const blob = await response.blob();
    if (!dialog.open) return;
    // Only render known media types. Never insert uploaded markup into the document.
    const node = el(pdf ? "iframe" : type.startsWith("image/") ? "img" : type.split("/")[0]);
    node.title = file.path;
    if (node.tagName === "IMG") node.alt = file.path;
    else if (!pdf) node.controls = true;
    node.onerror = () => notice(tr("previewUnsupported"));
    objectURL = URL.createObjectURL(blob.slice(0,blob.size,type));
    node.src = objectURL;
    body.replaceChildren(node);
  }
  async function read() {
    previous.disabled = forward.disabled = true;
    previous.hidden = forward.hidden = offsets.length === 1;
    body.setAttribute("aria-busy","true");
    body.replaceChildren(el("p","caption",tr("previewLoading")));
    try {
      if (type) return await media();
      const response = await apiResponse(endpoint + "?preview=1&offset=" + offsets.at(-1),
                                         null,"GET",controller.signal);
      const result = await response.json();
      if (!dialog.open) return;
      if (result.text === null) return notice(tr("previewUnsupported"));
      next = result.next;
      if (offsets.length > 1 || next !== null) {
        page.textContent = tr("previewPage",{n:offsets.length});
        previous.hidden = forward.hidden = false;
        forward.disabled = next === null;
      }
      if (!result.text) return notice(tr("previewEmpty"));
      body.replaceChildren(el("pre","",result.text));
      body.scrollTop = 0;
    } catch (error) {
      if (error.name !== "AbortError") notice(tr("previewFailed") + " · " + error.message);
    } finally {
      previous.disabled = offsets.length === 1;
      body.removeAttribute("aria-busy");
    }
  }
  dialog.onclose = () => {
    controller.abort();
    if (objectURL) URL.revokeObjectURL(objectURL);
    dialog.remove();
  };
  dialog.showModal();
  read();
}

function showFiles(content, path) {
  const root = el("section","files");
  root.dataset.path = path;
  root.reload = () => busy ? undefined : load();
  const bar = el("div", "row resource-bar");
  const crumbs = el("div","row crumbs"), status = el("span","caption");
  const input = el("input");
  input.type = "file";
  input.hidden = true;
  input.multiple = true;
  let dir = "", filter = "", entries = [], max = 0, busy = false, ticket = 0;
  const upload = resourceButton("upload", "action", () => input.click(), "upload");
  const search = searchBox("searchFiles", value => { filter = value.toLowerCase(); draw(); });
  const table = el("div", "file-table");
  const error = el("p","error");
  const list = el("div","file-list");
  bar.append(crumbs,el("div","spacer"),status,upload,input);
  table.append(search,list);
  const hint = el("p","drop-hint",tr("drop"));
  hint.dataset.i18n = "drop";
  root.append(bar,error,table,hint);
  root.addEventListener("languagechange",draw);
  content.append(root);
  disposers.push(() => root.querySelector(".file-preview")?.close());

  function go(folder) {
    dir = folder;
    filter = search.querySelector("input").value = "";
    draw();
  }
  function draw() {
    if (!busy) status.textContent = tr("fileCount",{n:entries.length}) + " · " + tr("fileLimit",{max:bytes(max)});
    crumbs.replaceChildren(button(tr("root"),"link",() => go("")));
    let prefix = "";
    for (const part of dir.split("/").filter(Boolean)) {
      prefix += part + "/";
      const folder = prefix;
      crumbs.append("›", button(part,"link",() => go(folder)));
    }
    const folders = new Map(), files = [];
    for (const file of entries) {
      if (!file.path.startsWith(dir)) continue;
      const relative = file.path.slice(dir.length);
      if (!relative.toLowerCase().includes(filter)) continue;
      const slash = relative.indexOf("/");
      if (slash !== -1 && !filter) {
        const name = relative.slice(0,slash);
        folders.set(name,(folders.get(name)||0)+1);
      } else files.push(file);
    }
    list.replaceChildren();
    const counts = new Map();
    for (const f of files) counts.set(f.path,(counts.get(f.path)||0)+1);
    const versions = new Map(counts);
    const items = [...folders].map(([folder,count]) => ({folder,count})).concat(files);
    appendRows(list,items,f => {
      const row = el("div","file-row");
      if (f.folder !== undefined) {
        row.append(button(f.folder + " /", "file-title", () => go(dir + f.folder + "/"), "folder"),
                   el("span", "caption",tr("fileCount",{n:f.count})));
        return row;
      }
      const version = counts.get(f.path);
      counts.set(f.path,version-1);
      const download = () => downloadFile(path + "/" + f.endpoint, f.path.split("/").at(-1));
      const open = () => previewFile(root,path,f,versions.get(f.path)>1 ? version : null,download);
      const title = button(f.path.slice(dir.length), "file-title", open, "file");
      title.setAttribute("aria-haspopup","dialog");
      row.classList.add("previewable");
      row.onclick = event => {
        if (!event.target.closest("button")) title.click();
      };
      if (versions.get(f.path) > 1) title.append(el("small","count","v" + version));
      title.title = tr("previewOpen") + " · " + f.path + (f.sha256 ? "\nSHA-256 " + f.sha256 : "");
      const stamp = f.uploaded ? new Date(f.uploaded*1000).toLocaleString(locale) : tr("generated");
      row.append(title, el("span","caption",stamp), el("span","caption",f.lines !== undefined ?
        tr("lines",{n:f.lines}) : f.size === undefined ? "JSON" : bytes(f.size)), button(tr("download"),"icon",download,"download"));
      return row;
    });
    if (!list.childElementCount) list.append(el("p","no-logs",filter ? tr("noMatchingFiles") : tr("noFiles")));
  }
  async function load() {
    const mine = ++ticket;
    try {
      const result = await api(path + "/files");
      if (mine !== ticket || !root.isConnected) return;
      max = result.max_bytes;
      const stored = result.files.map(f => ({...f, endpoint:"files/" + f.id}));
      const generated = [{endpoint:"config.json"}, {endpoint:"summary.json"}];
      if (result.lines) generated.push({endpoint:"output.log",lines:result.lines});
      const next = generated.map(f => ({...f, path:stored.some(s => s.path === f.endpoint) ?
        "generated/" + f.endpoint : f.endpoint})).concat(stored);
      // Uploaded versions are immutable. Don't erase the current selection,
      // scroll position or in-progress list when an idle poll returns them.
      if (entries.length === next.length && entries.every((f,i) =>
          f.endpoint === next[i].endpoint && f.path === next[i].path && f.lines === next[i].lines)) {
        status.textContent = tr("fileCount",{n:entries.length}) + " · " + tr("fileLimit",{max:bytes(max)});
        return;
      }
      entries = next;
      draw();
    } catch (e) { error.textContent = e.message; }
  }
  async function post(files) {
    if (busy || !files.length) return;
    const base = dir;
    busy = upload.disabled = true;
    error.textContent = "";
    const failures = [];
    for (const file of files) {
      const report = n => status.textContent = `${file.name} · ${bytes(n)} / ${bytes(file.size)}`;
      report(0);
      try {
        if (max && file.size > max) throw new Error(tr("tooLarge",{max:bytes(max)}));
        await sendFile(path, base + file.name, file, report);
      } catch (e) { failures.push(file.name + " · " + e.message); }
    }
    busy = upload.disabled = false;
    input.value = "";
    error.textContent = failures.join("\n");
    if (root.isConnected) await load();
    else if (failures.length) message(error.textContent);
  }
  if (globalThis.runatlasDemo) {
    upload.hidden = hint.hidden = true;
    root.ondragover = root.ondrop = event => event.preventDefault();
    return load();
  }
  input.onchange = () => post([...input.files]);
  root.ondragover = e => { e.preventDefault(); table.classList.add("drag"); };
  root.ondragleave = () => table.classList.remove("drag");
  root.ondrop = e => {
    e.preventDefault();
    table.classList.remove("drag");
    post([...e.dataTransfer.files]);
  };
  load();
}
