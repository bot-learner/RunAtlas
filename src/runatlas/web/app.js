"use strict";

const $ = id => document.getElementById(id);
const statusRing = "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 ";
const paths = {
  inactive:"M10 3.3a2.3 2.3 0 0 1 4 0l9.4 16.1A1.9 1.9 0 0 1 21.75 22H2.25A1.9 1.9 0 0 1 .6 19.4ZM10.25 8h3.5l-.4 7h-2.7ZM13.75 18.2a1.75 1.75 0 1 1-3.5 0 1.75 1.75 0 1 1 3.5 0",
  atlas:"M1 20 11 3h4L5 20zM8 20l8-14 7 14h-5l-2-5-3 5z",
  branch:"M6 3v12m3 3a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM21 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM18 9c0 6-10 2-11 6",
  external:"M6 18 18 6M7 6h11v11",
  book:"M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14",
  issue:statusRing + "M14 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0",
  feedback:"M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-9l-5 3v-3a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM8 9h8m-8 4h5",
  sliders:"M3 6h4m4 0h10M3 18h10m4 0h4M3 12h12m4 0h2M7 4h4v4H7zM15 10h4v4h-4zM13 16h4v4h-4z",
  compare:"M3 4h7v16H3z M14 4h7v16h-7z M6 8h1m10 0h1M6 12h1m10 0h1",
  crosshair:"M12 2v5m0 10v5M2 12h5m10 0h5M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0",
  stats:"M3 3v18h18M7 16V9m5 7V4m5 12v-5",
  media:"M3 4h18v16H3zM10 8l6 4-6 4z",
  motion:"M2 6h7M4 12h3M2 18h7M12 6l9 6-9 6z",
  cube:"m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5m-9 5v10M7 5l9 5",
  projects:"M3 4h7v7H3zM14 4h7v7h-7zM3 15h7v6H3zM14 15h7v6h-7z",
  star:"m12 2 3.1 6.4 7.1 1-5.1 5 1.2 7.1-6.3-3.4-6.3 3.4 1.2-7.1-5.1-5 7.1-1z",
  trash:"M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7",
  archive:"M3 12h5l2 3h4l2-3h5M6 5 3 12v7h18v-7l-3-7M12 2v8m-3-3 3 3 3-3",
  select:"M3 5l2 2 4-4M3 12l2 2 4-4M3 19l2 2 4-4M12 5h9m-9 7h9m-9 7h9",
  restore:"M3 11a9 9 0 1 1 2 7M3 4v7h7M12 7v5l3 2",
  plus:"M12 5v14M5 12h14",
  filter:"M3 5h18l-7 8v5l-4 2v-7Z",
  previous:"m15 6-6 6 6 6", next:"m9 6 6 6-6 6",
  storage:"M10 3a9 9 0 1 0 11 11H10z M13 2v9h9a9 9 0 0 0-9-9Z",
  grip:"M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01",
  more:"M5 12h.01M12 12h.01M19 12h.01",
  note:"M5 3h14a2 2 0 0 1 2 2v10l-6 6H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM15 21v-6h6M7 8h10M7 12h6",
  palette:"M12 3a9 9 0 0 0 0 18h1a2 2 0 0 0 1.5-3.3 2.2 2.2 0 0 1 1.7-3.7H18a3.5 3.5 0 0 0 3.5-3.5C21.5 6.5 17 3 12 3ZM7.5 11a.7.7 0 1 1-1.4 0 .7.7 0 1 1 1.4 0ZM11 7a.7.7 0 1 1-1.4 0 .7.7 0 1 1 1.4 0ZM16 7.5a.7.7 0 1 1-1.4 0 .7.7 0 1 1 1.4 0Z",
  check:"m5 12 4 4 10-10",
  finished:statusRing + "M8 12l3 3 5-6",
  running:statusRing + "M10 8l6 4-6 4z",
  failed:statusRing + "M9 9l6 6m0-6-6 6",
  stopped:statusRing + "M9 9h6v6H9z",
  globe:"M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0 M2.5 12h19 M12 2.5C6.5 7 6.5 17 12 21.5 17.5 17 17.5 7 12 2.5",
  moon:"M20.8 14.5A9.3 9.3 0 0 1 9.5 3.2a9.3 9.3 0 1 0 11.3 11.3Z",
  sun:"M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5",
  zoom:"M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0 M15.5 15.5 21 21 M7.5 10.5h6 M10.5 7.5v6",
  edit:"M15 5l4 4M4 16 17 3a2 2 0 0 1 3 0l1 1a2 2 0 0 1 0 3L8 20l-5 1z",
  arrow:"M5 12h14m-6-6 6 6-6 6", back:"M19 12H5m6-6-6 6 6 6",
  eye:"M2 12q10-15 20 0-10 15-20 0 M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  hidden:"M2 12q10-15 20 0-10 15-20 0 M3 3l18 18",
  info:"M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M12 11v6 M12 7h.01",
  gpu:"M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3",
  terminal:"M3 4h18v16H3z M7 9l3 3-3 3m6 0h4",
  collapse:"M4 4h16v16H4zM10 4v16m6-11-3 3 3 3",
  file:"M5 3h9l5 5v13H5zM14 3v6h5M8 13h8M8 17h5",
  upload:"M12 16V3m-5 5 5-5 5 5M4 15v6h16v-6",
  copy:"M9 8h12v13H9z M15 5V3H3v13h3",
  fold:"M6 4l6 6 6-6M6 20l6-6 6 6", down:"m6 9 6 6 6-6",
  folder:"M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
  search:"M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0 M15.5 15.5 21 21",
  menu:"M3 6h18M3 12h18M3 18h18", close:"M6 6l12 12M6 18 18 6",
  refresh:"M20 11a8 8 0 1 0-1.7 6M20 4v7h-7",
  help:"M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M9 9a3 3 0 1 1 5 2.3c-1.6 1-2 1.1-2 2.5M12 17h.01",
  database:"M20 5.5a8 3 0 1 1-16 0 8 3 0 1 1 16 0 M4 5.5v13c0 4 16 4 16 0v-13M4 12c0 4 16 4 16 0",
  chart:"M3 3v18h18M7 15l4-5 4 2 6-7",
  table:"M3 4h18v16H3zM3 10h18M10 10v10",
  expand:"M4 10V4h6M14 4h6v6M20 14v6h-6M10 20H4v-6",
  pin:"M13 3l8 8-4 1-4 5-1 4-9-9 4-1 5-4zM4 20l4-4",
  download:"M12 3v13m-5-5 5 5 5-5M4 16v5h16v-5",
  reset:"M3 4v6h6M3 10a9 9 0 1 1 1 7"
};
function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const path = document.createElementNS(svg.namespaceURI, "path");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  path.setAttribute("d", paths[name]);
  svg.append(path);
  return svg;
}
function el(tag, cls = "", text) {
  const node = document.createElement(tag);
  node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}
function button(label, cls, action, symbol) {
  const b = el("button", cls, cls.split(" ").includes("icon") ? "" : label);
  b.type = "button";
  b.title = label;
  b.setAttribute("aria-label", label);
  if (symbol) b.prepend(icon(symbol));
  b.onclick = action;
  return b;
}
// Keep short lists synchronous. For a large result set show the first screen
// immediately, then let input and paint run between batches. Replacing the
// container or its first row (filter, language or navigation) cancels the tail.
function appendRows(container, items, row, batch = 64) {
  let i = 0, first = null;
  function append() {
    if (first && (!container.isConnected || container.firstChild !== first)) return;
    const end = Math.min(i + batch, items.length);
    const fragment = document.createDocumentFragment();
    for (; i < end; i++) fragment.append(row(items[i]));
    container.append(fragment);
    first = container.firstChild;
    if (i < items.length) requestAnimationFrame(append);
  }
  append();
}

const state = {
  projects:[], scope:"all",
  batch:null, trashCount:0, hover:"",
  calculations:new Map(), derived:new Map(), runFilter:{join:"all",rules:[]}, runPage:0, pageSize:15,
  panels:new Map(), hiddenPanels:new Set(), hiddenGpu:new Set(), summary:null,
  project:"", runs:[], hiddenRuns:new Set(), data:new Map(), pins:new Set(), zoom:new Map(),
  tab:"workspace", focus:"", auto:true, generation:0, colors:new Map(), folded:new Set(),
  panelOrder:[], panelGroups:new Map(), groupOrder:[], panelWidths:new Map()
};
const visibleRun = r => runShown(r) && matchesRules(r,state.runFilter);
const selected = () => state.tab === "compare" ? comparisonRuns() : state.tab === "statistics"
  ? statisticsRuns(state.runs,getPref("analyses",[]).flatMap(item=>item.runIds))
  : state.runs.filter(r => state.focus ? state.focus === r.id : visibleRun(r));
const current = () => selected()[0] || state.runs[0];
const url = id => "/api/projects/" + state.project + "/runs" + (id ? "/" + id : "");
const disposers = [];
const mountedPanels = new WeakMap();
let mountedLayout;

function mountPanel(grid, key, retained) {
  const panel = retained?.get(key) || card(key);
  grid.append(panel.root);
  mountedPanels.set(panel.root,panel);
  if (state.tab === "workspace") hoverVisibility.observe(panel.root);
  disposers.push(panel.dispose);
}

