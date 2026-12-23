"use strict";

function comparisonRuns() {
  const ids = new Set(getPref("compareIds",[]));
  const byId = new Map(state.runs.map(r=>[r.id,r]));
  return [...ids].map(id=>byId.get(id)).filter(Boolean);
}

// Keep types and nested keys distinct. Arrays are one setting, not hundreds of rows.
function configFields(config) {
  const fields = new Map();
  function visit(value,path) {
    if (value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length) {
      for (const key of Object.keys(value).sort()) {
        const part = key.replace(/[.\\]/g,"\\$&");
        visit(value[key],path ? path+"."+part : part);
      }
    } else if (path) fields.set(path,JSON.stringify(value));
  }
  visit(config,"");
  return fields;
}

const comparisonCache = new WeakMap();
function comparisonMetrics(data) {
  if (comparisonCache.has(data)) return comparisonCache.get(data);
  const fields = new Map();
  for (const [key,points] of Object.entries(data.series)) {
    let final, low = Infinity, high = -Infinity, last = -Infinity;
    for (const [step,value] of points) {
      if (!Number.isFinite(value)) continue;
      if (step >= last) { last = step; final = value; }
      low = Math.min(low,value);
      high = Math.max(high,value);
    }
    if (final !== undefined) fields.set(key,[final,low,high]);
  }
  comparisonCache.set(data,fields);
  return fields;
}

function comparisonFile(rows,format) {
  if (format === "csv") return rows.map(row=>row.map(v=>{
    let text = String(v);
    if (typeof v === "string" && /^\s*[=+@-]/.test(text)) text = "'"+text;
    return '"'+text.replaceAll('"','""')+'"';
  }).join(",")).join("\r\n");
  if (format === "tex") return ["\\begin{tabular}{l"+"r".repeat(rows[0].length-1)+"}",
    ...rows.map(row=>row.map(latexText).join(" & ")+" \\\\"),"\\end{tabular}"].join("\n");
  const lines = rows.map(row=>"| "+row.map(v=>String(v).replace(/[\\|]/g,"\\$&")
    .replaceAll("<","&lt;").replace(/[\r\n]/g," ")).join(" | ")+" |");
  lines.splice(1,0,"|"+rows[0].map(()=>" --- |").join(""));
  return lines.join("\n");
}

// Limit layout work for tall tables. Export always reads the full column data.
function comparisonBody(wrap,grid,names,columns) {
  const body = grid.createTBody();
  const rowHeight = 40;
  const windowed = names.length > 50 && names.length * columns.length > 1000;
  const visible = new Map();
  let first = -1, end = -1;
  function create(i) {
    const row = el("tr"), label = el("th","",names[i]);
    row.setAttribute("aria-rowindex",i+2);
    label.scope = "row";
    row.append(label);
    for (const {values,stat} of columns) {
      const different = !stat && values[i] !== values[0];
      row.append(el("td",different ? "different":"",values[i] ?? "—"));
    }
    if (windowed) for (const cell of row.cells) cell.title = cell.textContent;
    return row;
  }
  if (!windowed) {
    names.forEach((_,i)=>body.append(create(i)));
    return;
  }
  grid.classList.add("compare-window");
  grid.setAttribute("aria-rowcount",names.length+1);
  const before = body.insertRow(), after = body.insertRow();
  for (const spacer of [before,after]) spacer.setAttribute("aria-hidden","true");
  function paint() {
    const top = Math.floor(wrap.scrollTop/rowHeight);
    const start = Math.max(0,top-6);
    const stop = Math.min(names.length,top+Math.ceil(innerHeight*.55/rowHeight)+6);
    if (first===start && end===stop) return;
    first=start;
    end=stop;
    for (const [i,row] of visible) if (i<start || i>=stop) {
      visible.delete(i);
      row.remove();
    }
    let next = after;
    for (let i=stop-1;i>=start;i--) {
      if (!visible.has(i)) {
        const row=create(i);
        visible.set(i,row);
        body.insertBefore(row,next);
      }
      next=visible.get(i);
    }
    before.style.height=start*rowHeight+"px";
    after.style.height=(names.length-stop)*rowHeight+"px";
  }
  wrap.onscroll=paint;
  paint();
}

