"use strict";

function runHistory(run, previous) {
  const key = url(run.id) + "/records";
  const group = run.metadata.group ?? run.config.group, seed = run.metadata.seed ?? run.config.seed;
  const identity = JSON.stringify([key, locale, group, seed]);
  const root = previous?.dataset.identity === identity ? previous : el("section","detail history");
  if (root === previous && root.records && root.recordId === run.record_id) return root;
  if (root !== previous) {
    root.dataset.identity = identity;
    root.append(el("h2","",tr("reproducibility")));
    if (group != null || seed != null) root.append(el("p","",[group,seed == null ? "" : "Seed " + seed].filter(Boolean).join(" · ")));
  }
  root.querySelector(".error")?.remove();
  const abort = new AbortController();
  disposers.push(() => abort.abort());
  const record = state.launchHistory;
  const load = record?.key === key && record.recordId === run.record_id ? Promise.resolve(record)
    : apiResponse(key,null,"GET",abort.signal).then(res => res.json());
  load.then(({records}) => {
    if (abort.signal.aborted) return;
    state.launchHistory = {key,recordId:run.record_id,records};
    root.records = true;
    root.recordId = run.record_id;
    root.querySelector(".no-history")?.remove();
    if (!records.length) return root.append(el("p","no-history",tr("noHistory")));
    const firstLaunch = root.querySelector(".launch");
    const paths = root.querySelector(".paths");
    const checkpoints = records.filter(item=>item.kind === "checkpoint");
    if (checkpoints.length) {
      const list = el("details","paths");
      list.append(el("summary","",tr("localPaths") + " (" + checkpoints.length + ")"));
      for (const {data} of checkpoints) {
        const row = el("div","path-row");
        row.append(el("span","caption",tr("step")+" "+data.step),el("code","",data.path));
        list.append(row);
      }
      list.open = paths?.open ?? true;
      const offset = paths?.scrollTop ?? 0;
      if (paths) paths.replaceWith(list);
      else root.insertBefore(list, firstLaunch);
      list.scrollTop = offset;
    }
    // Records are append-only and newest first. Checkpoints never invalidate a launch.
    const launches = records.filter(item=>item.kind === "launch");
    const added = launches.length - root.querySelectorAll(".launch").length;
    for (const {data,time} of launches.slice(0, added)) {
      const launch = el("details","launch");
      launch.open = !root.querySelector(".launch");
      launch.append(el("summary","",tr("launch") + " · " + new Date(time*1000).toLocaleString(locale)));
      const fields = el("dl","launch-fields");
      for (const [label,value] of [["Git",data.commit && [data.branch,data.commit,data.dirty ? tr("modified") : ""].filter(Boolean).join(" · ")],
        ["Python",[data.python,data.executable].join(" · ")],[tr("envPrefix"),data.prefix],[tr("launchCommand"),data.command]]) {
        if (value) fields.append(el("dt","",label),el("dd","",value));
      }
      launch.append(fields);
      if (data.dependencies_omitted) launch.append(el("p","",tr("largePackages")));
      for (const [label,items] of [["Python / pip",data.python_packages],["Conda",data.conda_packages]]) {
        if (!Array.isArray(items) || !items.length) continue;
        const packages = el("details","packages");
        const scroll = el("pre");
        scroll.append(el("span","",items.join("\n")));
        packages.append(el("summary","",label+" ("+items.length+")"),scroll);
        launch.append(packages);
      }
      root.insertBefore(launch, firstLaunch);
    }
  }).catch(error => { if (!abort.signal.aborted) root.append(el("p","error",error.message)); });
  return root;
}

function mediaGroups(files) {
  const groups = new Map();
  for (const file of files) {
    const match = /^media\/(image|video)\/(.+)\/(\d+)\.(png|jpg|gif|webp|mp4|webm)$/.exec(file.path);
    if (!match) continue;
    const [,kind,name,number,ext] = match, key = kind+"/"+name, step = Number(number);
    if (!Number.isSafeInteger(step) || !previewTypes.get(ext)?.startsWith(kind+"/")) continue;
    if (!groups.has(key)) groups.set(key,new Map());
    const frames = groups.get(key);
    if (!frames.has(step) || frames.get(step).uploaded < file.uploaded) frames.set(step,{...file,kind,name,step,ext});
  }
  return new Map([...groups].map(([key,frames])=>[key,[...frames.values()].sort((a,b)=>a.step-b.step)]));
}

