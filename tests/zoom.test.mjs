import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createContext, runInContext} from "node:vm";

const ui = createContext({});
runInContext(readFileSync(new URL("../src/runatlas/web/chart.js", import.meta.url), "utf8"), ui);

test("hover emphasizes only the matching trace, including its raw overlay", () => {
  for (const raw of [false,true]) {
    const normal = ui.traceStyle("a","",raw);
    const emphasized = ui.traceStyle("a","a",raw);
    const muted = ui.traceStyle("b","a",raw);
    assert.ok(emphasized.width >= normal.width);
    assert.ok(emphasized.alpha >= normal.alpha);
    assert.ok(muted.alpha < normal.alpha && muted.alpha > 0);
    assert.deepEqual(ui.traceStyle("b","",raw),normal);
  }
});

test("dense columns preserve endpoints and both extrema in order without changing full-resolution lookups", () => {
  const points = Array.from({length:1000},(_,x) => ({
    x, avg:x === 84 ? 90 : x === 86 ? -90 : 0, value:x === 17 ? -3 : x === 32 ? 4 : 1
  }));
  for (const [key,expected] of [["avg",[0,84,86,99]],["value",[0,17,32,99]]]) {
    const samples = ui.columnSamples(points,key,0,points.length,0,1000,10);
    assert.deepEqual(Array.from(samples.slice(0,4),p => p.x),expected);
    assert.equal(samples.at(-1),points.at(-1));
    assert.ok(samples.length <= 40);
    assert.ok(samples.every((p,i) => !i || samples[i-1].x < p.x));
  }
  assert.equal(points.length,1000);
  assert.equal(ui.nearest(points,85),points[85]);
  assert.deepEqual({...ui.traceWindow(points,84,86)},{start:83,end:88});
  assert.deepEqual({...ui.traceWindow(points,84.1,84.9)},{start:84,end:86});
  assert.equal(ui.traceWindow(points,-5,-1),null);
  assert.equal(ui.traceWindow([],0,1),null);
});

function mountedChart() {
  let resize, intersect;
  const document = Object.assign(new EventTarget(), {hidden:false,documentElement:{dataset:{theme:"light"}}});
  const chart = createContext({
    ResizeObserver:class { constructor(fn) { resize = fn; } observe() {} unobserve() {} disconnect() {} },
    IntersectionObserver:class { constructor(fn) { intersect = fn; } observe() {} disconnect() {} },
    window:Object.assign(new EventTarget(), {devicePixelRatio:1}), innerHeight:800, cancelAnimationFrame() {},
    document,
    getComputedStyle:() => ({getPropertyValue:() => "grid"}),curveColor:c => c
  });
  runInContext(readFileSync(new URL("../src/runatlas/web/chart.js",import.meta.url),"utf8"),chart);
  const canvas = () => {
    const ctx = {
      strokes:[],clearRect() { this.strokes.length = 0; },stroke() { this.strokes.push(this.strokeStyle); },
      setTransform() {},measureText:() => ({width:20}),beginPath() {},moveTo() {},lineTo() {},
      fillText() {},save() {},restore() {},rect() {},clip() {},fillRect() {}
    };
    return Object.assign(new EventTarget(), {getContext:() => ctx,ctx});
  };
  const base = canvas(), cursor = canvas();
  const box = {isConnected:true,clientWidth:300,clientHeight:160,getBoundingClientRect:() => ({top:0,bottom:160}),
    querySelectorAll:() => [base,cursor],querySelector:() => ({style:{setProperty() {}},querySelector:()=>({})})};
  const data = Array.from({length:5000},(_,x) => ({x,avg:Math.sin(x),value:Math.cos(x)}));
  const model = chart.drawChart(box,["red","blue"].map(id => ({id,color:id,data,original:true})));
  resize();
  return {base,cursor,model,data,document,intersect,resize,box};
}

