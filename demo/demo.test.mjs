import {test} from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import {createDemoAPI} from "./mock-api.js";

const catalog = "/api/projects";
const project = catalog + "/image-classification";
const runs = project + "/runs";
const cosine = runs + "/cosine";

test("demo language persists across tabs and examples without sharing experiments", () => {
  const source=readFileSync(new URL("./storage.js",import.meta.url),"utf8");
  const values=new Map();
  const localStorage={getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)};
  const open=search=>runInNewContext(source+"\ndemoStorage",{
    URLSearchParams,location:{search},window:{localStorage}
  });
  const first=open("");
  first.setItem("runatlas:language","zh-CN");
  first.setItem("edits","private");
  first.reset();
  const next=open("?example=statistics");
  assert.equal(next.getItem("runatlas:language"),"zh-CN");
  assert.equal(next.getItem("edits"),null);
  assert.equal(values.size,1);
  next.setItem("runatlas:language","en");
  assert.equal(open("").getItem("runatlas:language"),"en");
});

function visitor(statistics = false) {
  let now = 1750000000;
  const saved = new Map();
  const reload = () => createDemoAPI({
    statistics, getItem: key => saved.get(key),
    setItem: (key,value) => saved.set(key,value)
  },() => now);
  const api = reload();
  return {
    reload, api, advance: seconds => { now += seconds; },
    json: async (...args) => (await api(...args)).json()
  };
}

test("four sample projects, four moving series, consistent clocks across views", async () => {
  const {json,advance} = visitor();
  const projects = await json(catalog);
  assert.deepEqual(projects.map(p => [p.count,p.running]),[[6,2],[4,1],[5,1],[3,0]]);
  const initial = await json(cosine);
  const finished = await json(runs + "/baseline");
  advance(5);
  assert.equal((await json(cosine)).last_step,initial.last_step);
  await json(catalog);
  const latest = await json(cosine);
  assert.equal(latest.last_step,initial.last_step + 5);
  assert.deepEqual((await json(runs + "/baseline")),finished);
  const loss = latest.series["train/loss"];
  assert.deepEqual(loss.slice(0,-5),initial.series["train/loss"]);
  assert.equal((await json(cosine + "/summary.json"))["train/loss"],loss.at(-1)[1]);
  const gpu = await json(cosine + "/gpu?after=" + initial.updated);
  assert.equal(gpu.samples.length,5);
  assert.equal(Object.keys(gpu.samples[0][1]).length,2);
  const logs = await json(cosine + "/logs?q=Step%20" + latest.last_step);
  assert.equal(logs.rows.at(-1).timestamp,latest.updated);
  advance(1800);
  assert.equal((await json(catalog)).reduce((n,p) => n+p.running,0),0);
});

test("project, notes, pin and trash changes stay with one visitor",async () => {
  const {json,reload} = visitor();
  await json(catalog,{id:"demo",name:"Example"},"POST");
  await json(project,{starred:true},"PATCH");
  await json(cosine,{notes:"Test",pinned:true},"PATCH");
  await json(project + "/trash",{runs:["cosine"]},"POST");
  assert.equal((await json(runs)).length,5);
  assert.equal((await json(project + "/storage")).trash_count,1);
  assert.equal((await json(project + "/trash")).runs[0].notes,"Test");
  const other = visitor();
  assert.equal((await other.json(runs)).length,6);
  assert.equal((await other.json(catalog)).length,4);
  const next = reload();
  assert.equal((await (await next(catalog)).json())[0].starred,true);
  assert.equal((await (await next(catalog + "/demo/runs")).json()).length,0);
  await next(project + "/restore",{runs:["cosine"]},"POST");
  const item = await (await next(cosine)).json();
  assert.equal(item.notes,"Test");
  assert(item.pinned_at);
});

test("omitted series, synthetic files and unsupported endpoints",async () => {
  const {api,json} = visitor();
  const filtered = await json(cosine + "/series",{exclude:["train/accuracy"]},"POST");
  assert.deepEqual(filtered.omitted,["train/accuracy"]);
  assert(!("train/accuracy" in filtered.series));
  const files = await json(cosine + "/files");
  assert.equal(files.max_bytes,0);
  const preview = await json(cosine + "/config.json?preview=1");
  assert.deepEqual(JSON.parse(preview.text),filtered.config);
  const logs = await json(cosine + "/output.log?preview=1");
  assert(logs.next > 0);
  assert.equal((await json(cosine + "/output.log?preview=1&offset=" + logs.next)).next,null);
  await assert.rejects(api("/api/auth/login"),/Unsupported/);
  await assert.rejects(api(cosine + "/files",{},"POST"),/Unsupported/);
  await assert.rejects(api(cosine + "/files/missing"),/Unknown demo file/);
  await assert.rejects(api(catalog,null,"GET",AbortSignal.abort()),{name:"AbortError"});
});

