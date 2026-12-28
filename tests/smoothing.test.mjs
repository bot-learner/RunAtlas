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
  const noisy = Array.from({length:500},(_,i)=>[i,i%2]);
  const effective = (key, sparse=false) => ui.effectiveSmoothing(panel, key, sparse ? noisy.slice(0,10) : noisy);
  assert.equal(effective("a").mode,"raw");
  assert.equal(effective("a").original,false);
  assert.equal(effective("b").mode,"mean");
  assert.equal(ui.defaultsFor().mode,"auto");
  assert.equal(ui.effectiveSmoothing(undefined,"a",noisy).mode,"ema");
  panel.runs.delete("a");
  assert.equal(effective("a").mode,"mean");
  panel.base = null;
  assert.equal(effective("a",true).mode,"raw");
  assert.equal(effective("b").mode,"ema");
  assert.equal(effective("a").strength,85);
  assert.equal(effective("a").original,true);
  assert.equal(effective("a",true).original,false);
  panel.base = ui.defaultsFor("auto");
  assert.equal(effective("b").mode,"ema");
  assert.equal(effective("b",true).mode,"raw");
  assert.equal(effective("b").strength,85);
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
  ui.storePanel("actor/loss",ui.panelDraft({axes:{axis:"relative",breakMode:"manual",gapStart:20,gapEnd:70,xMin:0,xMax:100,yMax:0.00003}}));
  const panels = ui.loadPanels(JSON.parse(memory.get("panels")));
  const panel = panels.get("actor/loss");
  const draft = ui.panelDraft(panel);
  draft.axes.xMin = -10;
  assert.deepEqual({...panel.axes},{axis:"relative",breakMode:"manual",gapStart:20,gapEnd:70,xMin:0,xMax:100,yMax:0.00003});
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

  Object.assign(ui, {
    state:{tab:"workspace"}, tr:k=>k, lineColor:()=>"black",
    panelRuns:()=>[{id:"a"},{id:"b"}],panelPoints:id=>points[id],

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
  draft.axes.axis = "relative";
  assert.equal(ui.seriesFor("loss",draft,fresh)[0].data[0].x,0);
});

test("Gaussian smoothing matches direct distance weighting at edges, gaps and fractional times", () => {
  for (const step of [i => i + 10, i => 2*i + i%2, i => i*.37 + i%3*.03]) {
    const points = Array.from({length:96},(_,i) => [step(i),Math.sin(i) * 20 + i]);
    for (const sigma of [1,5,50,100]) {
      const result = ui.smooth(points,"gaussian",sigma,true);
      points.forEach(([x],i) => {
        let total = 0, weight = 0;
        for (const [other,value] of points) {
          const d = (x - other) / sigma;
          if (Math.abs(d) > 4) continue;
          const w = Math.exp(-.5 * d * d);
          total += value*w;
          weight += w;
        }
        assert.ok(Math.abs(result[i].avg - total/weight) < 1e-10);
        assert.equal(result[i].x,x - points[0][0]);
      });
    }
  }
});

test("unfinished previews do not replace the latest transform, and save reuses it", () => {
  const points = Array.from({length:5100},(_,i) => [i,Math.sin(i)]);
  const old = ui.traceData(points,"gaussian",5,false).prepare();
  assert.equal(old.next().done,false);
  const latest = ui.traceData(points,"gaussian",10,false);
  assert.ok([...latest.prepare()].length > 1);
  const expected = ui.smooth(points,"gaussian",10,false);
  assert.deepEqual(latest.data,expected);
  old.return();
  assert.equal(ui.traceData(points,"gaussian",10,false).data,latest.data);
  assert.equal(latest.prepare().next().done,true);
  assert.notEqual(ui.traceData(points,"gaussian",10,true),latest);
});

test("a grid shares one smoothing timer and drops jobs for removed panels", () => {
  const timers = [], result = [];
  let now = 0;
  const grid = createContext({
    performance:{now:() => now += 8},
    setTimeout:fn => timers.push(fn)
  });
  runInContext(readFileSync(new URL("../src/runatlas/web/chart.js",import.meta.url),"utf8"),grid);
  const series = () => [{samples:grid.traceData(
    Array.from({length:6000},(_,i) => [i,i%10]),"gaussian",10,false)}];
  const removed = series(), keep = series();
  assert.equal(grid.needsPreparation(keep),true);
  const cancel = grid.queueTraces(removed,() => result.push("removed"));
  timers.shift()();
  cancel();
  grid.queueTraces(keep,() => result.push("ready"));
  while (timers.length) {
    assert.equal(timers.length,1);
    timers.shift()();
  }
  assert.deepEqual(result,["ready"]);
  assert.equal(grid.needsPreparation(keep),false);
  assert.equal(grid.needsPreparation(removed),true);
});