// Only the grid card and its expanded view share a zoom. Other charts keep their canvases.
const zoomEvents = new EventTarget();
const hoverEvents = new EventTarget();
// Long workspaces can have hundreds of charts. Only nearby cards need to
// follow the mouse. Reconcile the current row as a card scrolls into view.
const hoverVisibility = new IntersectionObserver(entries => {
  for (const {target,isIntersecting} of entries) {
    const panel = mountedPanels.get(target);
    if (!panel) continue;
    if (isIntersecting) {
      hoverEvents.addEventListener("highlight",panel.highlight);
      panel.highlight();
    } else hoverEvents.removeEventListener("highlight",panel.highlight);
  }
}, {rootMargin:"48px"});
let hoverFrame;
// Resolve the row after a refresh or page turn, even under a stationary cursor.
function scheduleHighlight() {
  if (hoverFrame) return;
  hoverFrame = requestAnimationFrame(() => {
    hoverFrame = 0;
    const row = state.tab === "workspace" && document.querySelector("#runs .run.selected:hover");
    const id = row?.dataset?.id || "";
    if (state.hover === id) return;
    state.hover = id;
    hoverEvents.dispatchEvent(new Event("highlight"));
  });
}
const storageKey = key => "runatlas:" + accountPrefix() + state.project + ":" + key;
const getPref = (key, fallback) => JSON.parse(localStorage.getItem(storageKey(key)) || "null") ?? fallback;
const setPref = (key, val) => localStorage.setItem(storageKey(key), JSON.stringify(val));

function readRoute() {
  const [,project,section,id,tab] = location.hash.split("/");
  if (!project || (project === "projects" && !section)) return {project:"", tab:"projects", id:""};
  if (section === "overview") return {project, tab:"project", id:""};
  if (section === "runs" && id && ["charts","gpu","overview","logs","files","media"].includes(tab)) {
    return {project, tab, id};
  }
  return {project, tab:["statistics","table","compare"].includes(section) ? section : "workspace", id:""};
}
let route = readRoute();
// Keep the entry point in browser history so reloads and run tab switches
// preserve the destination without adding private UI state to shared URLs.
function runEntry() {
  if (state.focus) {
    const entry = history.state?.runEntry;
    return entry ? {...entry, depth:entry.depth+1} : null;
  }
  const view = {tab:state.tab, y:window.scrollY, x:$("content").scrollLeft,
    list:document.querySelector(".run-list").scrollTop, page:state.runPage,
    query:$("find-run").value, metric:$("find-metric").value, zoom:[...state.zoom]};
  history.replaceState({view}, "");
  return {tab:state.tab, depth:1};
}
function restoreScroll(view) {
  if (!view) return;
  $("content").scrollLeft = view.x;
  document.querySelector(".run-list").scrollTop = view.list;
  window.scrollTo(0,view.y);
}
function applyRoute(target, view) {
  state.tab = target.tab;
  state.focus = target.id;
  state.zoom = new Map(view?.zoom);
  if (view) {
    state.runPage = view.page;
    $("find-run").value = view.query;
    $("find-metric").value = view.metric;
  }
}
function restoreCachedWorkspace(view) {
  if (!state.focus || route?.tab !== "workspace" || route.project !== state.project) return false;
  // A reload inside a run may leave only that run in memory. In that case
  // wait for the full grid before restoring its scroll position.
  if (state.runs.some(r => visibleRun(r) && !state.data.has(r.id))) return false;
  applyRoute(route, view);
  route = null;
  showRuns({refreshData:true});
  render();
  restoreScroll(view);
  return true;
}
function writeRoute(entry) {
  const suffix = state.focus ? "runs/" + state.focus + "/" + state.tab :
    state.tab === "project" ? "overview" : state.tab;
  const hash = "#/" + state.project + "/" + suffix;
  if (hash !== location.hash) history.pushState(entry ? {runEntry:entry} : null, "", hash);
}
function openRecentRun(event) {
  if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  event.preventDefault();
  history.pushState({runEntry:runEntry()}, "", event.currentTarget.href);
  window.scrollTo(0,0);
  restoreRoute();
}
function restoreRoute() {
  $("hidden-panels").close();
  $("project-editor").close();
  document.body.classList.remove("open");
  $("trash-dialog").close();
  state.batch = null;
  $("filter-editor").close();
  $("calc-editor").close();
  $("storage-dialog").close();
  $("run-editor").close();
  $("export-dialog").close();
  $("run-menu").hidePopover();
  $("panel-editor").close();
  route = readRoute();
  if (state.focus && route?.project === state.project && route.tab === "workspace" &&
      state.runs.some(r => visibleRun(r) && !state.data.has(r.id))) {
    const view = history.state?.view?.tab === "workspace" ? history.state.view : null;
    applyRoute(route,view);
    route = null;
    showRuns({refreshData:true});
    return paintWorkspace(true,view);
  }
  refresh(true);
}
window.onpopstate = restoreRoute;

function message(text) {
  $("alert").textContent = text;
  $("alert").hidden = !text;
}
async function apiResponse(path, data, method = "PATCH", signal) {
  if (globalThis.runatlasDemo) return runatlasDemo.request(path, data, data ? method : "GET", signal);
  const headers = accountHeaders();
  const options = {headers, signal};
  if (data) {
    headers["Content-Type"] = "application/json";
    options.method = method;
    options.body = JSON.stringify(data);
  }
  const response = await fetch(path, options);
  if (response.status === 401) {
    authenticationExpired();
    throw new Error(tr("auth"));
  }
  if (!response.ok) {
    // The connection guard may return an empty body with Retry-After.
    const detail = await response.json().catch(() => null);
    const error = new Error(detail?.error || ("HTTP " + response.status + " " + response.statusText));
    if (response.status === 429 || response.status === 503) {
      error.retryAfter = Math.max(1, Number(response.headers.get("Retry-After")) || 1);
    }
    throw error;
  }
  return response;
}
async function api(path, data, binary = false) {
  const response = await apiResponse(path, data);
  return binary ? response.blob() : response.json();
}
function changeProject(project, runs) {
  $("hidden-panels").close();
  $("trash-dialog").close();
  state.batch = null;
  state.trashCount = 0;
  $("storage-dialog").close();
  state.project = project;
  cursorLink.enabled = project && getPref("cursorSync",false) === true;
  state.runs = [];
  state.hiddenRuns = project ? loadHiddenRuns(runs) : new Set();
  state.data.clear();
  state.multiPanels = new Map();
  state.groupedMetrics = new Map();
  state.summary = null;
  state.launchHistory = null;
  gpuHistory = null;
  state.colors.clear();
  state.pins = new Set(getPref("pins", []));
  state.hiddenPanels = new Set(getPref("hiddenPanels", []));
  state.hiddenGpu = new Set(getPref("hiddenGpu", []));
  state.panels = loadPanels(getPref("panels", []));
  state.zoom.clear();
  state.focus = "";
  state.tab = project ? "workspace" : "projects";
  state.folded = new Set(getPref("folded", []));
  state.colors = new Map(getPref("colors", []));
  $("columns").value = getPref("cols", "0");
  $("filter-editor").close();
  $("calc-editor").close();
  resetRunList();
  state.calculations = new Map(getPref("calculations",[]));
  state.derived.clear();
  state.panelOrder = getPref("panelOrder", []);
  state.groupOrder = getPref("groupOrder", []);
  state.panelWidths = new Map(getPref("panelWidths", []));
  state.panelGroups = new Map(getPref("panelGroups", []));
  $("panel-editor").close();
  $("find-run").value = $("find-metric").value = "";
  showRuns();
}
let syncing = false;
async function refresh(force = false, pinChange = null) {
  if (syncing && !force) return;
  syncing = true;
  const generation = ++state.generation;
  let activity, failed = false;
  try {
    let view = route && route.tab === history.state?.view?.tab ? history.state.view : null;
    const requested = route?.project ?? state.project;
    // The run view keeps the project's metric cache. Restore it before any
    // network round trip, then let the usual revision checks update it.
    if (restoreCachedWorkspace(view)) {
      // A slow response must not move the user back after they start scrolling.
      view = null;
      force = false;
    }
    const snapshot = await apiResponse("/api/projects" + (requested ? "" : "?recent=1"));
    let projects = await snapshot.json();
    if (generation !== state.generation) return;
    const id = projects.find(p => p.id === requested)?.id || "";
    if (requested && !id) projects = await api("/api/projects?recent=1");
    const runs = id ? await fetchRuns(id) : [];
    if (generation !== state.generation) return;
    activity = snapshot.headers.get("X-RunAtlas-Activity");
    const projectsChanged = JSON.stringify(state.projects) !== JSON.stringify(projects);
    state.projects = projects;
    const changed = state.project !== id;
    if (changed) {
      changeProject(id,runs);
      while (disposers.length) disposers.pop()();
      $("content").replaceChildren();
    }
    if (!id) {
      if (!requested) route = null;
      state.tab = "projects";
      if (force || changed || projectsChanged) render();
      else refreshProjectTimes();
      restoreScroll(view);
      message(requested ? tr("projectNotFound") : "");
      return;
    }
    if (force || changed || projectsChanged) {
      $("projects").replaceChildren(...projects.map(p => new Option(
        p.name === p.id || globalThis.runatlasDemo ? p.name : p.name + " · " + p.id, p.id)));
      $("projects").value = id;
    }
    const trashCount = projects.find(p => p.id === id)?.trash_count ?? 0;
    const dirty = trashCount !== state.trashCount || JSON.stringify(runs) !== JSON.stringify(state.runs);
    state.trashCount = trashCount;
    if (dirty) {
      const live = new Set(runs.map(r => r.id));
      for (const key of state.data.keys()) if (!live.has(key)) {
        state.data.delete(key);
        state.derived.delete(key);
      }
      if (state.batch) for (const key of state.batch) if (!live.has(key)) state.batch.delete(key);
      if (!live.size) state.batch = null;
    }
    state.runs = runs;
    if (route && id) {
      if (id === route.project) applyRoute(route, view);
      route = null;
    }
    for (const r of runs) if (!state.colors.has(r.id)) state.colors.set(r.id, palette[state.colors.size % palette.length]);
    if (state.focus && !runs.some(r => r.id === state.focus)) {
      state.focus = "";
      state.tab = "workspace";
    }
    const charts = ["workspace","charts","statistics","compare"].includes(state.tab);
    const excluded = charts && !["statistics","compare"].includes(state.tab) ? excludedMetrics() : new Set();
    const missing = charts ? selected().filter(r => needsMetrics(r,excluded)) : [];
    const fresh = await loadMetrics(missing,generation,excluded);
    if (generation !== state.generation) return;
    // Overview needs only the latest values, including metrics hidden in Charts.
    const overview = state.tab === "overview" && current();
    const summary = overview && (state.summary?.id !== overview.id || state.summary.revision !== overview.revision)
      ? {id:overview.id, revision:overview.revision, values:await api(url(overview.id) + "/summary.json")} : null;
    if (generation !== state.generation) return;
    const gpuUpdated = state.tab === "gpu" && state.focus && await fetchGpuSamples(generation);
    // A refresh may have started just before the user clicked the theme button.
    if (!force && document.documentElement.classList.contains("revealing")) {
      await new Promise(resolve => window.addEventListener("themeend",resolve,{once:true}));
    }
    if (generation !== state.generation || (!force && document.body.classList.contains("sorting"))) return;
    for (const run of fresh) state.data.set(run.id, run);
    if (summary) state.summary = summary;
    const redraw = changed || dirty || Date.now() >= state.nextIdleReminder || force || fresh.length || summary || gpuUpdated || (projectsChanged && state.tab === "project");
    const animatePin = pinChange?.project === id ? prepareRunPin(pinChange) : null;
    if (redraw) showRuns({refreshData:true});
    const resource = $("content").firstElementChild;
    if (resource?.reload && resource.classList.contains(state.tab) && resource.dataset.path === url(state.focus)) {
      if (redraw) syncHeader();
      // Console and file changes do not necessarily change the metrics revision.
      await resource.reload(force);
      if (generation !== state.generation) return;
    } else if (redraw) {
      render({refreshData:true});
      const editor = $("calc-editor");
      if (editor.open) editor.refreshSources?.();
    } else if (state.tab === "project") refreshProjectTimes();
    animatePin?.();
    restoreScroll(view);
    $("sync").dataset.time = new Date().toTimeString().slice(0,8);
    $("sync").textContent = tr("synced", {time:$("sync").dataset.time});
    message("");
  } catch (e) {
    failed = true;
    if (generation === state.generation && !$("login").open) {
      if ($("content").querySelector(".metric-loading[data-loading]")) empty(tr("syncFailed"),e.message);
      message(tr("syncFailed") + " · " + e.message);
    }
  } finally {
    if (generation === state.generation) {
      syncing = false;
      scheduleRefresh(activity, failed);
    }
  }
}
function matchesRun(r, query) {
  return [r.name, r.id, r.notes, ...r.tags].join(" ").toLowerCase().includes(query);
}
function updateIdleRuns() {
  const dismissed = new Map(getPref("idleDismissed", []));
  const {alerts,next} = idleReminders(state.runs,dismissed,Date.now());
  state.nextIdleReminder = next;
  state.idleAlerts = alerts;
  if (!alerts.size) state.idleOnly = false;
  const badge = $("idle-count");
  badge.hidden = !alerts.size;
  badge.querySelector("b").textContent = alerts.size;
  badge.title = state.idleOnly ? tr("idleClear") : tr("idleRuns",{n:alerts.size});
  badge.setAttribute("aria-label",badge.title);
  badge.setAttribute("aria-pressed",!!state.idleOnly);
  badge.onclick = () => {
    state.idleOnly = !state.idleOnly;
    changeRunPage(0);
  };
}