test("CSV and ZIP contain only the selected run with escaped labels",async () => {
  const {api} = visitor();
  await api(cosine,{name:'=example,"test"'},"PATCH");
  const download = format => api(project + "/export",{runs:["cosine"],format},"POST");
  const csv = await (await download("csv")).text();
  assert(csv.includes(`"cosine","'=example,""test"""`));
  assert(!csv.includes('"baseline"'));
  const archive = await (await download("zip")).arrayBuffer();
  const content = execFileSync(process.env.PYTHON || "python3",["-c",`
from io import BytesIO
from zipfile import ZipFile
import sys
with ZipFile(BytesIO(sys.stdin.buffer.read())) as z:
    assert z.namelist() == ["001-cosine.csv"]
    sys.stdout.buffer.write(z.read(z.namelist()[0]))
`],{input:Buffer.from(archive)});
  assert.equal(new TextDecoder().decode(content),csv);
});

test("statistics demo has two methods, three matching seeds and aligned evaluation steps",async () => {
  const {json} = visitor(true);
  const root = catalog + "/glove2dex/runs";
  const items = await json(root);
  const keys = await json(catalog+"/glove2dex/metric-keys");
  assert.equal(items.length,6);
  assert.deepEqual(Object.keys(keys).sort(),items.map(r=>r.id).sort());
  assert.ok(keys[items[0].id].includes("val/finger_error_mm"));
  for (const group of ["Human Only","Random Feature Swapping"]) {
    const members = items.filter(r=>r.metadata.group === group);
    assert.deepEqual(members.map(r=>r.metadata.seed),[7,42,103]);
    for (const run of members) {
      const {series} = await json(root + "/" + run.id);
      assert.equal(series["train/loss"].length,600);
      assert.equal(series["val/finger_error_mm"].length,60);
      assert.deepEqual(series.epoch.at(-1),[600,20]);
      assert.deepEqual(series.frames.at(-1),[600,19200]);
    }
  }
});

test("axis demo compares identical observations at two separated step ranges",async()=>{
  const {json}=visitor();
  const path=catalog+"/axis-break/runs";
  for (const id of ["early-a","early-b","late"]) {
    const {series}=await json(path+"/"+id);
    const [a,b,c]=Object.values(series);
    assert.deepEqual(a,b);
    assert.deepEqual(b,c);
    assert.deepEqual(a.map(([x])=>x),Array.from({length:10},(_,i)=>(id==="late"?3665:1717)+i));
  }
});

test("demo provides a simulated storage path and paginates console history",async()=>{
  const {json,advance}=visitor();
  advance(500);
  await json(catalog);
  assert.equal((await json(project+"/storage")).database_path,"/demo/runatlas_data/image-classification/runatlas.sqlite3");
  const latest=await json(cosine+"/logs?limit=100");
  assert.equal(latest.rows.length,100);
  assert.equal(latest.older,true);
  const earlier=await json(cosine+"/logs?limit=30&before="+latest.rows[0].line);
  assert.equal(earlier.rows.length,30);
  assert.equal(earlier.rows.at(-1).line,latest.rows[0].line-1);
});

test("demo overview matches saved checkpoints and refreshes launch history",async () => {
  const {json,advance} = visitor();
  const run = await json(cosine);
  const {records} = await json(cosine+"/records");
  const launch = records.at(-1);
  assert.equal(launch.time,run.created);
  assert.equal(launch.data.prefix+"/bin/python",run.metadata.python_executable);
  assert.ok(run.metadata.driver_version && launch.data.commit && launch.data.command.includes(run.metadata.program));
  assert.ok(launch.data.python_packages.length && launch.data.conda_packages.length);
  assert.equal(records.length,run.record_id);
  const logs = await json(cosine+"/logs?q=Saved");
  assert.deepEqual(records.slice(0,-1).map(r=>r.time),logs.rows.map(r=>r.timestamp).reverse());
  advance(55);
  await json(catalog);
  assert.equal((await json(cosine)).record_id,run.record_id+1);
  assert.equal((await json(cosine+"/records")).records[0].data.step,500);
});

test("GPU samples follow the card and run clock, including resumed runs",async () => {
  const {json} = visitor();
  for (const [project,id,capacity,watts,clock,fan] of [
    ["image-classification","baseline",81920,400,1410,false],
    ["llm-finetuning","rank-64",81920,700,1980,false],
    ["reinforcement-learning","sac",24576,450,2520,true],
    ["axis-break","late",24576,450,2520,true]
  ]) {
    const path = catalog+"/"+project+"/runs/"+id;
    const run = await json(path), {samples} = await json(path+"/gpu");
    assert.equal(samples.length,run.last_step-(run.config.first_step ?? 1)+1);
    assert.equal(samples.at(-1)[0],run.updated);
    for (const [,devices] of samples) {
      assert.equal(Object.keys(devices).length,run.metadata.gpu_count);
      for (const d of Object.values(devices)) {
        assert.equal("fan_pct" in d,fan);
        assert.ok(d.power_w>0 && d.power_w<=watts && d.clock_mhz<=clock);
        assert.ok(Math.abs(d.memory_used_pct-100*d.memory_used_mib/capacity)<.051);
        for (const [key,value] of Object.entries(d)) {
          assert.ok(Number.isFinite(value) && value>=0 && (!key.endsWith("_pct") || value<=100));
        }
      }
    }
    const tail = await json(path+"/gpu?after="+(run.updated-3));
    assert.deepEqual(tail.samples,samples.slice(-3));
  }
});