test("adaptive weights follow each curve's visible step density and direction changes",()=>{
  const points = Array.from({length:10000},(_,i)=>[i+1700,i%2]);
  const auto = (n)=>ui.adaptiveEMA(points,true,{xMin:0,xMax:n-1});
  for (const [n,weight] of [[10,0],[50,45],[500,85],[10000,98]]) {
    assert.equal(auto(n).count,n);
    assert.equal(auto(n).strength,weight);
  }
  assert.equal(ui.adaptiveEMA(points,false,{xMin:1700,xMax:1749}).strength,45);
  for (const fn of [i=>i,i=>100-i/1000,i=>Math.floor(i/100),i=>Math.cos(i/500)]) {
    assert.equal(ui.adaptiveEMA(points.map(([i])=>[i,fn(i)]),false).strength,0);
  }
  const manual=ui.panelDraft({base:ui.defaultsFor("ema")});
  assert.equal(ui.effectiveSmoothing(manual,"a",points,false,{xMin:1700,xMax:1709}).strength,90);
});

test("Auto strength adjusts the cached estimate once and preserves legacy defaults",()=>{
  const points = Array.from({length:500},(_,i)=>[i,i%2]);
  const panel = ui.panelDraft({base:{mode:"auto",strength:0,original:true}});
  const initial = ui.effectiveSmoothing(panel,"a",points);
  assert.equal(initial.strength,85);
  const weights = [1,25,50,75,100].map(strength=>{
    panel.base.strength = strength;
    return ui.effectiveSmoothing(panel,"a",points,false,{},initial.adaptive,true).strength;
  });
  assert.deepEqual(weights,[53,72,85,92,96]);
  assert.equal(initial.adaptive.strength,85);
  assert.equal(ui.effectiveSmoothing(panel,"a",points.slice(0,19)).mode,"raw");
  assert.equal(ui.effectiveSmoothing(panel,"a",points.map(([i])=>[i,i])).mode,"raw");
  panel.runs.set("a",{...ui.defaultsFor(),strength:25});
  assert.equal(ui.effectiveSmoothing(panel,"a",points).strength,72);
  assert.equal(ui.effectiveSmoothing(panel,"b",points).strength,96);
});

test("adaptive EMA protects sharp jumps and their return without changing manual EMA",()=>{
  const points = Array.from({length:500},(_,i)=>[i,(i%2)+(i===150 || i>=250 ? 100 : 0)]);
  const {strength,jump}=ui.adaptiveEMA(points,false);
  const fixed=ui.traceData(points,"ema",strength,false).data;
  const adaptive=ui.traceData(points,"ema",strength,false,jump).data;
  for(const i of [150,151,250]) {
    assert.equal(adaptive[i].avg,points[i][1]);
    assert.notEqual(fixed[i].avg,adaptive[i].avg);
  }
  assert.ok(adaptive[240].avg>0 && adaptive[240].avg<1);
});

test("small live appends ease weight changes without slowing deliberate zooms",()=>{
  const points=Array.from({length:550},(_,i)=>[i,i%2]);
  const prior=ui.adaptiveEMA(points.slice(0,500),false);
  const next=ui.adaptiveEMA(points,false,{},prior);
  assert.ok(next.weight>prior.weight && next.weight<ui.adaptiveEMA(points,false).weight);
  assert.equal(ui.adaptiveEMA(points,false,{xMin:100,xMax:149},next).strength,45);
});

test("stroke overrides inherit untouched fields and survive panel storage",()=>{
  const draft = ui.panelDraft();
  draft.strokes.set("",{width:2,opacity:60,rawOpacity:15});
  draft.strokes.set("a",{width:4,rawOpacity:0});
  let serialized;
  ui.state = {panels:new Map()};
  ui.setPref = (_,value)=>{ serialized = JSON.stringify(value); };
  ui.storePanel("loss",draft);
  const saved = ui.loadPanels(JSON.parse(serialized)).get("loss");
  assert.equal(ui.strokeFor(saved,"a").width,4);
  assert.equal(ui.strokeFor(saved,"a").rawOpacity,0);
  assert.equal(ui.strokeFor(saved,"a").opacity,60);
  assert.equal(ui.strokeFor(saved,"b").width,2);
  assert.equal(saved.runs.size,0);
  saved.strokes.clear();
  assert.equal(ui.customized(saved),false);
});

test("raw opacity depends only on visible point count unless overridden", () => {
  assert.ok(ui.autoRawOpacity(8000)<ui.autoRawOpacity(300));
  const points=Array.from({length:8000},(_,i)=>[i+500,0]);
  const panel=ui.panelDraft();
  const value=range=>{
    const line={points,relative:true,original:true,mode:panel.base?.mode,stroke:ui.strokeFor(panel,"a")};
    ui.applyRawOpacity([line],range);
    return line.stroke.rawOpacity;
  };
  const initial=value();
  for (const mode of ["auto","mean","gaussian","ema","twema"]) {
    for (const strength of [5,90]) {
      panel.base={mode,strength,original:true};
      assert.equal(value(),initial);
    }
  }
  assert.ok(value({xMin:0,xMax:99})>initial);
  assert.equal(panel.strokes.size,0);
  panel.strokes.set("",{rawOpacity:0});
  assert.equal(value(),5);
  assert.deepEqual([300,1200,4000,8000,100000].map(ui.autoRawOpacity),[21,12,7,5,5]);
  panel.strokes.set("a",{rawOpacity:"auto"});
  assert.equal(value(),initial);
});