function showComparisonPage(content) {
  const runs = comparisonRuns(), ids = new Set(runs.map(r=>r.id));
  const old = content.querySelector(".compare-page");
  const same = old?.dataset.project === state.project;
  const page = el("div","compare-page"), chooser = el("section","compare-picker"), main = el("section","compare-main");
  page.dataset.project = state.project;
  const search = el("input"), list = el("div","compare-list");
  search.type = "search";
  search.placeholder = tr("searchRuns");
  search.setAttribute("aria-label",search.placeholder);
  if (same) search.value = old.querySelector("input[type=search]").value;
  const focus = same && old.contains(document.activeElement) ? document.activeElement : null;
  function filter() {
    for (const row of list.children) row.hidden = !row.textContent.toLowerCase().includes(search.value.trim().toLowerCase());
  }
  search.oninput = filter;
  for (const run of state.runs) {
    const label = el("label"), check = el("input");
    check.type = "checkbox";
    check.dataset.run = run.id;
    check.checked = ids.has(run.id);
    check.onchange = () => {
      if (check.checked) ids.add(run.id);
      else ids.delete(run.id);
      setPref("compareIds",[...ids]);
      showComparisonPage(content);
      refresh(true);
    };
    label.append(check,el("span","",run.name));
    label.title = run.id;
    list.append(label);
  }
  filter();
  chooser.append(el("h2","",tr("runs")+" · "+runs.length),search,list);
  const header = el("div","row");
  header.append(el("h1","",tr("compareTitle")));
  main.append(header);
  const options = el("label","row"), diff = el("input");
  diff.type = "checkbox";
  diff.checked = getPref("compareDiff",false);
  diff.onchange = () => { setPref("compareDiff",diff.checked); showComparisonPage(content); };
  options.append(diff,el("span","",tr("compareDiff")));
  const ready = runs.every(run=>!needsMetrics(run,new Set()));
  if (runs.length < 2 || !ready) main.append(el("p","",tr(runs.length < 2 ? "compareHelp":"loadingMetrics")));
  else {
    const counts = new Map();
    for (const {name} of runs) counts.set(name,(counts.get(name) ?? 0)+1);
    const names = runs.map(r=>counts.get(r.name)>1 ? r.name+" · "+r.id : r.name);
    const rows = [[tr("compareRun")],...names.map(name=>[name])];
    function table(title,columns,empty) {
      const wrap = el("div","compare-wrap");
      main.append(el("h2","",title),wrap);
      if (!columns.length) {
        wrap.append(el("p","",tr(empty)));
        return;
      }
      const grid = el("table"), head = grid.createTHead().insertRow();
      grid.setAttribute("aria-label",title);
      grid.style.setProperty("--compare-min",180+columns.length*155+"px");
      head.append(el("th","",tr("compareRun")));
      for (const {name,stat} of columns) {
        const heading = el("th","",name);
        if (stat) heading.append(el("span","",stat));
        head.append(heading);
        rows[0].push(title+" / "+name+(stat ? " · "+stat : ""));
      }
      comparisonBody(wrap,grid,names,columns);
      for (const {values} of columns) {
        for (let i=0;i<names.length;i++) rows[i+1].push(values[i] ?? "—");
      }
      wrap.append(grid);
    }
    const keys = maps=>[...new Set(maps.flatMap(map=>[...map.keys()]))].sort();
    main.append(options);
    const config = [], settings = runs.map(r=>configFields(r.config));
    for (const name of keys(settings)) {
      const values = settings.map(map=>map.get(name));
      if (!diff.checked || new Set(values).size>1) config.push({name,values});
    }
    table(tr("configTitle"),config,"compareSame");
    const metrics = [], data = runs.map(r=>comparisonMetrics(state.data.get(r.id)));
    for (const name of keys(data)) {
      ["compareFinal","compareMin","compareMax"].forEach((kind,i)=>{
        metrics.push({name,stat:tr(kind),values:data.map(map=>map.get(name)?.[i])});
      });
    }
    table(tr("summary"),metrics,"noRecordedMetrics");
    for (const [ext,title] of [["csv","CSV"],["md","Markdown"],["tex","LaTeX"]]) {
      header.append(button(title,"soft",()=>downloadExport(new Blob([comparisonFile(rows,ext)],
        {type:(ext==="csv"?"text/csv":"text/plain")+";charset=utf-8"}),state.project+"-compare."+ext),"download"));
    }
  }
  page.append(chooser,main);
  const offsets = same ? [...old.querySelectorAll(".compare-list,.compare-wrap")].map(n=>[n.scrollLeft,n.scrollTop]) : [];
  if (old?.dispose) {
    old.dispose();
    const i = disposers.indexOf(old.dispose);
    if (i >= 0) disposers.splice(i,1);
  }
  if (page.querySelector(".compare-window")) {
    const observer = new ResizeObserver(()=>page.querySelectorAll(".compare-wrap").forEach(n=>n.onscroll?.()));
    observer.observe(page);
    page.dispose = ()=>observer.disconnect();
    disposers.push(page.dispose);
  }
  content.replaceChildren(page);
  page.querySelectorAll(".compare-list,.compare-wrap").forEach((n,i)=>{
    if (offsets[i]) n.scrollTo(...offsets[i]);
    n.onscroll?.();
  });
  if (focus) {
    const input = focus.type==="search" ? search : focus.dataset.run ?
      [...list.querySelectorAll("input")].find(n=>n.dataset.run===focus.dataset.run) :
      focus.type==="checkbox" ? diff : [...header.querySelectorAll("button")].find(b=>b.textContent===focus.textContent);
    input?.focus({preventScroll:true});
  }
}