function mediaTimeline(path, first) {
  const root = el("section","detail timeline"), header = el("div","row"),
    stage = el("div","media-stage"), slider = el("input"), label = el("output"),
    start = el("span"), end = el("span"), scale = el("div","media-scale");
  slider.type = "range";
  slider.min = 0;
  slider.setAttribute("aria-label",first.name+" · "+tr("step"));
  header.append(el("h3","",first.name),label);
  scale.append(start,slider,end);
  root.append(header,stage,scale);
  let frames = [], current, objectURL, controller, timer, visible = false;
  // Load only nearby panels. Do not download every video in a large experiment.
  const observer = new IntersectionObserver(entries => {
    visible = entries.at(-1).isIntersecting;
    if (visible && frames.length && !current) slider.oninput();
    if (!visible) {
      clear();
      current = undefined;
      stage.replaceChildren();
    }
  }, {rootMargin:"200px"});
  observer.observe(root);
  function clear() {
    clearTimeout(timer);
    controller?.abort();
    if (objectURL) URL.revokeObjectURL(objectURL);
    objectURL = null;
  }
  async function show(file) {
    const signal = controller.signal;
    try {
      const response = await apiResponse(path+"/files/"+file.id,null,"GET",signal);
      const blob = await response.blob();
      if (signal.aborted) return;
      const node = el(file.kind === "image" ? "img" : "video");
      if (file.kind === "image") node.alt = file.name;
      else { node.controls = true; node.playsInline = true; }
      node.onerror = () => { if (!signal.aborted) stage.textContent = tr("previewUnsupported"); };
      objectURL = URL.createObjectURL(blob.slice(0,blob.size,previewTypes.get(file.ext)));
      node.src = objectURL;
      stage.replaceChildren(node);
    } catch (error) {
      if (!signal.aborted) stage.textContent = error.message;
    } finally {
      if (!signal.aborted) stage.removeAttribute("aria-busy");
    }
  }
  slider.oninput = () => {
    const file = frames[Number(slider.value)];
    if (!visible || file.id === current?.id) return;
    current = file;
    clear();
    label.textContent = tr("step")+" "+file.step;
    slider.setAttribute("aria-valuetext",label.textContent);
    function load() {
      stage.setAttribute("aria-busy","true");
      stage.replaceChildren(el("div","media-loading"));
      controller = new AbortController();
      timer = setTimeout(()=>show(file),90);
    }
    if (file.size > mediaLimit) {
      stage.removeAttribute("aria-busy");
      stage.replaceChildren(button(tr("loadMedia")+" · "+bytes(file.size),"action",load));
    } else load();
  };
  function update(next) {
    const previous = frames[Number(slider.value)];
    const follow = previous?.step === frames.at(-1)?.step;
    frames = next;
    start.textContent = frames[0].step;
    end.textContent = frames.at(-1).step;
    slider.max = frames.length-1;
    slider.disabled = frames.length === 1;
    const index = follow ? -1 : frames.findIndex(f=>f.step===previous.step);
    slider.value = index < 0 ? slider.max : index;
    slider.oninput();
  }
  return {root,update,clear() { observer.disconnect(); clear(); }};
}

function showMedia(content,path) {
  const root = el("div","media"), panels = new Map(), status = el("p","caption");
  root.dataset.path = path;
  root.append(status);
  content.append(root);
  let ticket = 0;
  root.reload = async () => {
    const request = ++ticket;
    try {
      const groups = mediaGroups((await api(path+"/files")).files);
      if (ticket !== request || !root.isConnected) return;
      status.textContent = groups.size ? "" : tr("noMedia");
      status.hidden = !!groups.size;
      for (const [key,frames] of groups) {
        if (!panels.has(key)) {
          const pane = mediaTimeline(path,frames[0]);
          panels.set(key,pane);
          root.append(pane.root);
        }
        panels.get(key).update(frames);
      }
    } catch (error) { status.hidden = false; status.textContent = error.message; }
  };
  disposers.push(()=>{ ticket++; for (const pane of panels.values()) pane.clear(); });
  root.reload();
}
