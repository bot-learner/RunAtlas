import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createContext, runInContext} from "node:vm";

const source = readFileSync(new URL("../src/runatlas/web/export.js",import.meta.url),"utf8");

function setup() {
  const ui = createContext({window:{},Response,TransformStream,AbortController,tr:key=>key});
  runInContext(source,ui);
  return ui;
}

test("progress counts actual bytes without altering the payload or trusting compressed sizes", async () => {
  const ui = setup();
  for (const [headers,total] of [
    [{"Content-Length":"5"},5], [{},0], [{"Content-Length":"2","Content-Encoding":"gzip"},0]
  ]) {
    const updates = [];
    const stream = new ReadableStream({start(c) {
      c.enqueue(Uint8Array.of(0,255));
      c.enqueue(Uint8Array.of(30,40,50));
      c.close();
    }});
    const output = ui.exportStream(new Response(stream,{headers}),undefined,(...args)=>updates.push(args));
    assert.deepEqual([...new Uint8Array(await new Response(output).arrayBuffer())],[0,255,30,40,50]);
    assert.deepEqual(updates,[[0,total],[2,total],[5,total],[5,total,true]]);
  }
});

test("a truncated response or abort never starts a download", async () => {
  const ui = setup();
  ui.downloadExport = () => assert.fail("invalid download");
  ui.apiResponse = async () => new Response("abc",{headers:{"Content-Length":"8"}});
  await assert.rejects(ui.saveMetrics("/export","test.zip",{},undefined,()=>{}),/exportIncomplete/);
  const cancel = new AbortController();
  ui.apiResponse = async () => {
    cancel.abort();
    return new Response("too late");
  };
  await assert.rejects(ui.saveMetrics("/export","test.csv",{},cancel.signal),{name:"AbortError"});
});

test("picker cancellation sends no request and a successful write waits for the file to close", async () => {
  const ui = setup(), notices = [];
  ui.exportNotice = (...args) => notices.push(args);
  ui.apiResponse = () => assert.fail("picker was cancelled");
  ui.window.showSaveFilePicker = async () => {throw new DOMException("Dismissed","AbortError");};
  await assert.rejects(ui.saveMetrics("/export","test.csv"),{name:"AbortError"});
  ui.apiResponse = async () => new Response("a,b");
  let finish, closing;
  const waiting = new Promise(resolve => closing = resolve);
  ui.window.showSaveFilePicker = async () => ({
    name:"metrics.csv",
    createWritable:async () => new WritableStream({close() {
      closing();
      return new Promise(resolve => finish = resolve);
    }})
  });
  const copy = ui.saveMetrics("/export","test.csv");
  await waiting;
  assert.deepEqual(notices,[]);
  finish();
  await copy;
  assert.deepEqual(notices,[["exportSaved","metrics.csv"]]);
});

test("closing a dialog detaches its export, which cannot close the next dialog", async () => {
  const ui = setup(), nodes = new Map(), tasks = [];
  const node = () => Object.assign(new EventTarget(),{
    value:"",setAttribute(){},append(){},replaceChildren(){},reset(){},focus(){},
    nextElementSibling:{},querySelector:()=>({}),elements:{format:{value:"zip"}},
    showModal(){ this.open = true; },
    close(){ this.open = false; this.dispatchEvent(new Event("close")); }
  });
  const run = {id:"one",name:"run"};
  Object.assign(ui,{
    state:{project:"test",runs:[run],colors:new Map()},el:node,status:node,
    $:id=>{if (!nodes.has(id)) nodes.set(id,node()); return nodes.get(id);},
    matchesRun:()=>true,setCurveColor(){},
    exportProgress:() => {
      const task = {background(){ this.detached = true; },remove(){ this.removed = true; }};
      tasks.push(task);
      return task;
    },
    saveMetrics:(path,file,data,signal) => new Promise(resolve => {
      assert.deepEqual([...data.runs],["one"]);
      Object.assign(tasks.at(-1),{signal,resolve});
    })
  });
  const dialog = ui.$("export-dialog"), form = ui.$("export-form");
  ui.openExport("one");
  const first = form.onsubmit(new Event("submit"));
  dialog.close();
  assert.ok(tasks[0].detached);
  assert.equal(tasks[0].signal.aborted,false);
  ui.openExport("one");
  const second = form.onsubmit(new Event("submit"));
  tasks[0].resolve();
  await first;
  assert.ok(tasks[0].removed);
  assert.ok(dialog.open && ui.$("export-save").disabled);
  ui.$("export-cancel").onclick();
  assert.ok(tasks[1].signal.aborted);
  tasks[1].resolve();
  await second;
  assert.ok(!dialog.open && !tasks[1].detached);
});