function idleNotice(run, alert) {
  const bar = el("div","idle-notice");
  bar.title = tr("idleHint");
  const label = el("span","",tr("idleLabel",{n:alert.minutes}));
  const dismiss = el("button","",tr("idleDismiss"));
  const delay = alert.threshold_seconds ?? 1200;
  dismiss.title = tr("idleSnooze",{n:Math.ceil(delay/60)});
  dismiss.onclick = e => {
    e.stopPropagation();
    const dismissed = new Map(getPref("idleDismissed", []));
    dismissed.set(run.id,{since:alert.since,until:Date.now()+delay*1000});
    setPref("idleDismissed",[...dismissed]);
    showRuns();
    if (state.tab === "table") render();
  };
  bar.append(icon("inactive"),label,dismiss);
  return bar;
}

function matchingRuns() {
  const q = $("find-run").value.trim().toLowerCase();
  const list = state.runs.filter(r => state.idleOnly ? state.idleAlerts.has(r.id)
    : matchesRules(r,state.runFilter) && matchesRun(r,q));
  if ($("sort").value === "step") list.sort((a,b) => b.last_step - a.last_step);
  if ($("sort").value === "name") list.sort((a,b) => a.name.localeCompare(b.name));
  return list.sort((a,b) => (b.pinned_at ?? 0) - (a.pinned_at ?? 0));
}
function changeSelection() {
  setPref("hiddenRuns", [...state.hiddenRuns]);
  state.zoom.clear();
  showRuns();
  if (state.tab === "workspace") return paintWorkspace(false);
  refresh(true);
}

