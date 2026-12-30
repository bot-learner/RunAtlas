import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createContext, runInContext} from "node:vm";

const ui = createContext({});
for (const file of ["run-list.js","calculation.js","layout.js","hidden-panels.js","trash.js"]) {
  runInContext(readFileSync(new URL("../src/runatlas/web/"+file,import.meta.url),"utf8"),ui);
}
const {runPage, matchesRules, parseFormula, calculatePoints, initialInputs, dependents} = ui;
const plain = value => JSON.parse(JSON.stringify(value));

function noteEditor() {
  const run = {id:"r",name:"Run",notes:"old",revision:3};
  const cached = {id:"r",revision:3};
  const state = {project:"p",runs:[run],data:new Map([["r",cached]])};
  const requests = [], notices = [], previews = [];
  const view = createContext({
    state, displayedRuns:"old", $:()=>({value:""}),
    url:id=>"/api/projects/"+state.project+"/runs/"+id,
    api:(path,data)=>new Promise((resolve,reject)=>requests.push({path,data,resolve,reject})),
    document:{querySelectorAll:()=>[{dataset:{id:"r"},querySelector:()=>({})}]},
    updateRunNote:(_,r)=>previews.push(r.notes),
    showNotice:key=>notices.push(key)
  });
  const app = readFileSync(new URL("../src/runatlas/web/app.js",import.meta.url),"utf8");
  runInContext(app.slice(app.indexOf("const drafts ="),app.indexOf("function detail(")),view);
  return {view,run,cached,requests,notices,previews};
}

test("notes appear before the PATCH resolves and a late list cannot undo the save", async () => {
  const {view,run,cached,requests,previews} = noteEditor();
  const refresh = view.fetchRuns("p");
  const save = view.saveRunNotes(run,"new");
  assert.deepEqual(previews,["new"]);
  assert.equal(requests[1].data.notes,"new");
  requests[1].resolve({revision:4});
  await save;
  assert.equal(cached.revision,4);
  requests[0].resolve([{id:"r",notes:"old"}]);
  assert.equal((await refresh)[0].notes,"new");
  assert.equal(requests.length,2);
  const clear = view.saveRunNotes(run,"");
  assert.deepEqual(previews,["new",""]);
  requests[2].resolve({revision:6});
  await clear;
  assert.equal(cached.revision,4,"a concurrent metric update still needs a refresh");
});

test("rapid edits are serialized and a failed edit keeps a draft and rolls back to the last save", async () => {
  const {view,run,requests,notices,previews} = noteEditor();
  const first = view.saveRunNotes(run,"one");
  const second = view.saveRunNotes(run,"two");
  assert.deepEqual(previews,["one","two"]);
  assert.equal(requests.length,1);
  requests[0].resolve({revision:4});
  await first;
  assert.equal(run.notes,"two");
  requests[1].reject(new Error("offline"));
  await second;
  assert.deepEqual(previews,["one","two","one"]);
  assert.deepEqual(notices,["noteSaveFailed"]);
  assert.equal(runInContext('drafts.get(url("r"))',view),"two");
});

function selection(runs, prefs = {}) {
  const view = createContext({
    state:{},
    getPref:(key,fallback) => prefs[key] ?? fallback,
    setPref:(key,value) => { prefs[key] = value; }
  });
  runInContext(readFileSync(new URL("../src/runatlas/web/run-list.js",import.meta.url),"utf8"),view);
  view.state.hiddenRuns = view.loadHiddenRuns(runs);
  view.visible = () => runs.filter(view.runShown).map(run => run.id);
  return view;
}

test("all runs appear by default, including short jobs and imports that never appeared as running", () => {
  const runs = Array.from({length:7},(_,i)=>({id:String(i),status:"finished"}));
  const view = selection(runs);
  assert.equal(view.visible().length,7);
  view.setRunVisible("1",false);
  runs.push({id:"live",status:"running"},{id:"quick",status:"finished"},
    {id:"import",status:"finished",metadata:{source:"import"}},
    {id:"error",status:"failed"},{id:"cancel",status:"stopped"});
  runs[1].status = "running";
  assert.deepEqual(view.visible(),["0","2","3","4","5","6","live","quick","import","error","cancel"]);
  view.setRunVisible("1",true);
  assert.equal(view.visible().length,runs.length);
});

