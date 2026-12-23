"use strict";

// Two-sided 95% Student interval, df = n - 1. The large-df expansion
// avoids replacing t with a normal critical value for small experiments.
function tCritical(df) {
  const small = [NaN,12.706205,4.302653,3.182446,2.776445,2.570582,2.446912,2.364624,2.306004,
    2.262157,2.228139,2.200985,2.178813,2.160369,2.144787,2.13145,2.119905,2.109816,2.100922,
    2.093024,2.085963,2.079614,2.073873,2.068658,2.063899,2.059539,2.055529,2.051831,2.048407,
    2.04523,2.042272];
  if (df < small.length) return small[df];
  const z = 1.95996398454;
  return z + (z**3+z)/(4*df) + (5*z**5+16*z**3+3*z)/(96*df**2) +
    (3*z**7+19*z**5+17*z**3-15*z)/(384*df**3);
}

function seedStats(values) {
  let n = 0, mean = 0, sum = 0;
  for (const value of values) {
    const delta = value-mean;
    mean += delta / ++n;
    sum += delta * (value-mean);
  }
  if (!n) return null;
  const sd = n > 1 ? Math.sqrt(Math.max(0,sum/(n-1))) : null;
  const margin = n > 1 ? tCritical(n-1)*sd/Math.sqrt(n) : null;
  return {n,mean,sd,margin};
}

function runGroup(run, overrides) {
  return String(overrides.get(run.id) ?? run.metadata?.group ?? run.config?.group ?? "").trim();
}

function seedGroups(runs, overrides) {
  const groups = new Map(), duplicates = [], unknown = [];
  for (const run of [...runs].sort((a,b)=>b.created-a.created || b.id.localeCompare(a.id))) {
    const group = runGroup(run,overrides);
    const seed = run.metadata?.seed ?? run.config?.seed;
    const hasSeed = seed != null && String(seed).trim() !== "";
    const key = group ? "group/"+group : "run/"+run.id;
    if (!groups.has(key)) groups.set(key,{key,name:group || run.name,members:new Map()});
    const {members} = groups.get(key);
    const unit = hasSeed ? "seed/"+seed : "run/"+run.id;
    if (members.has(unit)) duplicates.push(run.name);
    else members.set(unit,run);
    if (!hasSeed && group) unknown.push(run.name);
  }
  return {groups:[...groups.values()].sort((a,b)=>a.name.localeCompare(b.name)),duplicates,unknown};
}

// Require the same independent runs at each plotted x. Do not interpolate
// sparse evaluations or let early-stopped seeds disappear from the mean.
function aggregateSeeds(traces, mode) {
  const points = [], band = [];
  if (!traces.length) return {points,band};
  const ordered = [...traces].sort((a,b)=>a.length-b.length);
  const offsets = new Array(ordered.length).fill(0);
  for (const [x,y] of ordered[0]) {
    const values = [y];
    for (let i=1;i<ordered.length;i++) {
      const trace = ordered[i];
      while (offsets[i]<trace.length && trace[offsets[i]][0]<x) offsets[i]++;
      if (trace[offsets[i]]?.[0] !== x) break;
      values.push(trace[offsets[i]][1]);
    }
    if (values.length !== ordered.length) continue;
    const sample = seedStats(values);
    points.push([x,sample.mean]);
    const half = mode === "sd" ? sample.sd : mode === "ci" ? sample.margin : null;
    if (half != null) band.push([x,sample.mean-half,sample.mean+half]);
  }
  return {points,band};
}

