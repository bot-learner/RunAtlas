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