test("hidden IDs survive reloads while new IDs join, even when the previous page was entirely hidden", () => {
  const runs = [{id:"first"},{id:"second"}];
  const prefs = {chosen:["first"],hiddenRuns:["first","second"]};
  assert.deepEqual(selection(runs,prefs).visible(),[]);
  runs.unshift({id:"new",status:"finished"});
  assert.deepEqual(selection(runs,prefs).visible(),["new"]);
  assert.deepEqual(selection(runs,{}).visible(),["new","first","second"]);
});

test("migrate legacy eye choices once without treating later runs as hidden", () => {
  const prefs = {chosen:["saved"]};
  const runs = [{id:"saved",status:"finished"},{id:"hidden",status:"running"}];
  assert.deepEqual(selection(runs,prefs).visible(),["saved"]);
  runs.unshift({id:"fresh",status:"finished"});
  assert.deepEqual(selection(runs,prefs).visible(),["fresh","saved"]);
  const empty = {chosen:[]};
  selection([],empty);
  assert.deepEqual(selection([runs[0]],empty).visible(),["fresh"]);
});

test("large selections retry throttled reads, keep ordering and stop on a project switch", async () => {
  const source = readFileSync(new URL("../src/runatlas/web/app.js",import.meta.url),"utf8");
  const paths = Array.from({length:100},(_,i)=>String(i));
  let now = 0, active = 0, peak = 0;
  const calls = [];
  const view = createContext({
    state:{generation:1},performance:{now:()=>now},
    setTimeout(resolve,ms) { now += ms; resolve(); },
    accountHeaders:()=>({}),
    async fetch(path) {
      calls.push(path);
      peak = Math.max(peak,++active);
      await Promise.resolve();
      active--;
      if (calls.length === 8 && path === "2") return new Response(null,{status:429,headers:{"Retry-After":"1"}});
      return new Response(path);
    }
  });
  runInContext(source.slice(source.indexOf("async function apiResponse("),source.indexOf("async function api(")),view);
  runInContext(source.slice(source.indexOf("async function readSeries("),source.indexOf("async function loadMetrics(")),view);
  const rows = await view.readSeries(paths,1,undefined,response => response.text());
  assert.deepEqual([...rows],paths);
  assert.equal(calls.length,101);
  assert.equal(peak,8);
  assert.ok(now >= 1000);
  calls.length = 0;
  view.state.generation = 2;
  await view.readSeries(paths,2,undefined,() => { view.state.generation++; });
  assert.equal(calls.length,8);
});

test("the batch checkbox is page-scoped and does not discard earlier selections", () => {
  const rows = [{id:"a"},{id:"b"}], selection = new Set(["c"]), check = {};
  ui.toggleSelection(selection,[rows[0]],true);
  ui.syncCheck(check,selection,rows);
  assert.equal(check.indeterminate,true);
  ui.toggleSelection(selection,rows,true);
  ui.syncCheck(check,selection,rows);
  assert.equal(check.checked,true);
  assert.equal(check.indeterminate,false);
  ui.toggleSelection(selection,rows,false);
  assert.deepEqual([...selection],["c"]);
  ui.syncCheck(check,selection,[]);
  assert.ok(check.disabled && !check.checked);
});

test("page boundaries, shrinking results and empty searches", () => {
  const rows = Array.from({length:43}, (_,i)=>i+1);
  assert.deepEqual(plain(runPage(rows,-1,15)),
    {items:rows.slice(0,15),page:0,last:2,total:43,range:"1–15"});
  assert.equal(runPage(rows,1,15).range,"16–30");
  assert.equal(runPage(rows,2,15).range,"31–43");
  assert.equal(runPage(rows.slice(0,10),2,5).range,"6–10");
  assert.deepEqual(plain(runPage([],4,10)),{items:[],page:0,last:0,total:0,range:"0"});
});