test("tab return and canvas restoration recover the zoomed plot without a new sample", () => {
  const {base,cursor,model,document,intersect,resize,box} = mountedChart();
  const range = {xMin:200,xMax:4000,yMin:-1,yMax:1,runId:"red"};
  model.setZoom(range,false);
  const strokes = [...base.ctx.strokes];
  assert.equal(strokes.at(-1),"red");
  assert.ok(!strokes.includes("blue"));
  document.hidden = true;
  base.ctx.clearRect();
  document.dispatchEvent(new Event("visibilitychange"));
  assert.deepEqual(base.ctx.strokes,[]);
  document.hidden = false;
  document.dispatchEvent(new Event("visibilitychange"));
  assert.deepEqual(base.ctx.strokes,strokes);
  assert.equal(model.snapshot().zoom,range);
  for (const layer of [base,cursor]) {
    base.ctx.clearRect();
    layer.dispatchEvent(new Event("contextrestored"));
    assert.deepEqual(base.ctx.strokes,strokes);
  }
  box.clientWidth = 1;
  resize();
  assert.deepEqual(base.ctx.strokes,strokes);
  box.clientWidth = 300;
  intersect([{isIntersecting:false}]);
  base.ctx.clearRect();
  document.dispatchEvent(new Event("visibilitychange"));
  assert.deepEqual(base.ctx.strokes,[]);
  intersect([{isIntersecting:false},{isIntersecting:true}]);
  document.dispatchEvent(new Event("visibilitychange"));
  assert.deepEqual(base.ctx.strokes,strokes);
  model.dispose();
  base.ctx.clearRect();
  document.dispatchEvent(new Event("visibilitychange"));
  base.dispatchEvent(new Event("contextrestored"));
  assert.deepEqual(base.ctx.strokes,[]);
});

test("hover switches strokes on the cursor canvas without repainting the base chart", () => {
  const {base,cursor,model,data} = mountedChart();
  assert.deepEqual(base.ctx.strokes.slice(-4),["red","blue","red","blue"]);
  base.ctx.clearRect = () => assert.fail("hover cleared the base chart");
  for (const id of ["blue","red","blue"]) {
    model.highlight(id);
    assert.deepEqual(cursor.ctx.strokes,["grid",id,id]);
  }
  model.highlight("");
  assert.deepEqual(cursor.ctx.strokes,[]);
  assert.equal(model.snapshot().series[0].data,data);
  model.dispose();
});

test("a refresh finishing in the background keeps the last frame until the new zoomed traces can paint", () => {
  const {base,model,document,data} = mountedChart();
  const range = {xMin:200,xMax:4000,yMin:-1,yMax:1,runId:"red"};
  model.setZoom(range,false);
  document.hidden = true;
  document.dispatchEvent(new Event("visibilitychange"));
  model.replaceSeries([{id:"red",color:"green",data},{id:"blue",color:"blue",data}],{},range);
  assert.equal(base.ctx.strokes.at(-1),"red");
  document.hidden = false;
  document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(base.ctx.strokes.at(-1),"green");
  assert.ok(!base.ctx.strokes.includes("blue"));
  assert.equal(model.snapshot().zoom,range);
  model.dispose();
});

const frame = {
  left:20, right:220, top:10, bottom:110,
  view:{xMin:1000,xMax:1100,yMin:-1,yMax:1},
  fromX:x => 1000 + (x - 20) / 2,
  fromY:y => (60 - y) / 50,
  px:x => 20 + (x - 1000) * 2,
  py:y => 60 - y * 50
};

test("dragging in either direction selects the same two axes, including edge steps", () => {
  const a = {x:51,y:27,runId:"alpha"}, b = {x:169,y:90,runId:"alpha"};
  const forward = ui.zoomRect(frame,a,b);
  assert.deepEqual(forward,ui.zoomRect(frame,b,a));
  assert.deepEqual({...forward.range},{xMin:1015,xMax:1075,yMin:-.6,yMax:.66,runId:"alpha"});
  assert.equal(ui.rangeText(forward.range),"X 1015 – 1075   ·   Y -0.6 – 0.66");
});

test("clicks are ignored, single-axis drags preserve the other bounds exactly", () => {
  const a = {x:40,y:30};
  assert.equal(ui.zoomRect(frame,a,{x:45,y:34}),null);
  const horizontal = ui.zoomRect(frame,a,{x:145,y:32}).range;
  assert.deepEqual([horizontal.yMin,horizontal.yMax],[-1,1]);
  const vertical = ui.zoomRect(frame,a,{x:39,y:103}).range;
  assert.deepEqual([vertical.xMin,vertical.xMax],[1000,1100]);
});

test("only the nearest main line gets focus, including between sparse samples", () => {
  const series = [
    {id:"a",data:[{x:1000,avg:0},{x:1100,avg:0}]},
    {id:"b",data:[{x:1000,avg:.18},{x:1100,avg:.10}]}
  ];
  assert.equal(ui.lineAt(series,frame,{x:120,y:55}),"b");
  assert.equal(ui.lineAt(series,frame,{x:120,y:59}),"a");
  assert.equal(ui.lineAt(series,frame,{x:120,y:90}),null);
  assert.equal(ui.lineAt([{id:"single",data:[{x:1020,avg:.4}]}],frame,{x:60,y:41}),"single");
});