function latexText(value) {
  const replacements = {"\\":"\\textbackslash{}","~":"\\textasciitilde{}","^":"\\textasciicircum{}"};
  return String(value).replace(/[\\&%$#_{}~^]/g,c=>replacements[c] || "\\"+c).replace(/[\r\n]/g," ");
}

function finalRows(rows) {
  return rows.map(({name,metric,final,steps})=>{
    const {n,mean,sd,margin} = final;
    const format = v => String(Number(v.toPrecision(6)));
    const lo = steps.reduce((a,b)=>Math.min(a,b)), hi = steps.reduce((a,b)=>Math.max(a,b));
    return [name,metric,n,lo === hi ? lo : lo+"--"+hi,format(mean),sd == null ? "—" : format(sd),
      margin == null ? "—" : "["+format(mean-margin)+", "+format(mean+margin)+"]"];
  });
}

function latexTable(rows) {
  const body = finalRows(rows).map(row=>row.map(value=>value==="—" ? "--" : latexText(value)).join(" & ")+" \\\\");
  return ["\\begin{tabular}{llrrrrl}","\\hline","Group & Metric & $n$ & Last step & Mean & SD & 95\\% CI \\\\",
    "\\hline",...body,"\\hline","\\end{tabular}",""].join("\n");
}

// null follows all current and future runs. An explicit subset never imports
// Workspace visibility, filters or unrelated new runs.
function statisticsRuns(runs, ids) {
  if (!Array.isArray(ids)) return runs;
  const chosen = new Set(ids);
  return runs.filter(run=>chosen.has(run.id));
}

function analysisChoices(catalog, chosen, metric, axis) {
  const available = [...chosen].map(id=>new Set(Object.hasOwn(catalog,id) ? catalog[id] : []));
  const keys = [...new Set(available.flatMap(names=>[...names]))].sort();
  const value = keys.includes(metric) ? metric : "";
  const coverage = !value || !axis ? 0 : available.filter(names=>names.has(value) && (
    axis === "epoch" ? names.has("epoch") || names.has("train/epoch") :
    axis.startsWith("metric:") ? names.has(axis.slice(7)) : true
  )).length;
  return {keys,value,coverage};
}

const statBands = {sd:"stdDev",ci:"confidence",none:"meanOnly"};

function editAnalysis(index = -1) {
  const analyses = getPref("analyses",[]), saved = analyses[index];
  const items = state.runs, chosen = new Set(saved ? statisticsRuns(items,saved.runIds).map(r=>r.id) : []);
  const draft = new Map(saved?.groups ?? getPref("seedGroups",[]));
  const dialog = el("dialog","stat-dialog"), head = el("div","row stat-modal-head");
  const title = tr(saved ? "editAnalysis" : "addAnalysis");
  dialog.setAttribute("aria-label",title);
  const cancel = () => dialog.close();
  head.append(el("h2","",title),el("div","spacer"),button(tr("close"),"icon",cancel,"close"));
  const body = el("div","stat-body"), left = el("section","stat-runs"), right = el("section","stat-fields");
  const foot = el("div","row stat-modal-foot");
  const abort = new AbortController();
  function commit() {
    setPref("analyses",analyses);
    delete dialog.dataset.pending;
    dialog.close();
    refresh(true);
  }
  const apply = button(tr(saved ? "save" : "addAnalysis"),"action",()=>{
    const next = {runIds:[...chosen],metric:metric.value,axis:axis.value,mode:shading.value,
      groups:[...draft].filter(([id])=>chosen.has(id))};
    if (saved) analyses[index] = next;
    else analyses.unshift(next);
    commit();
  });
  apply.disabled = true;
  if (saved) foot.append(button(tr("removeAnalysis"),"link stat-remove",()=>{
    if (!window.confirm(tr("confirmAnalysis"))) return;
    analyses.splice(index,1);
    commit();
  },"trash"));
  foot.append(el("div","spacer"),button(tr("cancel"),"soft",cancel),apply);
  body.append(left,right);
  dialog.append(head,body,foot);
  dialog.onclose = () => {
    abort.abort();
    const pending = dialog.isConnected && dialog.dataset.pending;
    dialog.remove();
    if (pending) render();
  };
  $("content").append(dialog);

  const metric = el("select"), axis = el("select");
  const shading = selectBox("statBand",{"":"statPlaceholder",...statBands},syncFields);
  let preferred = saved?.metric ?? "";
  syncAxis(axis,[],saved?.axis ?? "step",tr("statPlaceholder"));
  shading.value = saved?.mode ?? "sd";
  for (const [key,select] of [["statMetric",metric],["xAxis",axis],["statBand",shading]]) {
    select.id = "stats-"+key;
    select.required = true;
    const field = el("label","stat-control",tr(key));
    field.append(select);
    right.append(field);
  }
  const relativeNote = el("p","axis-note",tr("relativeHelp"));
  relativeNote.id = "stat-relative-note";
  axis.setAttribute("aria-describedby",relativeNote.id);
  const relativeTip = el("span","relative-tip");
  relativeTip.append(el("strong","",tr("relative")),tr("relativeHelp"));
  relativeTip.setAttribute("role","tooltip");
  axis.parentElement.append(relativeNote,relativeTip);
  const hint = el("p","stat-coverage");
  hint.setAttribute("role","status");
  right.append(hint);
  const list = el("div","stat-options"), bar = el("div","row stat-actions");
  const count = el("strong","caption"), toggle = el("input"), bulk = el("label","row");
  toggle.type = "checkbox";
  bulk.append(toggle,document.createTextNode(tr("selectAll")));
  const clear = button(tr("clearAll"),"link",()=>{ chosen.clear(); draw(); });
  bar.append(bulk,clear,el("div","spacer"),count);
  const search = searchBox("searchRuns",draw);
  search.querySelector("input").autofocus = true;
  const filters = el("div","row stat-search");
  const filter = selectBox("state",{"":"allStates",finished:"finished",running:"running",failed:"failed",stopped:"stopped"},draw);
  filters.append(search,filter);
  left.append(el("h3","",tr("pickStatRuns")),filters,bar,list);
  let matches = [], catalog, loadError;
  function syncFields() {
    const {keys,value,coverage} = analysisChoices(catalog ?? {},chosen,preferred,axis.value);
    const signature = JSON.stringify(keys);
    if (metric.dataset.keys !== signature) {
      metric.replaceChildren(new Option(tr("statPlaceholder"),""),...keys.map(key=>new Option(key,key)));
      metric.dataset.keys = signature;
    }
    metric.value = value;
    if (catalog) preferred = value;
    syncAxis(axis,keys,axis.value,tr("statPlaceholder"));
    relativeNote.hidden = axis.value !== "relative";
    metric.disabled = axis.disabled = !keys.length;
    apply.disabled = !coverage || !shading.value;
    hint.textContent = loadError || (!items.length ? tr("noStatRuns") : !chosen.size ? tr("pickStatRuns") :
      !catalog ? tr("loadingMetrics") : !keys.length ? tr("noRecordedMetrics") :
      value && axis.value && coverage < chosen.size ? tr("statCoverage",{n:coverage,total:chosen.size}) : "");
    hint.hidden = !hint.textContent;
  }
  metric.onchange = ()=>{ preferred = metric.value; syncFields(); };
  axis.onchange = syncFields;
  function sync() {
    const n = matches.filter(item=>chosen.has(item.id)).length;
    toggle.checked = n > 0 && n === matches.length;
    toggle.indeterminate = n > 0 && n < matches.length;
    toggle.disabled = !matches.length;
    count.textContent = tr("statSelected",{n:chosen.size});
    clear.disabled = !chosen.size;
    syncFields();
  }
  function mark(key,checked) {
    if (checked) chosen.add(key);
    else chosen.delete(key);
  }
  toggle.onchange = () => {
    for (const item of matches) mark(item.id,toggle.checked);
    draw();
  };
  function draw() {
    const term = search.querySelector("input").value.trim().toLowerCase();
    matches = items.filter(item=>{
      if (filter.value && item.status !== filter.value) return false;
      const text = [item.name,item.id,runGroup(item,draft),item.metadata.seed ?? item.config.seed].join(" ");
      return text.toLowerCase().includes(term);
    });
    list.replaceChildren();
    if (!matches.length) list.append(el("p","caption",tr("noMatchingRuns")));
    appendRows(list,matches,item=>{
      const row = el("label","stat-option"), check = el("input");
      check.type = "checkbox";
      check.checked = chosen.has(item.id);
      check.onchange = ()=>{ mark(item.id,check.checked); sync(); };
      const name = el("span","",item.name);
      const seed = item.metadata.seed ?? item.config.seed, group = runGroup(item,draft);
      const label = [group,seed == null ? "" : "Seed "+seed].filter(s=>s && !item.name.includes(s)).join(" · ");
      if (label) name.append(el("small","caption",label));
      row.append(check,name,status(item));
      row.title = item.id;
      return row;
    });
    sync();
  }
  // Group changes are scoped to this analysis and discarded on cancel.
  const editor = el("details","stat-groups"), group = el("input"), suggestions = el("datalist");
  suggestions.id = "group-choices";
  group.setAttribute("list",suggestions.id);
  group.placeholder = tr("groupName");
  group.setAttribute("aria-label",group.placeholder);
  group.maxLength = 180;
  const tools = el("div","row");
  const names = new Set(items.map(run=>runGroup(run,draft)).filter(Boolean));
  suggestions.append(...[...names].map(n=>new Option(n,n)));
  const assign = name => {
    for (const id of chosen) {
      if (name) draft.set(id,name);
      else draft.delete(id);
    }
    if (name && !names.has(name)) {
      names.add(name);
      suggestions.append(new Option(name,name));
    }
    group.value = "";
    search.querySelector("input").value = "";
    draw();
  };
  tools.append(group,suggestions,button(tr("assignGroup"),"soft",()=>{ if (group.value.trim()) assign(group.value.trim()); }),
    button(tr("resetGroup"),"link",()=>assign("")));
  editor.append(el("summary","",tr("editGroups")),el("p","",tr("groupHelp")),tools);
  left.append(editor);
  draw();
  dialog.showModal();
  apiResponse("/api/projects/"+state.project+"/metric-keys",null,"GET",abort.signal)
    .then(response=>response.json()).then(data=>{ catalog = data; syncFields(); })
    .catch(error=>{ if (!abort.signal.aborted) { loadError = error.message; syncFields(); } });
}

function metricSummary(group,metric,axis,mode) {
  const traces = [], values = [], steps = [], missing = [];
  for (const run of group.members.values()) {
    const raw = state.data.get(run.id)?.series?.[metric];
    if (!Array.isArray(raw) || !raw.length) { missing.push(run.name); continue; }
    values.push(raw.at(-1)[1]);
    steps.push(raw.at(-1)[0]);
    traces.push(axis === "step" ? raw : axis === "relative" ? raw.map(([x,y])=>[x-raw[0][0],y]) :
      projectX(raw,coordinatesFor(run.id,axis)));
  }
  const row = values.length ? {name:group.name,metric,final:seedStats(values),steps} : null;
  return {row,missing,...aggregateSeeds(traces,mode)};
}

// New cards are prepended. Assign older groups first so a new chart
// comparing a subset uses the same colors as the originals.
function analysisColors(panels,swatches) {
  const colors = new Map();
  for (const panel of [...panels].reverse()) {
    for (const {key} of panel.groups) {
      if (!colors.has(key)) colors.set(key,swatches[colors.size%swatches.length]);
    }
  }
  return colors;
}

function statChart(metric,groups,axis,mode,colors) {
  const card = el("section","detail statistics"), header = el("div","row stat-chart-head");
  const body = el("div","stat-chart-body");
  const legend = el("div","row stat-legend"), series = [], missing = [], noMatch = [], rows = [];
  const title = el("h2"), start = metric.lastIndexOf("/")+1;
  if (start) title.append(el("span","",metric.slice(0,start)));
  title.append(metric.slice(start));
  header.append(title,legend);
  card.append(header,body);
  let chart;
  function linkGroup(node,key) {
    setCurveColor(node,colors.get(key));
    // Closing the editor can put a row under a stationary mouse.
    node.onmousemove = ()=>chart?.highlight(key);
    node.onmouseleave = ()=>chart?.highlight("");
  }
  for (const group of groups) {
    const result = metricSummary(group,metric,axis,mode);
    missing.push(...result.missing);
    if (!result.row) continue;
    rows.push({...result.row,key:group.key,plotted:!!result.points.length});
    if (!result.points.length) { noMatch.push(group.name); continue; }
    const color = colors.get(group.key), name = group.name+" (n="+result.row.final.n+")";
    series.push({id:group.key,name,color,points:result.points,band:result.band,mode:"raw",
      continuousX:axis !== "step" && axis !== "relative",original:false});
    const item = el("span","row");
    linkGroup(item,group.key);
    item.append(el("i","run-color"),el("span","",group.name),el("small","","n="+result.row.final.n));
    legend.append(item);
  }
  if (series.length) {
    const plot = el("div","plot zoomable"), tip = el("div","tip"), badge = el("div","zoom-range");
    badge.append(el("span"));
    tip.hidden = true;
    plot.append(el("canvas"),el("canvas","cursor"),tip,badge);
    body.append(plot,el("div","axis-label",xTitle(axis)));
    chart = drawChart(plot,series,null,range=>chart.setZoom(range));
    disposers.push(chart.dispose);
  }
  if (missing.length) body.append(el("p","warning",tr("missingMetric")+" "+missing.join(", ")));
  if (noMatch.length) body.append(el("p","warning",tr("noSharedX")+" "+noMatch.join(", ")));
  if (rows.length) body.append(analysisResults(rows,linkGroup));
  return card;
}

function analysisResults(rows,linkGroup) {
  const table = el("table","stat-table"), header = table.createTHead().insertRow();
  table.setAttribute("aria-label",rows[0].metric+" · "+tr("finalMetrics"));
  for (const label of [tr("groupName"),"n",tr("lastStepRange"),tr("statMean"),"SD","95% CI"]) {
    header.append(el("th","",label));
  }
  const body = table.createTBody();
  // The title already identifies the metric. Keep it in the standalone LaTeX export.
  for (const [index,[name,,...values]] of finalRows(rows).entries()) {
    const line = body.insertRow();
    const group = el("span","row",name);
    if (rows[index].plotted) {
      linkGroup(line,rows[index].key);
      group.prepend(el("i","run-color"));
    }
    line.insertCell().append(group);
    for (const value of values) {
      const cell = line.insertCell();
      cell.textContent = value;
      cell.dataset.label = header.cells[cell.cellIndex].textContent;
    }
  }
  const section = el("section","stat-results"), wrap = el("div","table-wrap"), tableHead = el("div","row stat-heading");
  tableHead.append(el("h2","",tr("finalMetrics")),el("div","spacer"),button(tr("latexExport"),"link",()=>{
    downloadBlob(new Blob([latexTable(rows)],{type:"text/plain;charset=utf-8"}),state.project+"-statistics.tex");
  },"download"));
  wrap.append(table);
  section.append(tableHead,wrap);
  return section;
}

function showStatistics(content) {
  const analyses = getPref("analyses",[]);
  const intro = el("section","stat-intro"), title = el("div");
  title.append(el("h1","",tr("statistics")),el("p","",tr("statPurpose")));
  const add = button(tr("addAnalysis"),"action",()=>editAnalysis(),"plus");
  add.id = "add-analysis";
  add.setAttribute("aria-haspopup","dialog");
  if (!analyses.length) {
    intro.classList.add("stat-start");
    intro.append(icon("stats"));
  }
  intro.append(title,add);
  content.append(intro);
  if (!analyses.length) return;
  const grid = el("div","stat-grid");
  content.append(grid);
  const panels = analyses.map(analysis=>{
    const runs = statisticsRuns(state.runs,analysis.runIds);
    return {runs,...seedGroups(runs,new Map(analysis.groups))};
  });
  const colors = analysisColors(panels,palette);
  for (const [index,analysis] of analyses.entries()) {
    const {runIds,metric,axis,mode} = analysis;
    const {runs,groups,duplicates,unknown} = panels[index];
    const card = statChart(metric,groups,axis,mode,colors);
    const meta = el("div","row stat-summary");
    const edit = button(tr("editAnalysis"),"link",()=>editAnalysis(index),"edit");
    edit.setAttribute("aria-haspopup","dialog");
    meta.append(el("span","",tr("statRunCount",{n:runs.length,total:runIds.length})+" · "+xTitle(axis)+" · "+tr(statBands[mode])),
      el("div","spacer"),edit);
    card.firstChild.after(meta);
    const body = card.querySelector(".stat-chart-body");
    if (!runs.length) body.append(el("p","warning",tr("noStatRuns")));
    if (duplicates.length) body.append(el("p","warning",tr("duplicateSeed")+" "+duplicates.join(", ")));
    if (unknown.length) body.append(el("p","warning",tr("unknownSeed")+" "+unknown.join(", ")));
    grid.append(card);
  }
}