test("combining status, tags, text, pins and numeric rules respects missing values", () => {
  const run = {status:"failed",name:"Night run",tags:["Experiment","Qwen4"],last_step:21,
    pinned_at:42,metadata:{author:"Test",gpu_count:0}};
  const all = (...rules) => matchesRules(run,{join:"all",rules});
  const failed = {field:"state",op:"eq",value:"failed"};
  const big = {field:"step",op:"gt",value:"21"};
  assert.ok(all());
  assert.ok(all(failed,{field:"pinned",op:"eq",value:"yes"},{field:"tags",op:"eq",value:"qwen4"},
    {field:"name",op:"contains",value:"NIGHT"},{field:"author",op:"ne",value:"admin"},
    {field:"step",op:"gte",value:"21"},{field:"gpuCount",op:"eq",value:"0"}));
  assert.ok(!all(failed,big));
  assert.ok(matchesRules(run,{join:"any",rules:[failed,big]}));
  assert.ok(!all({field:"tags",op:"excludes",value:"wen"}));
  assert.ok(!all({field:"gpuType",op:"contains",value:"GPU"}));
  run.last_step = -1;
  assert.ok(!all({field:"step",op:"lt",value:"2"}));
});

test("expression grammar supports arithmetic only, with unary signs, precedence and fractions", () => {
  const f = parseFormula("-(a + B) × .5 + 3E-2 ÷ A − B / 4");
  assert.deepEqual([...f.letters],["A","B"]);
  assert.equal(f.calculate({A:1,B:4}),-2.5 + .03 - 1);
  for (const expr of ["", "3 + 4","B +","A B","A + 1e999","A + alert(1)","A.foo","A % B",
      "A + (B", "A ** B", "Math.max(A,B)", "A".repeat(257)]) {
    assert.throws(()=>parseFormula(expr), /formulaError/);
  }
});

test("only shared steps of referenced inputs contribute, with no invented zero or infinity", () => {
  const data = {x:[[0,10],[1,0],[3,6],[7,3]], y:[[0,0],[1,2],[2,3],[3,4]]};
  const compute = formula => plain(calculatePoints(parseFormula(formula),{A:"x",B:"y"},id=>data[id]));
  assert.deepEqual(compute("A / B"),[[1,0],[3,1.5]]);
  assert.deepEqual(compute("B + A"),[[0,10],[1,2],[3,10]]);
  assert.deepEqual(compute("A / 2"),[[0,5],[1,0],[3,3],[7,1.5]]);
  assert.deepEqual(compute("B + C"),[]);
  assert.deepEqual(compute("A * 1e308"),[[1,0]]);
});

test("the default preview looks for shared steps within one run", () => {
  const data = {r:{x:[[1,0]],y:[[2,1]],z:[[1,1]]},s:{y:[[1,1]]}};
  const preview = keys => plain(initialInputs(keys,[{id:"r"},{id:"s"}],(id,k)=>data[id][k]));
  assert.deepEqual(preview(["missing","x","y","z"]),{A:"x",B:"z"});
  assert.deepEqual(preview(["x","y"]),{A:"x"});
});