// Visibility is local UI state. Only fetch absent curves here. Live revisions
// are reconciled by the normal refresh, independently of the user's click.
async function paintWorkspace(returning, view = null) {
  const excluded = excludedMetrics();
  const missing = selected().filter(run => {
    const data = state.data.get(run.id);
    return !data || data.omitted?.some(key => !excluded.has(key));
  });
  const generation = ++state.generation;
  syncing = true;
  let failed = false;
  try {
    if (missing.length) {
      // Never pass a single-run plot off as a loaded workspace.
      if (returning) {
        while (disposers.length) disposers.pop()();
        syncHeader();
        metricProgress(true);
      } else {
        // Hide deselected lines immediately even during a cold fetch.
        render({refreshData:true});
      }
      const fresh = await loadMetrics(missing,generation,excluded);
      if (generation !== state.generation) return;
      for (const run of fresh) state.data.set(run.id,run);
    }
    render({refreshData:true});
    restoreScroll(view);
  } catch (error) {
    if (generation !== state.generation) return;
    failed = true;
    message(tr("syncFailed") + " · " + error.message);
  } finally {
    if (generation === state.generation) {
      syncing = false;
      if (returning || failed) refresh(failed);
      else scheduleRefresh();
    }
  }
}
function status(r) {
  const badge = el("span", "status " + r.status, tr(r.status));
  badge.prepend(icon(r.status));
  return badge;
}
let displayedRuns;
function showRuns({refreshData = false} = {}) {
  updateIdleRuns();
  const matches = matchingRuns();
  const page = runPage(matches,state.runPage,state.pageSize);
  state.runPage = page.page;
  const list = page.items;
  syncBatch(list,matches);
  for (const id of ["run-pager","table-pager"]) showPager($(id),page);
  const n = state.runFilter.rules.length;
  const filters = $("filter-runs");
  filters.classList.toggle("applied",n > 0);
  filters.querySelector("b").textContent = n;
  filters.querySelector("b").hidden = !n;
  const pins = runPinCount();
  state.pinLimitReached = pins >= maxRunPins;
  $("pin-count").hidden = !pins;
  $("pin-count").querySelector("span").textContent = pins + "/" + maxRunPins;
  $("count").textContent = state.runs.length;
  $("chosen").textContent = tr("shown", {n:state.runs.filter(visibleRun).length});
  $("all").disabled = !list.length;
  const all = list.length && list.every(runShown);
  $("all").replaceChildren(icon(all ? "eye" : "hidden"));
  $("all").onclick = () => {
    for (const run of list) setRunVisible(run.id,!all);
    changeSelection();
  };
  // A new step only changes the sidebar tooltip. Keep the focused/hovered
  // row in place unless the visible list or its controls actually changed.
  const rows = !state.batch && list.length ? JSON.stringify([state.project,state.pinLimitReached,
    list.map(r => [r.id,r.name,r.notes,r.status,state.idleAlerts.get(r.id),r.pinned_at,runShown(r),state.colors.get(r.id)])]) : null;
  if (refreshData && rows && rows === displayedRuns) {
    $("runs").querySelectorAll(".run-name").forEach((label,i) => { label.title = runLabelTitle(list[i]); });
    return;
  }
  const priorAlerts = new Set([...$("runs").querySelectorAll(".idle-notice")].map(bar=>bar.dataset.since));
  displayedRuns = rows;
  $("runs").replaceChildren(...list.map(r => {
    const checked = runShown(r);
    const row = el("div", "run" + (checked ? " selected" : ""));
    row.onpointerenter = e => {if (e.pointerType !== "touch") scheduleHighlight();};
    row.onpointerleave = scheduleHighlight;
    const show = button(checked ? tr("hideLine") : tr("showLine"), "icon", () => {
      setRunVisible(r.id,!checked);
      changeSelection();
    }, checked ? "eye" : "hidden");
    show.setAttribute("aria-pressed", checked);
    const color = el("button", "swatch");
    color.title = tr("runColor");
    color.setAttribute("aria-label", color.title + " · " + r.name);
    color.setAttribute("aria-haspopup", "dialog");
    setCurveColor(color, state.colors.get(r.id));
    color.onclick = () => editRunColor(color, r.id);
    row.append(state.batch ? batchCheckbox(r,list,matches) : show, color);
    appendRunLabel(row, row, r);
    if (state.batch) {
      const check = row.querySelector(".batch-check");
      row.querySelector(".run-name").onclick = () => check.click();
      row.onclick = e => {
        if (!e.target.closest("input,button")) check.click();
      };
    }
    const cell = el("div", "run-state");
    cell.append(status(r));
    row.append(cell);
    const alert = state.idleAlerts.get(r.id);
    if (alert) {
      const bar = idleNotice(r,alert);
      bar.dataset.since = r.id + ":" + alert.since;
      row.append(bar);
      if (!priorAlerts.has(bar.dataset.since) && !reducedMotion())
        bar.animate([{opacity:0,transform:"translateY(-4px)"},{opacity:1,transform:"none"}],
          {duration:motionDuration(180),easing:"ease-out"});
    }
    return row;
  }));
  if (!list.length && state.runs.length) $("runs").append(el("p","no-runs",tr("noMatchingRuns")));
  scheduleHighlight();
}
function category(key) {
  if (/(^|[\/_])(val|eval|test|validation)([\/_]|$)/i.test(key)) return 1;
  if (/(^|[\/_])(lr|seconds|time|throughput|epoch|gpu|memory|system)([\/_]|$)/i.test(key)) return 2;
  return 0;
}
function priority(key) {
  const top = ["actor/loss", "sft/loss", "critic_train/q_loss", "critic_train/value_loss",
               "train/actor_loss", "train/sft_loss", "train/q_loss", "train/value_loss"];
  if (state.pins.has(key)) return -1;
  if (top.includes(key)) return top.indexOf(key);
  return 10 + category(key);
}
function seriesFor(key, panel, previous, range) {
  const series = [];
  const combined = state.tab !== "gpu" && state.multiPanels?.get(key);
  const runs = combined ? combined.lines : panelRuns();
  const axis = state.tab === "gpu" ? "step" : panel?.axes?.axis ?? "step";
  const customX = axis === "epoch" || axis.startsWith("metric:");
  const samplesFor = run => {
    if (customX) {
      const id = combined ? run.runId : run.id;
      if (!combined && state.groupedMetrics?.get(id)?.has(key)) return;
      return projectX(panelPoints(id,combined ? run.metric : key),coordinatesFor(id,axis));
    }
    if (combined) return panelPoints(run.runId,run.metric);
    if (state.tab !== "gpu" && state.groupedMetrics?.get(run.id)?.has(key)) return;
    return panelPoints(run.id,key);
  };
  const relative = axis === "relative";
  for (const run of runs) {
    const points = samplesFor(run);
    if (!Array.isArray(points) || !points.length) continue;
    const old = previous?.[series.length];
    const sameLine = old?.id === run.id;
    const unchanged = sameLine && old.points === points && old.samples.length === points.length &&
      old.relative === relative;
    const opts = effectiveSmoothing(panel,run.id,points,relative,range,sameLine ? old.adaptive : null,unchanged,key);
    const reuse = unchanged && old.mode === opts.mode && old.strength === opts.strength &&
      old.adaptive?.jump === opts.adaptive?.jump;
    const samples = reuse ? old.samples : traceData(points,opts.mode,opts.strength,relative,opts.adaptive?.jump);
    series.push({id:run.id, name:run.name, runId:combined ? run.runId : run.id,
      style:combined ? run.style : undefined, stroke:strokeFor(panel,run.id),
      color:combined ? lineColor(run.runId) : panel?.colors.get(run.id) ?? lineColor(run.id),
      startedAt:run.metadata?.started_at, created:run.created,
      mode:opts.mode, original:opts.original, automatic:opts.automatic, adaptive:opts.adaptive, label:smoothingLabel(opts),
      continuousX:customX, points, relative, strength:opts.strength, samples, get data() { return samples.data; }});
  }
  applyRawOpacity(series,range ?? panel?.axes);
  return series;
}
function card(key, {onSeries, preview = null, chooseRun, selectedCurve, axisPreview = false} = {}) {
  const gpu = state.tab === "gpu";
  const initialZoom = axisPreview ? null : state.zoom.get(key);
  let activeZoom = initialZoom;
  let panel = preview || state.panels.get(key);
  let series = seriesFor(key, panel, null, initialZoom);
  onSeries?.(series);
  const axis = panel?.axes?.axis ?? "step";
  const defer = !preview && needsPreparation(series);
  const root = el("section", "card");
  root.dataset.metric = key;
  const head = el("div", "row card-head");
  const left = el("div","row card-actions"), right = el("div","row card-actions");
  const calc = state.calculations.get(key);
  head.append(left,el("h3", "", panelName(key)),right);
  if (!preview && !state.focus) right.append(button(tr("removePanel"),"icon hide-panel",()=>hidePanel(key,root),"trash"));
  if (calc && !preview) {
    root.classList.add("computed");
    const fx = button(tr("editFormula"),"icon formula-button",()=>editCalculation(key));
    fx.textContent = "ƒx";
    fx.title = tr("editFormula") + " · " + calc.expression;
    fx.setAttribute("aria-haspopup","dialog");
    right.append(fx);
  }
  const zoom = range => {
    if (axisPreview) return update({detail:range});
    if (range) state.zoom.set(key, range);
    else state.zoom.delete(key);
    zoomEvents.dispatchEvent(new CustomEvent(key, {detail:range}));
    if (affectsCalculations(key)) render({refreshData:true});
  };
  const reset = button(tr("resetZoom"), "icon reset-zoom", () => zoom(null), "reset");
  right.append(reset);
  if (!preview) {
    const expand = button(tr("expandEdit"), "icon edit-panel", () => editPanel(key), "expand");
    expand.classList.toggle("custom", Boolean(panel));
    expand.setAttribute("aria-haspopup","dialog");
    right.append(expand);
  }
  if (!gpu && !preview) {
    left.append(button(tr("dragPanel"),"icon panel-grip",null,"grip"));
    const pinned = state.pins.has(key);
    const pin = button(pinned ? tr("unpin") : tr("pin"), "icon", () => {
      if (pinned) state.pins.delete(key);
      else state.pins.add(key);
      setPref("pins", [...state.pins]);
      render({layoutOnly:true,replaceKey:key});
    }, "pin");
    pin.classList.toggle("pinned", pinned);
    left.append(pin);
  }
  const stats = el("div", "metric-values");
  const compactLegend = !gpu && series.length > 1;
  stats.classList.toggle("comparison-legend", compactLegend);
  const toggleLines = !preview && series.some(line => line.style != null);
  const hiddenLines = new Set();
  function plotLines() {
    // Retain axis bounds when toggling a curve, including the last one.
    return hiddenLines.size ? series.map(line => hiddenLines.has(line.id) ? {...line,hidden:true} : line) : series;
  }
  function legendAction(line) {
    return tr(toggleLines ? (hiddenLines.has(line.id) ? "showLine" : "hideLine") : "editLine");
  }
  function toggleLine(id) {
    if (hiddenLines.has(id)) hiddenLines.delete(id);
    else hiddenLines.add(id);
    chart.highlight("");
    updateLabel();
    const index = series.findIndex(line => line.id === id);
    if (!pending) updateStat(statItems[index],series[index]);
    else statItems[index].setAttribute("aria-pressed", String(!hiddenLines.has(id)));
    if (activeZoom?.runId) zoom({...activeZoom,runId:null});
    if (!pending) {
      chart.replaceSeries(plotLines(),panel?.axes,activeZoom);
      download.disabled = hiddenLines.size === series.length;
    }
  }
  function updateStat(value,line) {
    const last = line.points.at(-1);
    const end = line.mode === "raw" ? {step:last[0],value:last[1],avg:last[1]} : line.data.at(-1);
    value.setAttribute("aria-label", line.name + " · " + legendAction(line));
    if (toggleLines) value.setAttribute("aria-pressed", String(!hiddenLines.has(line.id)));
    value.title = line.name + " · " + tr(gpu ? "gpuElapsed" : "step") + " " + end.step + "\n" + tr("original") + " " + end.value + "\n" + line.label +
      " · " + end.avg + "\n" + legendAction(line);
    setCurveColor(value, line.color);
    value.lastChild.textContent = numberText(end.avg);
  }
  function legendItem(line, full = false) {
    const value = el("button", "stat");
    value.type = "button";
    value.onclick = () => preview ? chooseRun(line.id) : toggleLines ? toggleLine(line.id) : editPanel(key, line.id);
    value.setAttribute("aria-label", line.name + " · " + legendAction(line));
    const label = !full && compactLegend && line.style == null && line.name.length > 18 ? line.name.slice(0,7) + "…" + line.name.slice(-8) : line.name;
    value.append(el("i"), el("span", "legend-name", label), el("span", "legend-value"));
    if (line.style != null) styleLineSample(value.firstChild,line.style);
    if (!full && defer && !line.samples.ready) {
      setCurveColor(value,line.color);
      value.lastChild.textContent = "…";
    } else updateStat(value,line);
    return value;
  }
  const statItems = series.map(line => legendItem(line));
  const legendItems = [...statItems];
  const allRuns = preview && series.length > 1 ? el("button","stat legend-all") : null;
  if (allRuns) {
    allRuns.type = "button";
    allRuns.append(el("i"),el("span","legend-name",tr(gpu ? "allGpus" : "legendAllRuns")));
    allRuns.onclick = () => chooseRun("");
    legendItems.unshift(allRuns);
  }
  stats.append(...legendItems);
  const plot = el("div","plot");
  const base = el("canvas"), cursor = el("canvas","cursor"), tip = el("div","tip");
  const instructions = tr("zoomHelp");
  base.setAttribute("aria-label",panelName(key) + " · " + instructions);
  if (calc && !series.length) plot.append(el("p","calc-missing",tr("noOverlap")));
  plot.classList.add("zoomable");
  const badge = el("div","zoom-range");
  badge.append(icon("zoom"),el("span"));
  tip.hidden = true;
  plot.append(base, cursor, badge, tip);
  if (!series.length && (axis === "epoch" || axis.startsWith("metric:"))) {
    plot.append(el("p","calc-missing",tr("noAxisData")));
  }
  const signal = defer ? metricSignal() : null;
  if (signal) plot.append(signal);
  const xLabel = el("span","axis-label", gpu ? tr("gpuElapsed") : xTitle(panel?.axes?.axis ?? "step"));
  const footer = el("div","row card-footer");
  const smoothing = el("span","smoothing-label");
  function updateLabel() {
    const visible = series.filter(line => line.adaptive?.count !== 0 && !hiddenLines.has(line.id) &&
      (!activeZoom?.runId || line.id === activeZoom.runId));
    const labels = new Set(visible.map(line => line.label));
    const auto = visible.filter(line => line.automatic);
    smoothing.textContent = labels.size > 1 ? tr("mixed") : visible[0]?.label || "";
    if (labels.size > 1 && auto.length === visible.length) {
      const weights = auto.map(line => line.strength);
      const format = w => (w/100).toFixed(2);
      smoothing.textContent = tr("auto")+" · EMA "+format(Math.min(...weights))+"–"+format(Math.max(...weights));
    }
    smoothing.classList.toggle("custom",Boolean(panel?.base || panel?.runs.size));
    smoothing.title = auto.length ? [tr("autoHelp"),...auto.map(line=>{
      const {noise,count} = line.adaptive;
      const level = noise === null ? "—" : tr(noise < .25 ? "noiseLow" : noise < .7 ? "noiseMedium" : "noiseHigh");
      return line.name + " · " + tr("autoDetails",{count,level,weight:(line.strength/100).toFixed(2)});
    })].join("\n") : tr("custom");
  }
  updateLabel();
  const hint = el("span","zoom-hint",tr("zoom"));
  hint.prepend(icon("zoom"));
  hint.title = instructions;
  const scope = el("select","zoom-scope");
  scope.setAttribute("aria-label",tr("zoomScope"));
  // The scope picker is hidden until the first zoom. A large grid can
  // otherwise create thousands of unused options on every selection.
  function populateScope() {
    scope.add(new Option(tr("allLines"),""));
    const names = new Map();
    for (const {name} of series) names.set(name,(names.get(name) || 0) + 1);
    for (const {name,id} of series) {
      scope.add(new Option(names.get(name) > 1 ? name + " · " + id : name,id));
    }
  }
  scope.onchange = () => zoom({...activeZoom, runId:scope.value || null});
  if (!gpu && axis === "relative") xLabel.title = tr("relativeHelp");
  const resetHint = el("span","zoom-reset-hint",tr("zoomResetHint"));
  resetHint.prepend(icon("reset"));
  footer.append(smoothing,el("div","spacer"),hint,scope,el("div","spacer"),xLabel,resetHint);
  root.append(head, stats);
  if (allRuns) {
    const hint = el("div","legend-hint",tr("legendSync"));
    hint.id = "legend-sync";
    for (const item of legendItems) {
      item.setAttribute("aria-controls","panel-scope");
      item.setAttribute("aria-describedby",hint.id);
    }
    hint.setAttribute("role","tooltip");
    stats.append(hint);
  }
  root.append(plot, footer);
  if (!preview) setupResize(root, key);
  const chart = drawChart(plot, defer ? [] : series, initialZoom, zoom, panel?.axes, Boolean(preview), !preview, selectedCurve);
  const download = chartExportButton(chart, panelName(key), !series.length, xLabel.textContent);
  right.append(download);
  function openLegend(event) {
    const anchor = event.currentTarget;
    const menu = el("div","popup legend-menu");
    menu.popover = "auto";
    menu.setAttribute("role","menu");
    menu.setAttribute("aria-label",tr("allLines"));
    const heading = el("div","row menu-heading");
    heading.append(el("strong","",tr("allLines") + " (" + series.length + ")"), el("span","",tr("latest")));
    const items = series.map((line,i) => {
      const item = legendItem(line,true);
      item.setAttribute("role","menuitem");
      item.classList.toggle("muted",statItems[i].matches(".muted,.dimmed"));
      item.onpointerenter = item.onfocus = () => chart.highlight(line.id);
      item.onclick = () => {
        menu.hidePopover();
        anchor.focus({preventScroll:true});
        statItems[i].click();
      };
      return item;
    });
    menu.append(heading,...items);
    menu.onbeforetoggle = e => { if (e.newState === "closed") chart.highlight(state.hover); };
    showChartMenu(anchor,menu,items);
  }
  const legend = compactLegend && legendItems.length > 2 ? fitLegend(head,stats,legendItems,openLegend) : null;
  const legendByRun = new Map();
  series.forEach((line,i) => {
    if (!legendByRun.has(line.runId)) legendByRun.set(line.runId,[]);
    legendByRun.get(line.runId).push(statItems[i]);
  });
  let highlighted = [];
  function highlight() {
    chart.highlight(state.hover);
    stats.classList.toggle("comparing",Boolean(state.hover));
    for (const item of highlighted) item.classList.remove("highlighted");
    highlighted = legendByRun.get(state.hover) ?? [];
    for (const item of highlighted) item.classList.add("highlighted");
  }
  for (const [i,line] of series.entries()) {
    statItems[i].onpointerenter = () => chart.highlight(hiddenLines.has(line.id) ? "" : line.id);
    statItems[i].onpointerleave = () => chart.highlight(gpu ? "" : state.hover);
  }
  function controls(range) {
    activeZoom = range;
    root.classList.toggle("zoomed", Boolean(range));
    reset.hidden = !range;
    hint.hidden = Boolean(range);
    scope.hidden = !range || series.length < 2;
    if (!scope.hidden) {
      if (!scope.length) populateScope();
      scope.value = range.runId || "";
      scope.title = scope.selectedOptions[0]?.textContent || "";
    }
    if (scope.length) for (const [i,line] of series.entries()) {
      statItems[i].classList.toggle("muted", Boolean(range?.runId && line.id !== range.runId));
    }
  }
  function syncSelection() {
    if (!selectedCurve) return;
    const id = selectedCurve();
    allRuns?.setAttribute("aria-pressed",String(!id));
    statItems.forEach((item,i) => {
      item.classList.toggle("dimmed", Boolean(id && series[i].id !== id));
      if (allRuns) item.setAttribute("aria-pressed",String(series[i].id === id));
    });
  }
  syncSelection();
  controls(initialZoom);
  function update({detail}) {
    controls(detail);
    updateLabel();
    if (!series.some(line => line.automatic || line.original || onSeries)) return chart.setZoom(detail);
    const next = seriesFor(key,panel,pending || series,detail);
    if (pending) {
      cancelPending();
      return scheduleSeries(next);
    }
    if (needsPreparation(next)) return scheduleSeries(next);
    publishSeries(next,true,true);
  }
  zoomEvents.addEventListener(key, update);
  let cancelPending, pending;
  function scheduleSeries(next) {
    pending = next;
    root.setAttribute("aria-busy","true");
    download.disabled = true;
    cancelPending = queueTraces(next,() => {
      signal?.remove();
      publishSeries(next,true);
      // With fast polling, finish the current pass and keep just the latest
      // update. Restarting each time could leave a busy dashboard blank.
      if (pending !== next) return scheduleSeries(pending);
      pending = cancelPending = null;
      root.removeAttribute("aria-busy");
      download.disabled = hiddenLines.size === series.length;
    });
  }
  if (defer) scheduleSeries(series);
  function updateSeries(editingAxes = false) {
    const settings = preview || state.panels.get(key);
    if ((settings?.axes?.axis ?? "step") !== axis) return false;
    const changed = !preview && (settings !== panel || (activeZoom ?? null) !== (state.zoom.get(key) ?? null));
    const latest = pending || series;
    const next = seriesFor(key, settings, latest, editingAxes ? null : preview ? activeZoom : state.zoom.get(key));
    if (next.length !== series.length || next.some((line,i) =>
      line.id !== series[i].id || line.name !== series[i].name)) return false;
    if (!preview) {
      if (changed) {
        panel = settings;
        controls(state.zoom.get(key));
        root.querySelector(".edit-panel").classList.toggle("custom", Boolean(panel));
        // A pending poll must not repaint the previous smoothing after Apply.
        if (pending) {
          cancelPending();
          scheduleSeries(next);
          return true;
        }
      } else if (next.every((line,i) => line.samples === latest[i].samples && line.color === latest[i].color &&
          line.startedAt === latest[i].startedAt && line.created === latest[i].created)) return true;
      if (pending || needsPreparation(next)) {
        if (pending) pending = next;
        else scheduleSeries(next);
        return true;
      }
    }
    if (editingAxes && (!axisPreview || panel.axes !== previousAxes)) controls(null);
    axisPreview = editingAxes;
    previousAxes = panel?.axes;
    publishSeries(next,changed);
    return true;
  }
  function publishSeries(next,refreshLabels = false,animate = false) {
    next.forEach((line,i) => {
      if (refreshLabels || line.samples !== series[i].samples || line.color !== series[i].color || line.label !== series[i].label)
        updateStat(statItems[i],line);
    });
    series = next;
    syncSelection();
    onSeries?.(series);
    updateLabel();
    chart.replaceSeries(plotLines(), panel?.axes, activeZoom,animate);
  }
  let previousAxes = panel?.axes;
  return {root,updateSeries,highlight,dispose() {
    cancelPending?.();
    legend?.disconnect();
    hoverVisibility.unobserve(root);
    mountedPanels.delete(root);
    hoverEvents.removeEventListener("highlight",highlight);
    zoomEvents.removeEventListener(key, update);
    chart.dispose();
  }};
}
const drafts = new Map();
const noteWrites = new Map();
let readingNotes;

