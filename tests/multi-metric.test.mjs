import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createContext,runInContext} from "node:vm";

const script = file => readFileSync(new URL("../src/runatlas/web/" + file + ".js",import.meta.url),"utf8");

function workspace(count, panels) {
  const runs = Array.from({length:count},(_,i)=>({id:"r"+i,name:"Run "+i,metadata:{panels}}));
  const state = {runs,tab:"workspace",hiddenPanels:new Set(),calculations:new Map(),data:new Map()};
  const ui = createContext({state,selected:()=>runs,panelRuns:()=>runs,lineColor:id=>"color-"+id,
    $:()=>({value:"step"}),tr:key=>key});
  for (const name of ["calculation","panel","chart"]) runInContext(script(name),ui);
  const app = script("app");
  runInContext(app.slice(app.indexOf("function seriesFor("),app.indexOf("function card(")),ui);
  return ui;
}

test("one Y axis preserves native sample positions and uses metric strokes and run colors",()=>{
  const ui = workspace(2,{Loss:["train/loss","val/loss"]});
  for (const run of ui.state.runs) {
    ui.state.data.set(run.id,{series:{"train/loss":[[1,2],[2,1]],"val/loss":[[2,3]],lr:[[1,.01]]}});
  }
  const [loss,lr] = ui.metricPanelKeys(ui.rawKeys());
  assert.equal(ui.panelName(loss),"Loss");
  assert.equal(lr,"lr");
  const lines = ui.seriesFor(loss);
  assert.deepEqual(Array.from(lines,line=>line.color),["color-r0","color-r0","color-r1","color-r1"]);
  assert.deepEqual(Array.from(lines,line=>line.style),[0,1,0,1]);
  assert.deepEqual(Array.from(lines,line=>line.points.length),[2,1,2,1]);
  assert.equal(new Set(lines.map(line=>line.id)).size,4);
  assert.equal(ui.seriesFor(lr).length,2);
  assert.equal(ui.seriesFor("train/loss").length,0);
  ui.state.hiddenPanels.add(loss);
  assert.equal(ui.excludedMetrics().size,0);
});

test("six distinct styles, stable late arrivals and no lost runs when the panel fills",()=>{
  const keys = Array.from("abcdef");
  const ui = workspace(2,{Hands:keys});
  for (const run of ui.state.runs) {
    ui.state.data.set(run.id,{series:Object.fromEntries(keys.slice(1).map(k=>[k,[[1,1]]]))});
  }
  const groups = ui.metricPanelKeys(ui.rawKeys());
  assert.equal(groups.length,2);
  assert.equal(ui.seriesFor(groups[0])[0].style,1);
  ui.state.data.get("r0").series.a=[[3,7]];
  assert.deepEqual(ui.metricPanelKeys(ui.rawKeys()),groups);
  assert.equal(ui.seriesFor(groups[0]).length,6);
  assert.equal(ui.seriesFor(groups[1]).length,5);
  assert.equal(runInContext("new Set(metricDashes.map(String)).size",ui),6);
});

test("unconfigured runs and formula sources remain available",()=>{
  const ui = workspace(2,{"损失/对比":["x","y"]});
  delete ui.state.runs[1].metadata.panels;
  for (const run of ui.state.runs) ui.state.data.set(run.id,{series:{x:[[1,2]],y:[[1,1]]}});
  const [key,...raw] = ui.metricPanelKeys(ui.rawKeys());
  assert.equal(ui.panelName(key),"损失/对比");
  assert.deepEqual(Array.from(raw),["x","y"]);
  assert.equal(ui.seriesFor("x")[0].id,"r1");
  assert.equal(ui.panelPoints("r0","x")[0][1],2);
});

test("expanded panel notes follow the grouped title and local edits stay scoped", () => {
  const fields = {"panel-note-toggle":{setAttribute(){}}}, saved = new Map();
  const run = {id:"r",metadata:{panel_notes:{Loss:"Shared loss",lr:"Learning rate"}}};
  const ui = createContext({
    state:{tab:"workspace",multiPanels:new Map([["group",{title:"Loss"}]])},
    selected:()=>[run], $:id=>fields[id]??={}, storageKey:key=>"project:"+key, tr:key=>key,
    localStorage:{getItem:k=>saved.get(k)??null,setItem:(k,v)=>saved.set(k,v),removeItem:k=>saved.delete(k)}
  });
  runInContext(script("panel"),ui);
  const open = key => ui.setupPanelNote(key,[{runId:"r"}]);
  open("group");
  const note = fields["panel-note"];
  assert.equal(note.value,"Shared loss");
  note.value = "Personal explanation";
  note.oninput();
  open("lr");
  assert.equal(note.value,"Learning rate");
  open("group");
  assert.equal(note.value,"Personal explanation");
  fields["panel-note-reset"].onclick();
  assert.equal(note.value,"Shared loss");
});