test("chained calculations stay within a run, recompute on refresh and block transitive cycles", () => {
  const calculations = new Map([
    ["last",{expression:"A * 2",inputs:{A:"middle"}}],
    ["middle",{expression:"A + B",inputs:{A:"first",B:"x"}}],
    ["first",{expression:"A - B",inputs:{A:"x",B:"y"}}]
  ]);
  assert.deepEqual([...dependents(calculations,"first")],["first","middle","last"]);
  const data = new Map([["r",{series:{x:[[1,6]],y:[[1,4]]}}],["s",{series:{x:[[1,12]]}}]]);
  ui.state = {calculations,data,derived:new Map(),hiddenPanels:new Set()};
  ui.selected = () => [{id:"r"},{id:"s"}];
  ui.rebuildCalculations();
  assert.deepEqual(plain(ui.panelPoints("r","last")),[[1,16]]);
  const previous = ui.panelPoints("r","last");
  assert.deepEqual(plain(ui.panelPoints("s","last")),[]);
  data.get("s").series.y = [[1,10]];
  ui.rebuildCalculations();
  assert.equal(ui.panelPoints("r","last"),previous);
  assert.deepEqual(plain(ui.panelPoints("s","last")),[[1,28]]);
  calculations.get("first").expression = "A + B";
  ui.rebuildCalculations();
  assert.deepEqual(plain(ui.panelPoints("r","last")),[[1,32]]);
  calculations.get("first").inputs.B = "x";
  ui.rebuildCalculations();
  assert.deepEqual(plain(ui.panelPoints("r","last")),[[1,36]]);
  assert.deepEqual(data.get("r").series.x,[[1,6]]);
});

test("inspecting one run preserves other computed curves but respects new input on return", () => {
  const data = new Map(["a","b"].map(id=>[id,{series:{x:[[0,2]]}}]));
  const calculations = new Map([["double",{expression:"A * 2",inputs:{A:"x"}}]]);
  ui.state = {focus:"",calculations,data,derived:new Map(),hiddenPanels:new Set()};
  ui.selected = () => (ui.state.focus ? ["a"] : ["a","b"]).map(id=>({id}));
  ui.rebuildCalculations();
  const before = ui.panelPoints("b","double");
  ui.state.focus = "a";
  ui.rebuildCalculations();
  ui.state.focus = "";
  ui.rebuildCalculations();
  assert.equal(ui.panelPoints("b","double"),before);
  data.get("b").series.x = [[0,3]];
  ui.rebuildCalculations();
  assert.deepEqual(plain(ui.panelPoints("b","double")),[[0,6]]);
});

test("hidden panels drop cached points except for dependencies of visible calculations", () => {
  const calculations = new Map([
    ["middle",{expression:"A * 2",inputs:{A:"loss"}}],
    ["last",{expression:"A + B",inputs:{A:"middle",B:"lr"}}],
    ["unused",{expression:"A",inputs:{A:"accuracy"}}]
  ]);
  const run = {id:"r",revision:3};
  const data = new Map(["r","unselected"].map(id => [id,
    {revision:3, series:{loss:[[1,4]],lr:[[1,1]],accuracy:[[1,0.3]]}}]));
  const hiddenPanels = new Set(["loss","middle","unused","accuracy"]);
  ui.state = {calculations,data,derived:new Map(),hiddenPanels};
  ui.selected = () => [run];
  ui.pruneMetrics();
  ui.rebuildCalculations();
  assert.deepEqual([...ui.excludedMetrics()],["accuracy"]);
  assert.equal(ui.panelPoints("r","unused"),undefined);
  assert.equal(ui.panelPoints("unselected","accuracy"),undefined);
  assert.deepEqual([...ui.rawKeys()],["loss","lr"]);
  assert.deepEqual([...ui.rawKeys({includeOmitted:true})],["loss","lr","accuracy"]);
  assert.deepEqual(plain(ui.panelPoints("r","last")),[[1,9]]);
  hiddenPanels.add("last");
  ui.pruneMetrics();
  ui.rebuildCalculations();
  assert.equal(ui.panelPoints("r","middle"),undefined);
  assert.equal(ui.panelPoints("r","loss"),undefined);
  assert.equal(ui.needsMetrics(run,ui.excludedMetrics()),false);
  hiddenPanels.delete("last");
  assert.equal(ui.needsMetrics(run,ui.excludedMetrics()),true);
  assert.equal(ui.needsMetrics({id:"unselected",revision:3},ui.excludedMetrics()),true);
});