async function fetchRuns(project) {
  const path = "/api/projects/" + project + "/runs";
  // A list request can start before a save and return after it. Retain the
  // overlapping edits for this snapshot only, even if the PATCH has finished.
  const edits = readingNotes = new Map(noteWrites);
  try {
    const runs = await api(path);
    for (const run of runs) {
      const edit = edits.get(path + "/" + run.id);
      if (edit) run.notes = edit.notes;
    }
    return runs;
  } finally {
    if (readingNotes === edits) readingNotes = null;
  }
}

function displayRunNotes(run, notes) {
  run.notes = notes;
  if ($("find-run").value.trim()) {
    // Notes are searchable, so matching rows and pagination may change.
    showRuns();
    if (state.tab === "table") render();
    return;
  }
  displayedRuns = null;
  for (const row of document.querySelectorAll("#runs [data-id], .run-table [data-id]")) {
    if (row.dataset.id === run.id) updateRunNote(row.querySelector(".run-name"), run);
  }
}

async function saveRunNotes(run, notes) {
  const path = url(run.id);
  const currentRun = () => path === url(run.id) && state.runs.find(r => r.id === run.id);
  const edit = noteWrites.get(path) ?? {saved:currentRun()?.notes ?? run.notes};
  edit.notes = notes;
  noteWrites.set(path, edit);
  readingNotes?.set(path, edit);
  drafts.delete(path);
  const row = currentRun();
  if (row) displayRunNotes(row, notes);

  // Order repeated saves to the same run without blocking other runs.
  const send = () => api(path, {notes});
  const task = edit.tail = edit.tail ? edit.tail.then(send, send) : send();
  try {
    const result = await task;
    edit.saved = notes;
    const latest = currentRun();
    // A note increments the server revision. Reuse cached series only when
    // this PATCH accounts for the entire change (no intervening metrics).
    if (latest && result.revision === latest.revision + 1) {
      for (const cache of [state.data.get(run.id), state.summary]) {
        if (cache?.id === run.id && cache.revision === latest.revision) cache.revision = result.revision;
      }
      latest.revision = result.revision;
      latest.updated = result.updated;
    }
  } catch (err) {
    if (task !== edit.tail) return;
    edit.notes = edit.saved;
    const latest = currentRun();
    if (latest) displayRunNotes(latest, edit.saved);
    if (!drafts.has(path)) drafts.set(path, notes);
    showNotice("noteSaveFailed", run.name + " · " + err.message, true);
  } finally {
    if (task === edit.tail) noteWrites.delete(path);
  }
}