test("automatic raw opacity is shared and ignores unsmoothed and manual lines", () => {
  const line=(count,mode,stroke={})=>({points:Array(count),mode,original:mode!=="raw",stroke});
  const lines=[line(300,"ema"),line(1200,"mean"),line(8000,"raw",{opacity:85}),
    line(5000,"gaussian",{rawOpacity:33})];
  ui.applyRawOpacity(lines);
  assert.deepEqual(lines.map(l=>l.stroke.rawOpacity),[12,12,undefined,33]);
  assert.equal(lines[2].stroke.opacity,85);
});

test("choosing Auto for all replaces overrides but fits each trace independently", () => {
  const panel=ui.panelDraft();
  ui.setSmoothing(panel,"a",ui.defaultsFor("raw"));
  ui.setSmoothing(panel,"b",ui.defaultsFor("mean"));
  assert.ok(ui.smoothingSelection(panel,["a","b"]).mixed);
  ui.setSmoothing(panel,"",ui.defaultsFor("auto"));
  assert.equal(panel.runs.size,0);
  assert.equal(ui.smoothingSelection(panel,["a","b"]).mixed,false);
  for (const id of ["a","b"]) assert.equal(ui.smoothingSelection(panel,[id]).pref.mode,"auto");
  const points=Array.from({length:500},(_,i)=>[i,i%2]);
  assert.equal(ui.effectiveSmoothing(panel,"a",points).mode,"ema");
  assert.equal(ui.effectiveSmoothing(panel,"b",points.slice(0,10)).mode,"raw");
});

test("Reset all for raw opacity preserves other panel and curve settings", () => {
  const saved = ui.panelDraft();
  saved.strokes.set("",{rawOpacity:30,width:3});
  saved.strokes.set("a",{rawOpacity:"auto",opacity:55});
  saved.strokes.set("b",{rawOpacity:75});
  const draft = ui.panelDraft(saved);
  ui.setStroke(draft.strokes,"","rawOpacity");
  assert.equal(draft.strokes.size,2);
  assert.equal(ui.strokeFor(draft,"a").width,3);
  assert.equal(ui.strokeFor(draft,"a").opacity,55);
  assert.equal(ui.strokeFor(draft,"a").rawOpacity,undefined);
  assert.equal(ui.strokeFor(draft,"b").rawOpacity,undefined);
  assert.equal(saved.strokes.get("").rawOpacity,30);
});

test("line style resets are field-specific and compare effective values", () => {
  const strokes = new Map(), ids = ["a","b"];
  const select = (scope,field) => ui.strokeSelection(strokes,ids,scope,field);
  for (const [field,value,other,initial] of [["width",3,4,2],["opacity",70,80,100],["rawOpacity",25,"auto","auto"]]) {
    assert.equal(select("",field).canReset,false);
    ui.setStroke(strokes,"",field,value);
    assert.equal(select("",field).canReset,true);
    ui.setStroke(strokes,"a",field,other);
    assert.equal(select("",field).mixed,true);
    assert.equal(select("",field).canReset,true);
    assert.equal(select("a",field).canReset,true);
    assert.equal(select("b",field).canReset,false);
    ui.setStroke(strokes,"a",field);
    assert.equal(select("a",field).value,value);
    assert.equal(select("",field).mixed,false);
    for (const id of ids) ui.setStroke(strokes,id,field,other);
    assert.equal(select("",field).canReset,other !== initial);
    assert.equal(select("",field).value,other);
    ui.setStroke(strokes,"",field,value);
    assert.equal(select("a",field).value,value);
    ui.setStroke(strokes,"",field);
    assert.equal(select("",field).value,initial);
    assert.equal(select("",field).canReset,false);
  }
});

test("line style keyboard values respect slider limits and increments", () => {
  const width = {min:"0.5", max:"6", step:"0.5"};
  const opacity = {min:"0", max:"100"};
  const raw = {...opacity, min:"5"};
  for (const text of [".5","0.5","3.5","6"]) assert.ok(ui.validStrokeValue(text,width));
  for (const text of ["", " ", "0","2.2","6.5","2 px","1e0","-1","+1","1."]) {
    assert.equal(ui.validStrokeValue(text,width),false);
  }
  assert.ok(ui.validStrokeValue("0",opacity));
  assert.ok(ui.validStrokeValue("100",opacity));
  assert.ok(ui.validStrokeValue("5",raw));
  for (const text of ["4","75.5","101","50%"]) assert.equal(ui.validStrokeValue(text,raw),false);
});