test("restore motion starts at the tray for one card and waits for offscreen cards", () => {
  ui.state = {tab:"workspace"};
  const animations = [], watching = new Set();
  const card = (metric,top) => ({dataset:{metric},isConnected:true,
    getBoundingClientRect:()=>({top,bottom:top+200,left:100,width:300,height:200}),
    animate:(frames,options)=>animations.push({metric,start:frames[0].transform,...options})});
  const cards = [card("a",100),card("b",310),card("c",900),card("behindToolbar",-100)];
  const origin = {top:60,left:490,width:120,height:30};
  let onScreen;
  ui.IntersectionObserver = class {
    constructor(callback,options) {
      assert.equal(options.rootMargin,"-155px 0px 0px 0px");
      onScreen = callback;
    }
    observe(node) {watching.add(node);}
    unobserve(node) {watching.delete(node);}
    disconnect() {watching.clear();}
  };
  ui.motionDuration = ms => ms;
  ui.reducedMotion = () => false;
  ui.innerHeight = 700;
  ui.disposers = [];
  ui.$ = id => id === "workspace-toolbar" ? {getBoundingClientRect:()=>({bottom:155})}
    : {querySelectorAll:()=>cards,animate(){}};
  ui.animateRestored(["a"],origin);
  assert.match(animations[0].start,/translate\(300px,-125px\)/);
  animations.length = 0;
  ui.animateRestored(["a","b","c"],origin);
  assert.deepEqual(animations.map(a=>a.delay),[0,42]);
  assert.ok(watching.has(cards[2]));
  onScreen([{target:cards[2],isIntersecting:true}]);
  assert.equal(animations.at(-1).metric,"c");
  assert.equal(watching.size,0);
  ui.animateRestored(["c"],origin);
  ui.reducedMotion = () => true;
  onScreen([{target:cards[2],isIntersecting:true}]);
  assert.equal(animations.length,3);
  ui.animateRestored(["behindToolbar"],origin);
  assert.ok(watching.has(cards[3]));
  ui.disposers.forEach(dispose=>dispose());
});

test("deleting a row that removes the scrollbar keeps the view across an unchanged refresh", () => {
  const events = new Map();
  let onResize, height = 365;
  ui.innerHeight = 765;
  ui.state = {tab:"workspace"};
  ui.document = {scrollingElement:{scrollHeight:765}};
  ui.window = {
    scrollY:0,
    scrollTo({top}) {this.scrollY=top;},
    addEventListener(name,fn) {events.set(name,fn);},
    removeEventListener(name) {events.delete(name);}
  };
  const style = {removeProperty(){delete this.minHeight;}};
  const main = {style,getBoundingClientRect:()=>({top:51-ui.window.scrollY})};
  const content = {parentElement:main,querySelector:()=>true,
    getBoundingClientRect:()=>({height,bottom:160+height-ui.window.scrollY})};
  ui.$ = id=>id==="content" ? content : {getBoundingClientRect:()=>({bottom:160})};
  ui.ResizeObserver = class {
    constructor(fn) {onResize=fn;}
    observe(target) {assert.equal(target,content);}
    disconnect() {onResize=null;}
  };
  ui.preservePanelScroll(0,115);
  onResize();
  assert.equal(ui.window.scrollY,115);
  assert.equal(style.minHeight,"829px");
  ui.window.scrollY=52;
  events.get("scroll")();
  assert.equal(style.minHeight,"766px");
  ui.window.scrollY=0;
  events.get("scroll")();
  assert.equal(style.minHeight,undefined);
  assert.equal(events.size,0);
  ui.preservePanelScroll(0,115);
  height+=318;
  onResize();
  assert.equal(style.minHeight,undefined);
  assert.equal(events.size,0);
});