function detail(r, previousConfig) {
  const root = el("section", "detail");
  const row = el("div", "row summary"), name = el("div", "row");
  setCurveColor(name, state.colors.get(r.id));
  name.append(el("i","run-color"), el("h2","",r.name), status(r));
  name.append(runPinButton(r));
  row.append(name, button(tr("export"), "link", async () => {
    try {
      await saveMetrics(url(r.id) + "/metrics.csv", state.project + "-" + r.id + ".csv");
    } catch (e) { if (e.name !== "AbortError") message(e.message); }
  }, "download"));
  root.append(row, overviewFields(r));
  if (r.metadata.source_note) root.append(el("p","source-note",r.metadata.source_note));
  const notes = el("textarea");
  notes.placeholder = tr("notes");
  const path = url(r.id);
  notes.value = drafts.get(path) ?? r.notes;
  notes.oninput = () => drafts.set(path, notes.value);
  root.append(el("h3","note-heading",tr("noteTitle")),notes,
    button(tr("saveNotes"), "link", () => saveRunNotes(r, notes.value)));
  const config = previousConfig ?? el("section","detail run-config");
  if (!previousConfig) {
    const scroll = el("pre");
    scroll.append(el("span"));
    config.append(el("h2","",tr("configTitle")),scroll);
  }
  const text = config.querySelector("pre > span");
  const json = JSON.stringify(r.config,null,2);
  if (text.textContent !== json) text.textContent = json;
  return {root, config};
}
function empty(title, desc, guide = false) {
  const panel = el("div", "empty");
  const mark = new Image();
  mark.src = "./mark.svg";
  panel.append(mark, el("h2","",title), el("p","",desc));
  if (guide) panel.append(el("pre", "", projectSnippet(state.project)),
    button(tr("guide"),"primary",() => openGuide()));
  $("content").replaceChildren(panel);
  return panel;
}

function metricSignal() {
  const signal = el("div","metric-signal");
  signal.setAttribute("aria-hidden","true");
  for (let i = 0; i < 5; i++) signal.append(el("i"));
  return signal;
}

function metricProgress(loading, key = loading ? "loadingMetrics" : "waiting", hint = "checkLogs") {
  const title = tr(key);
  const panel = empty(title, loading ? "" : tr(hint));
  if (loading) panel.dataset.loading = key;
  panel.classList.add("metric-loading");
  panel.querySelector("img").replaceWith(metricSignal());
  const track = el("div","metric-track"), fill = el("span");
  track.setAttribute("role","progressbar");
  track.setAttribute("aria-label",title);
  track.append(fill);
  panel.querySelector("h2").after(track);
  if (loading) panel.querySelector("p").remove();
  panel.report = fraction => {
    const percent = Math.floor(100 * fraction);
    track.setAttribute("aria-valuenow",percent);
    fill.style.transform = "scaleX(" + fraction + ")";
    panel.querySelector("h2").textContent = title + " · " + percent + "%";
  };
  return panel.report;
}

// Opening a large project can require hundreds of reads. Leave room for
// live writers and stop scheduling batches when the user changes views.
async function readSeries(paths,generation,filter,read) {
  const results = [], started = performance.now();
  const batchSize = 8;
  for (let offset = 0; offset < paths.length; offset += batchSize) {
    // Allow a short initial burst, then pace requests below the default 60/s.
    const wait = started + (offset - 64) * 1000 / 48 - performance.now();
    if (wait > 0) await new Promise(resolve => setTimeout(resolve,wait));
    if (generation !== state.generation) return [];
    const batch = paths.slice(offset,offset + batchSize);
    const rows = await Promise.all(batch.map(async (path,index) => {
      for (let attempt = 0; generation === state.generation; attempt++) {
        try {
          const response = await apiResponse(path,filter,"POST");
          return read(response,offset + index);
        } catch (error) {
          if (!error.retryAfter || attempt >= 3) throw error;
          await new Promise(resolve => setTimeout(resolve,1000 * error.retryAfter));
        }
      }
    }));
    results.push(...rows);
  }
  return results;
}

async function loadMetrics(missing,generation,excluded) {
  if (!missing.length) return [];
  const filter = excluded.size ? {exclude:[...excluded]} : undefined;
  const paths = missing.map(r => url(r.id) + (filter ? "/series" : ""));
  // Keep charts on screen during live updates. Only show progress for uncached views.
  if (state.tab === "compare" || selected().some(r => state.data.has(r.id))) {
    return readSeries(paths,generation,filter,response => response.json());
  }
  return loadWithProgress(paths,generation,"loadingMetrics",filter);
}

