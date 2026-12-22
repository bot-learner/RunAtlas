import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createContext, runInContext} from "node:vm";

// The dashboard uses browser scripts without a build step. Load their pure helpers as-is.
const ui = createContext({});
for (const file of ["chart.js","panel.js"]) {
  runInContext(readFileSync(new URL("../src/runatlas/web/" + file, import.meta.url), "utf8"), ui);
}

test("line overrides win over panel settings, with no workspace override", () => {
  const panel = {base:ui.defaultsFor("mean"), runs:new Map([["a",ui.defaultsFor("raw")]])};
  const effective = (key, sparse=false) => ui.effectiveSmoothing(panel, key, sparse);
  assert.equal(effective("a").mode,"raw");
  assert.equal(effective("a").original,false);
  assert.equal(effective("b").mode,"mean");
  assert.equal(ui.effectiveSmoothing(undefined,"a",false).mode,"raw");
  panel.runs.delete("a");
  assert.equal(effective("a").mode,"mean");
  panel.base = null;
  assert.equal(effective("a",true).mode,"raw");
  assert.equal(effective("b").mode,"raw");
  assert.equal(effective("a").strength,0);
  assert.equal(effective("a").original,false);
  panel.base = ui.defaultsFor("auto");
  assert.equal(effective("b").mode,"ema");
  assert.equal(effective("b",true).mode,"raw");
  assert.equal(effective("b").strength,90);
});

test("custom settings survive storage round trips and reset only the chosen panel", () => {
  const memory = new Map();
  ui.state = {panels:new Map()};
  ui.setPref = (key,val) => memory.set(key, JSON.stringify(val));
  const panel = ui.panelDraft({base:ui.defaultsFor("gaussian"), runs:[["a",ui.defaultsFor("ema")]], colors:[["a","#8072ed"]]});
  ui.storePanel("actor/loss",panel);
  ui.storePanel("actor/lr",ui.panelDraft({base:ui.defaultsFor("raw")}));
  ui.state.panels = ui.loadPanels(JSON.parse(memory.get("panels")));
  assert.equal(ui.state.panels.get("actor/loss").runs.get("a").mode,"ema");
  assert.equal(ui.state.panels.get("actor/loss").colors.get("a"),"#8072ed");
  ui.storePanel("actor/loss",ui.panelDraft());
  const saved = ui.loadPanels(JSON.parse(memory.get("panels")));
  assert.equal(saved.has("actor/loss"),false);
  assert.equal(saved.get("actor/lr").base.mode,"raw");
});

test("EMA and running average keep their original values and never mutate raw data", () => {
  const points = [[3,0],[4,2],[5,5]];
  const averages = (mode,amount) => Array.from(ui.smooth(points,mode,amount,false),p => p.avg);
  assert.deepEqual(averages("raw",0),[0,2,5]);
  assert.deepEqual(averages("ema",50),[0,1,3]);
  assert.deepEqual(averages("mean",2),[0,1,3.5]);
  assert.deepEqual(points,[[3,0],[4,2],[5,5]]);
});

test("time weighted EMA respects gaps, Gaussian is symmetric, relative axis preserves output", () => {
  const points = [[50,0],[51,10],[1050,0]];
  const timed = ui.smooth(points,"twema",81,true);
  assert.equal(timed[0].x,0);
  assert.equal(timed[1].step,51);
  assert.ok(Math.abs(timed[1].avg - 10/1.9) < 1e-10);
  assert.ok(timed[2].avg < 1e-10);
  const centered = ui.smooth([[1,0],[2,1],[3,0]],"gaussian",1,false);
  assert.equal(centered[0].avg,centered[2].avg);
  assert.ok(centered[1].avg > centered[0].avg);
  for (const mode of ["twema","gaussian"]) {
    assert.equal(ui.smooth([[4,7]],mode,1,true)[0].avg,7);
    assert.deepEqual(ui.smooth(points,mode,5,true).map(p => p.avg),
                     ui.smooth(points,mode,5,false).map(p => p.avg));
  }
});

test("legacy panel settings load without color overrides and editing a draft is isolated", () => {
  const panel = ui.loadPanels([["m",{base:null,runs:[["r",ui.defaultsFor("mean")]]}]]).get("m");
  const draft = ui.panelDraft(panel);
  draft.colors.set("r","#ff0000");
  draft.runs.clear();
  assert.equal(panel.colors.size,0);
  assert.equal(panel.runs.size,1);
  const html = readFileSync(new URL("../src/runatlas/web/index.html", import.meta.url), "utf8");
  assert.doesNotMatch(html,/id="(?:smooth|strength|amount|factor)"/);
  assert.match(html,/id="panel-mode"/);
});

test("axis-only settings are persisted by metric and a draft does not change the original", () => {
  const memory = new Map();
  ui.state = {panels:new Map()};
  ui.setPref = (k,v) => memory.set(k,JSON.stringify(v));
  ui.storePanel("actor/loss",ui.panelDraft({axes:{xMin:0,xMax:100,yMax:0.00003}}));
  const panels = ui.loadPanels(JSON.parse(memory.get("panels")));
  const panel = panels.get("actor/loss");
  const draft = ui.panelDraft(panel);
  draft.axes.xMin = -10;
  assert.deepEqual({...panel.axes},{xMin:0,xMax:100,yMax:0.00003});
  assert.equal(panels.size,1);
  assert.equal(ui.validRange(undefined,0),true);
  assert.equal(ui.validRange(-1,undefined),true);
  assert.equal(ui.validRange(-0.001,0),true);
  assert.equal(ui.validRange(5,5),false);
  assert.equal(ui.validRange(3,-1),false);
  assert.equal(ui.validRange(NaN,1),false);
  assert.equal(ui.validRange(0,Infinity),false);
});

test("moving a line's weight reuses unchanged traces and invalidates stale points", () => {
  const app = readFileSync(new URL("../src/runatlas/web/app.js",import.meta.url),"utf8");
  const points = {a:[[10,1],[11,2]], b:[[4,4],[6,6]]};
  let relative = false;
  Object.assign(ui, {
    state:{tab:"workspace"}, tr:k=>k, lineColor:()=>"black",
    panelRuns:()=>[{id:"a"},{id:"b"}],panelPoints:id=>points[id],
    $:()=>({value:relative?"relative":"step"})
  });
  runInContext(app.slice(app.indexOf("function seriesFor("),app.indexOf("function card(")),ui);
  const draft = ui.panelDraft({base:ui.defaultsFor("ema")});
  const first = ui.seriesFor("loss",draft);
  draft.runs.set("a",{...draft.base,strength:50});
  const next = ui.seriesFor("loss",draft,first);
  assert.equal(next[0].data[1].avg,1.5);
  assert.equal(next[1].data,first[1].data);
  points.b = [[4,4],[6,6],[7,10]];
  const fresh = ui.seriesFor("loss",draft,next);
  assert.equal(fresh[1].data.length,3);
  // GPU sampling extends the existing array, unlike a metrics response.
  ui.state.tab = "gpu";
  points.b.push([8,12]);
  const appended = ui.seriesFor("loss",draft,fresh);
  assert.equal(appended[1].data.at(-1).step,8);
  assert.equal(appended[1].data.at(-1).value,12);
  assert.equal(appended[0].data,fresh[0].data);
  ui.state.tab = "workspace";
  relative = true;
  assert.equal(ui.seriesFor("loss",draft,fresh)[0].data[0].x,0);
});
