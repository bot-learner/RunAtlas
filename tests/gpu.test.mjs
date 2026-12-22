import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createContext, runInContext} from "node:vm";

function dashboard() {
  const ui = createContext({curveColors:["red","blue"],state:{tab:"gpu",generation:1,focus:"a",hiddenGpu:new Set()},
    url:id=>"/runs/"+id});
  runInContext(readFileSync(new URL("../src/runatlas/web/gpu.js", import.meta.url),"utf8"),ui);
  return ui;
}

test("GPU panels use elapsed seconds, original IDs and gaps for absent sensors", () => {
  const ui = dashboard();
  const history = {count:0,last:-1,cards:new Map()};
  const first = [105,{"2":{temperature_c:50,fan_pct:0},"7":{temperature_c:60}}];
  ui.collectGpuSamples(history,{started_at:100,samples:[first]});
  ui.collectGpuSamples(history,{started_at:100,samples:[first,[110,{"2":{temperature_c:51}}]]});
  assert.equal(history.count,2);
  assert.equal(history.cards.get("gpu-7").name,"GPU 7");
  assert.equal(history.cards.get("gpu-7").color,"blue");
  assert.equal(ui.gpuCSV(history), "gpu,elapsed_seconds,metric,value\n" +
    "2,5,temperature_c,50\n2,10,temperature_c,51\n2,5,fan_pct,0\n7,5,temperature_c,60\n");
});

test("GPU refresh is incremental and switching runs cannot leak readings", async () => {
  const ui = dashboard();
  const paths = [];
  const initial = [];
  ui.loadWithProgress = (requests,generation,title) => {
    initial.push([requests[0],generation,title]);
    return requests.map(ui.api);
  };
  ui.api = path => {
    paths.push(path);
    return {started_at:100,samples:path.endsWith("a/gpu?after=-1") ? [[110,{"0":{power_w:204}}]] : []};
  };
  assert.equal(await ui.fetchGpuSamples(1),true);
  assert.equal(await ui.fetchGpuSamples(1),false);
  assert.equal(ui.panelRuns().length,1);
  ui.state.focus = "b";
  ui.state.generation++;
  await ui.fetchGpuSamples(2);
  assert.equal(ui.panelRuns().length,0);
  assert.deepEqual(paths,["/runs/a/gpu?after=-1","/runs/a/gpu?after=110","/runs/b/gpu?after=-1"]);
  assert.deepEqual(initial,[["/runs/a/gpu?after=-1",1,"loadingGpu"],["/runs/b/gpu?after=-1",2,"loadingGpu"]]);
  ui.state.focus = "a";
  await ui.fetchGpuSamples(1);
  assert.equal(ui.panelRuns().length,0);
});

test("the GPU progress bar distinguishes initial download, first sample and finished runs", async () => {
  const ui = dashboard();
  const run = {id:"a",status:"running",metadata:{gpu_count:2}};
  ui.current = () => run;
  ui.metricProgress = (loading,key) => [loading,key];
  ui.tr = key => key;
  ui.empty = title => title;
  ui.loadWithProgress = () => [{started_at:50,samples:[]}];
  assert.deepEqual(ui.renderGpu(),[true,"loadingGpu"]);
  await ui.fetchGpuSamples(1);
  assert.deepEqual(ui.renderGpu(),[false,"waitingGpu"]);
  run.metadata.gpu_error = "nvidia-smi: exit code 9 · NVML failed";
  ui.empty = (title,detail) => ({title,detail,classList:{add() {}},setAttribute() {}});
  const error = ui.renderGpu();
  assert.equal(error.title,"gpuError");
  assert.equal(error.detail,run.metadata.gpu_error);
  delete run.metadata.gpu_error;
  assert.deepEqual(ui.renderGpu(),[false,"waitingGpu"]);
  ui.empty = title => title;
  run.status = "finished";
  assert.equal(ui.renderGpu(),"noGpuSamples");
  run.status = "running";
  run.metadata.gpu_count = 0;
  assert.equal(ui.renderGpu(),"noGpuSamples");
});

test("hidden sensors are excluded from downloads and cannot return via stale samples", async () => {
  const ui = dashboard(), requests = [];
  ui.state.hiddenGpu.add("@gpu/temperature_c");
  ui.loadWithProgress = paths => paths.map(ui.api);
  ui.api = path => {
    requests.push(path);
    return {started_at:100,samples:[[110,{"1":{temperature_c:51,power_w:270}}]]};
  };
  await ui.fetchGpuSamples(1);
  await ui.fetchGpuSamples(1);
  assert.deepEqual(requests,["/runs/a/gpu?after=-1&exclude=temperature_c","/runs/a/gpu?after=110&exclude=temperature_c"]);
  assert.deepEqual([...ui.panelRuns()[0].series.keys()],["@gpu/power_w"]);
  ui.state.hiddenGpu.clear();
  runInContext("gpuHistory = null",ui);
  await ui.fetchGpuSamples(1);
  assert.equal(requests.at(-1),"/runs/a/gpu?after=-1");
  assert.equal(ui.panelRuns()[0].series.get("@gpu/temperature_c")[0][1],51);
});