async function loadWithProgress(paths,generation,key,filter) {
  const progress = paths.map(() => 0);
  let report,frame;
  function draw() {
    frame = 0;
    if (generation !== state.generation) return;
    if (!report) {
      syncHeader();
      const panel = $("content").firstElementChild;
      report = panel?.dataset.loading === key ? panel.report : metricProgress(true,key);
    }
    // Before the first bytes arrive the server may still be assembling the response.
    const fraction = progress.reduce((a,b) => a + b,0) / paths.length;
    if (fraction > 0) report(fraction);
  }
  const delay = setTimeout(draw,150);
  try {
    return await readSeries(paths,generation,filter,async (response,i) => {
      // Fetch exposes decompressed chunks, but Content-Length counts wire bytes.
      const length = Number(response.headers.has("Content-Encoding")
        ? response.headers.get("X-RunAtlas-Decoded-Length") : response.headers.get("Content-Length"));
      let received = 0;
      let data = response;
      if (length && response.body && window.TransformStream) {
        const stream = response.body.pipeThrough(new TransformStream({transform(chunk,controller) {
          received += chunk.byteLength;
          progress[i] = Math.min(.99, received / length);
          if (report && !frame) frame = requestAnimationFrame(draw);
          controller.enqueue(chunk);
        }}));
        data = new Response(stream);
      }
      const result = await data.json();
      progress[i] = 1;
      if (report && !frame) frame = requestAnimationFrame(draw);
      return result;
    });
  } finally {
    clearTimeout(delay);
    cancelAnimationFrame(frame);
    report = null;
  }
}
function navigate(tab, id = "") {
  const entry = id ? runEntry() : null;
  if (id) state.batch = null;
  state.tab = tab;
  state.focus = id;
  writeRoute(entry);
  state.zoom.clear();
  $("find-metric").value = "";
  document.body.classList.remove("open");
  scheduleHighlight();
  window.scrollTo(0,0);
  if (tab === "workspace" && state.project) return paintWorkspace(true);
  render();
  refresh(true);
}
function openRun(id, tab = "charts") {
  if (id) navigate(tab, id);
}
function syncRunPath(project) {
  const tab = $("view-title").textContent;
  const name = current().name;
  const full = [project.name,tr("runs"),name,tab].join(" / ");
  const wide = $("run-path"), compact = $("compact-path");
  for (const path of [wide,compact]) {
    path.title = full;
    path.querySelector("b").textContent = name;
  }
  wide.querySelector("a").href = "#/" + project.id + "/table";
  wide.querySelector("strong").textContent = tab;
  compact.querySelector("a").textContent = project.name;
  compact.querySelector("a").href = "#/" + project.id + "/overview";
  const key = {statistics:"backStatistics", table:"backRuns", project:"backProject", projects:"backProjects"}[history.state?.runEntry?.tab];
  $("back").querySelector("span").textContent = tr(key || "back");
  document.title = tab + " · " + name + " · " + project.name + " · RunAtlas";
}
function syncHeader() {
  const focused = Boolean(state.focus);
  const home = state.tab === "projects";
  const overview = state.tab === "project";
  $("project-hub").hidden = !home;
  document.querySelector(".layout").hidden = home;
  document.body.classList.toggle("project-home", home);
  document.body.classList.toggle("project-view", overview);
  document.body.classList.toggle("workspace-view", state.tab === "workspace");
  document.body.classList.toggle("compare-view",state.tab === "compare");
  $("cursor-sync").hidden = !["workspace","charts","gpu"].includes(state.tab);
  $("cursor-sync").setAttribute("aria-checked",String(cursorLink.enabled));
  document.body.classList.toggle("statistics-view",state.tab === "statistics");
  const project = state.projects.find(p => p.id === state.project);
  document.title = (project?.name || tr("projects")) + " · " + (globalThis.runatlasDemo?.title || "RunAtlas");
  if ($("guide").open && $("guide").dataset.project !== state.project) $("guide").close();
  document.body.classList.toggle("focused", focused);
  document.body.classList.toggle("table-view", state.tab === "table");
  $("run-path").hidden = $("compact-path").hidden = !focused;
  if (home) return;
  syncHiddenButton();
  $("run-view").hidden = !focused;
  $("table-pager").hidden = state.tab !== "table" || !state.runs.length;
  $("open-run").hidden = focused || !state.runs.length;
  $("open-export").hidden = !state.runs.length;
  $("open-storage").hidden = !state.runs.length;
  $("view-title").textContent = state.tab === "table" ? tr("runs") : state.tab === "statistics" ? tr("statistics") : tr("myWorkspace");
  if (overview) $("project-overview").setAttribute("aria-current","page");
  else $("project-overview").removeAttribute("aria-current");
  for (const item of railTabs) {
    const tab = focused ? item.dataset.runTab : item.dataset.projectTab;
    item.hidden = !tab;
    const active = tab === state.tab;
    item.classList.toggle("active",active);
    if (active) {
      item.setAttribute("aria-current","page");
      if (focused) $("view-title").textContent = item.textContent;
    } else item.removeAttribute("aria-current");
  }
  if (focused) {
    syncRunPath(project);
    $("active-run").replaceChildren(...state.runs.map(r => new Option(r.name, r.id)));
    $("active-run").value = state.focus;
    setCurveColor($("active-color"), state.colors.get(state.focus));
    $("active-status").replaceChildren(status(current()));
  }
  $("add-panel").disabled = ![...rawKeys(),...state.calculations.keys()].some(key => !state.hiddenPanels.has(key));
  $("tools").hidden = !state.runs.length || !["charts","workspace"].includes(state.tab);
}
function renderTable() {
  const table = el("table","run-table");
  const header = table.createTHead().insertRow();
  for (const key of ["name","state","author","startTime","runtime","tracked","step","gpuCount","gpuType","tags","logs","files","created"]) {
    header.append(el("th","",tr(key)));
  }
  for (const r of runPage(matchingRuns(),state.runPage,state.pageSize).items) {
    const row = table.insertRow();
    const cell = row.insertCell();
    const label = el("div", "row table-label");
    cell.append(label);
    appendRunLabel(row, label, r);
    row.insertCell().append(status(r));
    const {runtime,tracked} = timingLabels(r);
    row.insertCell().textContent = r.metadata.author ?? "—";
    row.insertCell().textContent = dateLabel(r.metadata.started_at) ?? "—";
    row.insertCell().append(runtime);
    row.insertCell().append(tracked);
    row.insertCell().textContent = r.last_step < 0 ? "—" : r.last_step;
    row.insertCell().textContent = r.metadata.gpu_count ?? "—";
    row.insertCell().textContent = r.metadata.gpu_type ?? "—";
    row.insertCell().textContent = r.tags.join(", ");
    row.insertCell().append(button(tr("logs"),"icon", () => openRun(r.id, "logs"), "terminal"));
    row.insertCell().append(button(tr("files"),"icon", () => openRun(r.id, "files"), "folder"));
    row.insertCell().textContent = dateLabel(r.created);
  }
  $("content").append(table);
}
// Keep the grid and its scroll anchors mounted while applying a panel edit.
function affectsCalculations(key) {
  if (state.tab === "gpu" || !state.calculations.size) return false;
  const sources = state.multiPanels?.get(key)?.metrics ?? [key];
  return [...state.calculations.values()].some(def =>
    Object.values(def.inputs).some(input => sources.includes(input)));
}

function refreshPanel(key) {
  if (affectsCalculations(key)) return render({refreshData:true});
  const root = [...$("content").querySelectorAll(".card")].find(node => node.dataset.metric === key);
  if (root && !mountedPanels.get(root)?.updateSeries()) render({layoutOnly:true,replaceKey:key});
}

function refreshGrid(content,layout) {
  if (!layout || layout !== mountedLayout) return false;
  const cards = [...content.querySelectorAll(".card")];
  if (!cards.length || !cards.every(root => mountedPanels.get(root)?.updateSeries())) return false;
  if (state.tab === "gpu") updateGpuSummary(content.querySelector(".gpu-summary"),current());
  syncHeader();
  return true;
}

// A search or a layout edit moves existing canvases without recomputing the
// curves. Dispose removed panels and grid-level listeners as usual.
function retainPanels(content,groups,replaceKey) {
  const keep = new Map();
  const retained = new Set();
  const visible = new Set();
  for (const [group,keys] of groups) {
    if (!state.folded.has(group)) for (const key of keys) visible.add(key);
  }
  for (const root of content.querySelectorAll(".card")) {
    const key = root.dataset.metric;
    const panel = mountedPanels.get(root);
    if (!panel || key === replaceKey || !visible.has(key)) continue;
    keep.set(key,panel);
    retained.add(panel.dispose);
  }
  for (const dispose of disposers.splice(0).reverse()) if (!retained.has(dispose)) dispose();
  return keep;
}