test("smoothing refreshes only the edited chart unless a formula depends on it", () => {
  const source = readFileSync(new URL("../src/runatlas/web/app.js",import.meta.url),"utf8");
  const cards = ["loss","train/accuracy"].map(metric => ({dataset:{metric}}));
  const calls = [];
  const view = createContext({
    state:{calculations:new Map()},
    $:() => ({querySelectorAll:() => cards}),
    mountedPanels:new WeakMap(cards.map(card => [card,{
      updateSeries() { calls.push(card.dataset.metric); return true; }
    }])),
    render:() => assert.fail("the workspace must stay mounted")
  });
  runInContext(source.slice(source.indexOf("function affectsCalculations("),source.indexOf("function refreshGrid(")),view);
  view.refreshPanel("train/accuracy");
  assert.deepEqual(calls,["train/accuracy"]);
  view.state.calculations.set("sum",{inputs:{A:"loss"}});
  view.render = options => calls.push(plain(options));
  view.refreshPanel("loss");
  assert.deepEqual(calls.pop(),{refreshData:true});
  // A live refresh may have removed the metric while its editor was open.
  cards.pop();
  view.refreshPanel("train/accuracy");
  assert.deepEqual(calls,["train/accuracy"]);
});

test("live updates reuse chart instances until the layout or series identities change", () => {
  const source = readFileSync(new URL("../src/runatlas/web/app.js",import.meta.url),"utf8");
  const first = {}, second = {}, calls = [];
  const cards = [first,second];
  const content = {querySelectorAll:() => cards};
  const mountedPanels = new WeakMap([
    [first,{updateSeries:() => { calls.push("loss"); return true; }}],
    [second,{updateSeries:() => { calls.push("accuracy"); return true; }}]
  ]);
  const view = createContext({mountedLayout:"workspace",mountedPanels,state:{tab:"workspace"},
    syncHeader:() => calls.push("header")});
  runInContext(source.slice(source.indexOf("function refreshGrid("),source.indexOf("function render(")),view);
  assert.equal(view.refreshGrid(content,"workspace"),true);
  assert.deepEqual(calls,["loss","accuracy","header"]);
  calls.length = 0;
  assert.equal(view.refreshGrid(content,"different metrics"),false);
  assert.deepEqual(calls,[]);
  mountedPanels.get(second).updateSeries = () => false;
  assert.equal(view.refreshGrid(content,"workspace"),false);
  cards.length = 0;
  assert.equal(view.refreshGrid(content,"workspace"),false);
});

test("removing a chart disposes it once and keeps its siblings mounted", () => {
  let removed=0;
  const count={}, props=new Map();
  const section={dataset:{first:"a"},querySelector:()=>count};
  const grid={childElementCount:3,firstElementChild:{dataset:{metric:"b"}},closest:()=>section,
    style:{setProperty:(key,v)=>props.set(key,v)}};
  const card={parentElement:grid,isConnected:true,remove(){this.isConnected=false;grid.childElementCount--;}};
  const sibling=()=>assert.fail("unrelated chart disposed"),dispose=()=>removed++;
  ui.mountedPanels=new WeakMap([[card,{dispose}]]);
  ui.disposers=[sibling,dispose];
  ui.state={tab:"workspace",data:new Map(),hiddenPanels:new Set(["a"]),calculations:new Map(),derived:new Map()};
  const tray={querySelector:()=>({}),setAttribute(){}};
  ui.tr=key=>key;
  ui.$=id=>({content:{querySelector:()=>true},columns:{value:"0"},"open-hidden":tray})[id];
  ui.detachPanel(card);
  assert.equal(removed,1);
  assert.deepEqual(ui.disposers,[sibling]);
  assert.equal(section.dataset.first,"b");
  assert.equal(count.textContent,2);
  assert.equal(props.get("--cols"),2);
});