test("overlapping strokes select the latest run and preserve legend and GPU order", () => {
  const points = [{x:1000,avg:0},{x:1100,avg:0}];
  const series = [
    {id:"new",created:40,startedAt:35,data:points},
    {id:"late-import",created:90,startedAt:10,data:points},
    {id:"unknown-start",created:20,data:points},
    {id:"same-start",created:36,startedAt:35,data:points}
  ];
  const layers = ui.traceOrder(series);
  assert.deepEqual(Array.from(layers, l=>l.id),["late-import","unknown-start","same-start","new"]);
  assert.equal(ui.lineAt(layers,frame,{x:120,y:60}),"new");
  assert.equal(series[0].id,"new");
  const devices = [{id:"gpu-2"},{id:"gpu-5"}];
  assert.deepEqual(Array.from(ui.traceOrder(devices)),devices);
});

test("zoomed ticks stay inside the selection and remain distinct for tiny learning rate changes", () => {
  const min = 9.99999e-6, max = 1.000001e-5;
  const ticks = ui.zoomScale(min,max,5);
  assert.ok(ticks.length > 1 && ticks.every(x => x >= min && x <= max));
  assert.equal(new Set(ticks.map(v => ui.tickText(v,min,max))).size,ticks.length);
  assert.deepEqual(Array.from(ui.zoomScale(1789,2213,5,true)),[1800,1900,2000,2100,2200]);
});

test("manual bounds take precedence over automatic limits even for empty selections", () => {
  const bounds = (min,max) => [...ui.axisLimits({start:-2,end:4},min,max)];
  assert.deepEqual(bounds(),[-2,4]);
  assert.deepEqual(bounds(0),[0,4]);
  assert.deepEqual(bounds(undefined,0),[-2,0]);
  assert.deepEqual(bounds(-.12,.01),[-.12,.01]);
  assert.deepEqual(bounds(10),[10,16]);
  assert.deepEqual(bounds(undefined,-5),[-11,-5]);
});

test("zoom cannot round past a manual fractional X boundary", () => {
  const narrow = {...frame,view:{...frame.view,xMin:1.2,xMax:1.8},fromX:x=>1.2+(x-20)*.003};
  const {range} = ui.zoomRect(narrow,{x:21,y:28},{x:219,y:80});
  assert.equal(range.xMin,1.2);
  assert.equal(range.xMax,1.8);
  assert.ok(ui.zoomScale(1.2,1.8,4,true).length >= 2);
});

test("raw relative traces use the original pairs for bounds, hit testing and zoom", () => {
  const points = Array.from({length:5000},(_,i) => [10000 + i,i === 1212 ? 99 : 0]);
  const make = () => ({id:"line",mode:"raw",points,relative:true,
    samples:ui.traceData(points,"raw",0,true),get data() { assert.fail("expanded full history"); }});
  const line = make();
  assert.deepEqual({...ui.traceExtent(line)},{low:0,high:99,rawLow:0,rawHigh:99,first:0,last:4999});
  const projected = ui.projectedTrace(line,"avg",0,5000,30);
  assert.ok(projected.samples.includes(points[1212]));
  assert.ok(projected.samples.length <= 120);
  assert.equal(ui.projectedTrace(make(),"avg",0,5000,30),projected);
  const zoom = ui.projectedTrace(line,"avg",1050,1051,30);
  assert.deepEqual(zoom.samples,points.slice(1049,1053));
  assert.equal(ui.lineAt([line],frame,{x:120,y:60}),"line");
  assert.equal(ui.nearest(points,11050.1,0),points[1050]);
  assert.equal(ui.projectedTrace(line,"avg",5001,6000,30),null);
  points.push([15000,-7]);
  assert.equal(ui.traceExtent(make()).low,-7);
  assert.equal(ui.traceExtent(make()).last,5000);
});

test("editor draws the selected curve last without changing workspace order", () => {
  const lines = [{id:"old",created:1},{id:"new",created:2}];
  assert.equal(ui.traceOrder(lines,"old").at(-1).id,"old");
  assert.equal(ui.traceOrder(lines).at(-1).id,"new");
  assert.equal(lines[0].id,"old");
});