function render({refreshData = false,layoutOnly = false,replaceKey} = {}) {
  const content = $("content");
  // Keep a pending selection intact during a live update.
  const picker = content.querySelector(".stat-dialog[open]");
  if (refreshData && state.tab === "statistics" && picker) {
    picker.dataset.pending = "1";
    syncHeader();
    return;
  }
  const charts = ["workspace","charts"].includes(state.tab);
  const gpu = state.tab === "gpu";
  let keys, layout;
  if (charts || gpu) {
    if (charts) {
      pruneMetrics();
      const metrics = rawKeys({includeOmitted:true}).sort((a,b) => priority(a) - priority(b) || a.localeCompare(b));
      keys = [...state.calculations.keys(), ...metricPanelKeys(metrics)];
      if (!layoutOnly) rebuildCalculations();
    } else keys = gpuPanelKeys();
    // Data updates must not tear down the painted canvases. Rebuild only when
    // the view, available panels or lines have changed.
    layout = JSON.stringify([state.project,state.tab,state.focus,selected().map(r => r.id),
      $("find-metric").value,keys,[...hiddenInView()],[...state.folded]]);
    if (refreshData && refreshGrid(content,layout)) return;
  }
  mountedLayout = layout;
  const filt = $("find-metric").value.trim().toLowerCase();
  const groups = charts && panelSections(keys, filt, state.panelOrder, state.panelGroups, state.pins, panelName, state.groupOrder, state.hiddenPanels);
  const retained = layoutOnly && charts && selected().length ? retainPanels(content,groups,replaceKey) : null;
  if (!retained) while (disposers.length) disposers.pop()();
  // Keep the old chart grid in place until its replacement is ready. A layout
  // pass on an empty workspace would clamp the document scroll position to 0.
  if (!["workspace","charts","gpu","overview","compare"].includes(state.tab)) content.replaceChildren();
  syncHeader();
  if (state.tab === "projects") return renderProjectHub();
  if (state.tab === "project") return renderProjectOverview(content);
  if (state.tab === "compare") return showComparisonPage(content);
  if (state.tab === "statistics") return showStatistics(content);
  if (!state.runs.length) return empty(tr("firstRun"), tr("firstHelp"), true);
  if (state.tab === "table") return renderTable();
  if (!selected().length) return empty(tr("chooseRuns"), tr("chooseHelp"));
  if (state.tab === "media") return showMedia(content, url(state.focus));
  if (gpu) return renderGpu(content,keys);
  if (state.tab === "logs") return showLogs(content, url(state.focus));
  if (state.tab === "files") return showFiles(content, url(state.focus));
  if (state.tab === "overview") {
    const run = current();
    const history = runHistory(run, content.querySelector(".history"));
    const {root, config} = detail(run, history.nextElementSibling);
    // Keep nested disclosure and scroll positions intact across live updates.
    if (history.parentNode === content) {
      history.previousElementSibling.replaceWith(root);
    } else content.replaceChildren(root, history, config);
    const previousSummary = config.nextElementSibling;
    const values = state.summary?.id === state.focus && state.summary.values;
    if (values && Object.keys(values).length) {
      const section = el("section","detail");
      section.append(el("h2","",tr("summary")),el("pre","",JSON.stringify(values,null,2)));
      if (previousSummary) previousSummary.replaceWith(section);
      else content.append(section);
    } else previousSummary?.remove();
    return;
  }
  updateLayoutReset();
  if (!groups.size) {
    if (keys.length && keys.every(key => state.hiddenPanels.has(key))) return hiddenEmpty();
    if (keys.length) return empty(tr("noMetrics"),tr("tryAgain"));
    if (selected().some(r => r.status === "running")) return metricProgress(false);
    return empty(tr("noRecordedMetrics"),tr("checkLogs"));
  }
  bindPanelSorting(keys);
  const update = () => { setPref("folded", [...state.folded]); render({layoutOnly:true}); };
  $("collapse-all").onclick = () => {
    const active = [...content.querySelectorAll(".panel-group")].map(section => section.dataset.group);
    state.folded = active.some(k => !state.folded.has(k)) ? new Set(active) : new Set();
    update();
  };
  const panels = document.createDocumentFragment();
  for (const [group, names] of groups) {
    const folded = state.folded.has(group);
    const section = el("section","panel-group");
    section.dataset.group = group;
    section.dataset.first = names[0];
    const title = group === "Pinned" ? tr("pinned") : group === "Charts" ? tr("charts") : group === "Calculated" ? tr("calculated") : group;
    const toggle = button(title, "section-toggle", () => {
      if (folded) state.folded.delete(group);
      else state.folded.add(group);
      update();
    }, "down");
    toggle.setAttribute("aria-expanded", !folded);
    toggle.append(el("span","count",names.length));
    const heading = el("div","row section-head");
    if (group !== "Pinned") {
      heading.append(button(tr("dragGroup"), "icon group-grip", null, "grip"));
    }
    heading.append(toggle);
    section.append(heading);
    panels.append(section);
    if (folded) continue;
    const grid = el("div","grid");
    section.append(grid);
    for (const key of names) mountPanel(grid,key,retained);
    setGridColumns(grid);
  }
  content.replaceChildren(panels);
}
updateLanguage(locale);
// Keep the guide outside the refreshed chart grid so reading it survives live updates.
const wideStats = matchMedia("(min-width: 1001px)");
$("stat-guide").open = wideStats.matches;
wideStats.addEventListener("change",e=>{ $("stat-guide").open = e.matches; });
// Leave room for the toolbar when focusing a control or revealing a new panel.
new ResizeObserver(([entry]) => {
  $("content").style.setProperty("--toolbar-height", entry.contentRect.height + "px");
}).observe($("workspace-toolbar"));
bindThemeButton($("theme"));
bindMotionControls();
bindColorControls();
bindRefreshControls();
bindRunMenu();
bindTrash();
bindLanguageMenu(language => {
  updateLanguage(language);
  renderIdentity();
  renderInterval();
  localStorage.setItem("runatlas:language", locale);
  if ($("sync").dataset.time) $("sync").textContent = tr("synced", {time:$("sync").dataset.time});
  showRuns();
  // Keep the active log page, file transfers, and directory selection alive.
  const resource = $("content").firstElementChild;
  if (resource?.matches(".logs,.files")) {
    syncHeader();
    resource.dispatchEvent(new Event("languagechange"));
  } else render();
});
for (const node of document.querySelectorAll("[data-icon]")) node.prepend(icon(node.dataset.icon));
for (const dialog of document.querySelectorAll("dialog")) {
  dialog.querySelector(".icon")?.addEventListener("click", () => dialog.close());
}
$("get-started").onclick = $("help").onclick = () => openGuide();
$("open-hidden").onclick = openHiddenPanels;
$("hidden-search").oninput = listHiddenPanels;
$("restore-all").onclick = () => restorePanels([...hiddenInView()]);
bindProjectControls();
$("projects").onchange = e => { location.hash = "#/" + e.target.value + (state.tab === "project" ? "/overview" : "/workspace"); };
$("project-overview").onclick = () => navigate("project");
$("menu").onclick = $("reveal").onclick = () => {
  if (state.tab !== "workspace" && !(["statistics","compare","project","table"].includes(state.tab) && matchMedia("(max-width: 1000px)").matches)) return navigate("workspace");
  document.body.classList.toggle(matchMedia("(max-width: 1000px)").matches ? "open" : "compact");
};
$("hide").onclick = $("scrim").onclick = () => {
  document.body.classList.remove("open");
  if (!matchMedia("(max-width: 1000px)").matches) document.body.classList.add("compact");
};
$("back").onclick = () => {
  const entry = history.state?.runEntry;
  if (entry && entry.depth < history.length) history.go(-entry.depth);
  else if (entry?.tab === "projects") location.hash = "#/projects";
  else navigate(entry?.tab || "workspace");
};
const railTabs = $("rail").querySelectorAll("[data-run-tab],[data-project-tab]");
for (const item of railTabs) item.onclick = () => {
  if (item.dataset.runTab) openRun(state.focus,item.dataset.runTab);
  else navigate(item.dataset.projectTab);
};
$("about-title").append(document.querySelector(".brand .version-badge").cloneNode(true));
function animateAboutTraces(dialog) {
  if (reducedMotion()) return;
  const svg = dialog.querySelector(".about-traces");
  const [blue,glow,gold] = svg.querySelectorAll("path");
  const [halo,dot] = svg.querySelectorAll("circle");
  const start = performance.now();
  const speed = document.documentElement.dataset.motion === "enhanced" ? 40 : 28;
  const pitch = 48;
  // Repeat a long strip beyond the viewport. Only its translation changes per frame.
  function strip(values) {
    const length = values.length * pitch;
    const at = i => values[(i + values.length) % values.length];
    const slope = i => (at(i+1) - at(i-1)) / 6;
    let d = "M0," + at(0);
    const end = length + Math.ceil(440 / pitch) * pitch;
    for (let x=0; x<end; x+=pitch) {
      const i = x / pitch;
      d += "C" + [x+pitch/3,at(i)+slope(i),x+2*pitch/3,at(i+1)-slope(i+1),x+pitch,at(i+1)];
    }
    // Equally spaced control points make x linear along each cubic.
    function height(x) {
      const i = Math.floor(x/pitch), t = x/pitch-i, u = 1-t;
      return u**3*at(i) + 3*u*u*t*(at(i)+slope(i)) +
        3*u*t*t*(at(i+1)-slope(i+1)) + t**3*at(i+1);
    }
    return {d, length, height};
  }
  const back = strip([34,24,38,32,45,27,39,48,21,43,32,28,42,36,19,29,46,35,42,23,31,44]);
  const front = strip([47,39,43,32,36,29,19,26,16,11,23,19,32,27,18,24,14,21,36,29,41,35,23,31,42,38]);
  blue.setAttribute("d",back.d);
  gold.setAttribute("d",front.d);
  glow.setAttribute("d",front.d+"V58H0Z");
  const marker = dot.cx.baseVal.value;
  let frame;
  function draw(now) {
    if (!dialog.open) return;
    const t = (now-start)/1000;
    const offset = t*speed % front.length;
    blue.setAttribute("transform","translate("+ (-(t*speed % back.length)) +" 0)");
    const shift = "translate("+ (-offset) +" 0)";
    gold.setAttribute("transform",shift);
    glow.setAttribute("transform",shift);
    const y = front.height(marker+offset);
    for (const circle of [halo,dot]) circle.setAttribute("cy",y);
    halo.setAttribute("r",7+2*Math.sin(t*3));
    frame = requestAnimationFrame(draw);
  }
  dialog.addEventListener("close",()=>cancelAnimationFrame(frame),{once:true});
  draw(start);
}

for (const item of document.querySelectorAll(".open-about")) {
  item.onclick = () => {
    const dialog = $("about-dialog");
    dialog.showModal();
    animateAboutTraces(dialog);
  };
}
$("open-run").onclick = event => {
  const anchor = event.currentTarget;
  const existing = anchor.nextElementSibling;
  if (existing?.matches(".run-picker:popover-open")) return existing.hidePopover();
  if (!state.runs.length) return;
  const project = state.project;
  const menu = el("div","popup legend-menu run-picker");
  menu.popover = "auto";
  menu.setAttribute("role","menu");
  menu.setAttribute("aria-labelledby",anchor.id);
  const seen = new Set(), duplicates = new Set();
  for (const run of state.runs) {
    if (seen.has(run.name)) duplicates.add(run.name);
    seen.add(run.name);
  }
  const items = state.runs.map(run => {
    const name = duplicates.has(run.name) ? run.name + " · " + run.id : run.name;
    const item = button(name,"stat",() => {
      menu.hidePopover();
      if (state.project === project && state.runs.some(r => r.id === run.id)) openRun(run.id);
    });
    item.setAttribute("role","menuitem");
    item.replaceChildren(el("i"),el("span","legend-name",name));
    setCurveColor(item,state.colors.get(run.id));
    return item;
  });
  menu.append(...items);
  showChartMenu(anchor,menu,items);
};
$("open-export").onclick = () => openExport();
$("open-storage").onclick = () => openStorage(state.focus);
$("active-run").onchange = e => openRun(e.target.value, state.tab);
$("filter-runs").onclick = openFilters;
$("add-panel").onclick = () => editCalculation();
$("find-run").oninput = () => changeRunPage(0);
$("sort").onchange = () => {setPref("sort",$("sort").value); changeRunPage(0);};
$("columns").onchange = () => { setPref("cols", $("columns").value); render({layoutOnly:true}); };
$("cursor-sync").onclick = () => {
  cursorLink.enabled = !cursorLink.enabled;
  $("cursor-sync").setAttribute("aria-checked",String(cursorLink.enabled));
  setPref("cursorSync",cursorLink.enabled);
  cursorLink.clear();
};
$("find-metric").oninput = () => render({layoutOnly:true});
$("reset-order").onclick = () => {
  if (window.confirm(tr("layoutWarning") + "\n\n" + tr("confirmLayout"))) resetLayout();
};
if (globalThis.runatlasDemo) runatlasDemo.start();
else startAccounts();