test("long lists paint in order and abandon stale pages after filtering or leaving", () => {
  const app = readFileSync(new URL("../src/runatlas/web/app.js",import.meta.url),"utf8");
  const frames = [];
  const context = createContext({
    requestAnimationFrame:fn => frames.push(fn),
    document:{createDocumentFragment:() => ({rows:[],append(row) { this.rows.push(row); }})}
  });
  runInContext(app.slice(app.indexOf("function appendRows("),app.indexOf("const state =")),context);
  const list = {rows:[],isConnected:true,get firstChild() { return this.rows[0]; },
    append(fragment) { this.rows.push(...fragment.rows); }};
  const rows = Array.from({length:2500},(_,id) => ({id}));
  const flush = () => { while (frames.length) frames.shift()(); };
  context.appendRows(list,rows,r => r);
  assert.equal(list.rows.length,64);
  flush();
  assert.deepEqual(list.rows,rows);
  list.rows = [];
  context.appendRows(list,rows,r => r);
  list.rows = [];
  context.appendRows(list,rows.slice(-80),r => r);
  flush();
  assert.deepEqual(list.rows,rows.slice(-80));
  list.rows = [];
  context.appendRows(list,rows,r => r);
  list.isConnected = false;
  flush();
  assert.equal(list.rows.length,64);
});

function workspaceSelection() {
  const runs = [{id:"a"},{id:"b"}];
  const state = {tab:"workspace",generation:0,hiddenRuns:new Set(),zoom:new Map(),
    data:new Map(runs.map(r=>[r.id,r]))};
  const paints = [], requests = [], refreshes = [];
  const selected = () => runs.filter(r=>!state.hiddenRuns.has(r.id));
  const view = createContext({state,selected,syncing:false,disposers:[],
    excludedMetrics:()=>new Set(),setPref(){},showRuns(){},syncHeader(){},
    metricProgress:()=>paints.push("loading"),
    render:()=>paints.push(selected().filter(r=>state.data.has(r.id)).map(r=>r.id).join()),
    loadMetrics:missing=>new Promise(resolve=>requests.push({missing,resolve})),
    restoreScroll(){},scheduleRefresh(){},refresh:()=>refreshes.push(true)});
  const app = readFileSync(new URL("../src/runatlas/web/app.js",import.meta.url),"utf8");
  runInContext(app.slice(app.indexOf("function changeSelection()"),app.indexOf("function status(")),view);
  return {view,state,paints,requests,refreshes};
}

test("eye toggles paint cached lines immediately without metadata requests", () => {
  const {view,state,paints,requests,refreshes} = workspaceSelection();
  state.hiddenRuns.add("a");
  view.changeSelection();
  state.hiddenRuns.clear();
  view.changeSelection();
  assert.deepEqual(paints,["b","a,b"]);
  assert.equal(requests.length + refreshes.length,0);
});

test("returning with a cold run loads just that run before showing the workspace",async()=>{
  const {view,state,paints,requests,refreshes} = workspaceSelection();
  state.data.delete("b");
  const pending = view.paintWorkspace(true);
  assert.deepEqual(paints,["loading"]);
  assert.deepEqual(requests[0].missing,[{id:"b"}]);
  requests[0].resolve(requests[0].missing);
  await pending;
  assert.deepEqual(paints,["loading","a,b"]);
  assert.equal(refreshes.length,1);
});

test("late responses cannot restore a line hidden by a second click",async()=>{
  const {view,state,paints,requests} = workspaceSelection();
  state.data.delete("b");
  const pending = view.changeSelection();
  state.hiddenRuns.add("b");
  await view.changeSelection();
  const count = paints.length;
  requests[0].resolve(requests[0].missing);
  await pending;
  assert.equal(paints.length,count);
  assert.equal(paints.at(-1),"a");
});

test("Got it snoozes only this gap and can be used repeatedly", () => {
  const run = {id:"r",status:"running",inactivity:{since:42,minutes:24}};
  const dismissed = new Map();
  const check = now => ui.idleReminders([run],dismissed,now);
  for (const until of [1200000,2400000]) {
    dismissed.set("r",{since:42,until});
    assert.equal(check(until-1).alerts.size,0);
    assert.equal(check(until-1).next,until);
    assert.equal(check(until).alerts.size,1);
  }
  run.inactivity.since = 43;
  assert.equal(check(2300000).alerts.size,1);
  run.status = "finished";
  assert.equal(check(2300000).alerts.size,0);
});
