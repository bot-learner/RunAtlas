"use strict";

const pageSizes = [5, 10, 15, 25, 50, 100];
const ruleFields = {
  state: ["running","finished","failed","stopped"],
  name: "text", tags: "text", author: "text", gpuType: "text", gpuCount: "number",
  step: "number", pinned: ["yes","no"]
};

function matchesRules(run, filter) {
  if (!filter.rules.length) return true;
  const fields = {
    state:run.status, name:run.name, tags:run.tags, author:run.metadata.author,
    gpuType:run.metadata.gpu_type, gpuCount:run.metadata.gpu_count,
    step:run.last_step < 0 ? null : run.last_step, pinned:run.pinned_at == null ? "no" : "yes"
  };
  const matches = ({field,op,value}) => {
    const raw = fields[field];
    if (raw == null) return false;
    if (ruleFields[field] === "number") {
      const n = Number(value);
      return {eq:raw === n, ne:raw !== n, gt:raw > n, lt:raw < n, gte:raw >= n, lte:raw <= n}[op];
    }
    const values = (Array.isArray(raw) ? raw : [raw]).map(v => v.toLowerCase());
    const needle = value.toLowerCase();
    const found = op === "contains" || op === "excludes"
      ? values.some(v => v.includes(needle)) : values.includes(needle);
    return op === "ne" || op === "excludes" ? !found : found;
  };
  return filter.join === "any" ? filter.rules.some(matches) : filter.rules.every(matches);
}

function runPage(runs, index, size) {
  const total = runs.length;
  const last = Math.max(0, Math.ceil(total / size) - 1);
  const page = Math.max(0, Math.min(last, index));
  const start = page * size;
  return {items:runs.slice(start,start+size),page,last,total,
    range:total ? (start + 1) + "–" + Math.min(start + size,total) : "0"};
}

// An absent ID is visible, even if a short run finished between refreshes.
// Only eye toggles change this preference. Filters and pagination are separate.
function loadHiddenRuns(runs) {
  const hidden = getPref("hiddenRuns", null);
  if (hidden !== null) return new Set(hidden);

  // Migrate the old list of selected IDs once, against this snapshot only.
  const saved = getPref("chosen", null);
  if (saved === null) return new Set();
  const chosen = new Set(saved);
  const ids = runs.map(run => run.id);
  const excluded = !chosen.size || ids.some(id => chosen.has(id))
    ? ids.filter(id => !chosen.has(id)) : [];
  setPref("hiddenRuns", excluded);
  return new Set(excluded);
}

function runShown(run) {
  return !state.hiddenRuns.has(run.id);
}

function setRunVisible(id, visible) {
  if (visible) state.hiddenRuns.delete(id);
  else state.hiddenRuns.add(id);
}

// Acknowledgement only silences the current gap. Keep the true elapsed time.
function idleReminders(runs, dismissed, now) {
  const alerts = new Map();
  let next = Infinity;
  for (const {id,status,inactivity} of runs) {
    if (status !== "running" || !inactivity) continue;
    const pause = dismissed.get(id);
    if (pause?.since === inactivity.since && pause.until > now)
      next = Math.min(next,pause.until);
    else alerts.set(id,inactivity);
  }
  return {alerts,next};
}

function resetRunList() {
  state.idleOnly = false;
  state.runPage = 0;
  const size = getPref("pageSize",15);
  state.pageSize = pageSizes.includes(size) ? size : 15;
  state.runFilter = getPref("runFilter",{join:"all",rules:[]});
  $("sort").value = getPref("sort","latest");
}

function changeRunPage(page) {
  state.runPage = page;
  showRuns();
  document.querySelector(".run-list").scrollTop = 0;
  if (state.tab === "table") render();
}

function pageMenu(anchor) {
  const menu = $("page-options");
  const options = pageSizes.map(n => {
    const b = button(String(n), "", () => {
      menu.hidePopover();
      state.pageSize = n;
      setPref("pageSize",n);
      changeRunPage(0);
    }, "check");
    b.setAttribute("role","menuitemradio");
    b.setAttribute("aria-checked",state.pageSize === n);
    return b;
  });
  menu.replaceChildren(el("div","menu-heading",tr("perPage")),...options);
  bindMenuKeys(menu,options,anchor);
  menu.showPopover({source:anchor});
  const rect = anchor.getBoundingClientRect();
  menu.style.left = Math.max(8,Math.min(innerWidth-menu.offsetWidth-8,rect.left)) + "px";
  menu.style.top = Math.max(8,rect.bottom + menu.offsetHeight + 14 > innerHeight
    ? rect.top-menu.offsetHeight-6 : rect.bottom+6) + "px";
  options[pageSizes.indexOf(state.pageSize)].focus({preventScroll:true});
}

function showPager(container, info) {
  const range = button(info.range,"range-button",e => pageMenu(e.currentTarget),"down");
  range.title = tr("perPage") + " · " + state.pageSize;
  range.setAttribute("aria-label",info.range + " · " + range.title);
  range.setAttribute("aria-haspopup","menu");
  const prev = button(tr("prevPage"),"icon",() => changeRunPage(info.page-1),"previous");
  const next = button(tr("nextPage"),"icon",() => changeRunPage(info.page+1),"next");
  prev.disabled = !info.page;
  next.disabled = info.page === info.last;
  container.replaceChildren(range,el("span","",tr("ofTotal",{n:info.total})),prev,next);
}

function openFilters() {
  const dialog = $("filter-editor"), root = $("filter-rules"), join = $("filter-join");
  join.value = state.runFilter.join;
  root.replaceChildren();
  const read = () => ({
    join:join.value,
    rules:[...root.children].map(row => {
      const [field,op,value] = row.querySelectorAll("select,input");
      return {field:field.value,op:op.value,value:value.value.trim()};
    }).filter(rule => rule.value !== "")
  });
  function update() {
    const filter = read();
    const n = state.runs.filter(r => matchesRules(r,filter) && matchesRun(r,$("find-run").value.trim().toLowerCase())).length;
    $("match-count").textContent = tr("matchedRuns",{n});
  }
  function choice(label,items) {
    const node = el("select");
    node.setAttribute("aria-label",tr(label));
    for (const key of items) node.add(new Option(tr(key),key));
    return node;
  }
  function add(saved) {
    const row = el("div","filter-rule");
    const field = choice("filterField",Object.keys(ruleFields));
    if (saved) field.value = saved.field;
    const remove = button(tr("removeRule"),"icon",()=>{row.remove();update();},"close");
    function build(initial) {
      const spec = ruleFields[field.value];
      const ops = spec === "number" ? ["eq","ne","gte","gt","lte","lt"] :
        spec === "text" ? ["contains","excludes","eq","ne"] : ["eq","ne"];
      const op = choice("operator",ops);
      let value;
      if (Array.isArray(spec)) {
        value = choice("filterValue",spec);
        value.add(new Option(tr(field.value === "state" ? "allStates" : "anyValue"),""),0);
        value.value = "";
      } else {
        value = el("input");
        value.type = spec;
        value.placeholder = tr("filterValue");
        value.setAttribute("aria-label",value.placeholder);
        if (spec === "number") value.min = 0;
      }
      if (initial) { op.value = initial.op; value.value = initial.value; }
      row.replaceChildren(field,op,value,remove);
      update();
    }
    field.onchange = () => build();
    root.append(row);
    build(saved);
  }
  if (state.runFilter.rules.length) state.runFilter.rules.forEach(add);
  else add();
  $("filter-form").oninput = update;
  $("add-filter").onclick = () => {add(); root.lastChild.querySelector("select").focus();};
  $("clear-filters").onclick = () => {root.replaceChildren(); join.value = "all"; add();};
  $("cancel-filters").onclick = () => dialog.close();
  $("filter-form").onsubmit = e => {
    e.preventDefault();
    state.runFilter = read();
    setPref("runFilter",state.runFilter);
    state.zoom.clear();
    dialog.close();
    changeRunPage(0);
    refresh(true);
  };
  dialog.showModal();
}
