import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createContext, runInContext} from "node:vm";

const ui = createContext({});
runInContext(readFileSync(new URL("../src/runatlas/web/overview.js",import.meta.url),"utf8"),ui);

test("elapsed and active session clocks diverge after a restart, and missing timings stay missing", () => {
  const run = {metadata:{started_at:10,active_since:200,tracked_seconds:50}};
  const live = ui.clockValues(run,250);
  assert.equal(live.runtime,240);
  assert.equal(live.tracked,100);
  const unknown = ui.clockValues({metadata:{source:"import"},created:10,updated:20},100);
  assert.equal(unknown.runtime,null);
  assert.equal(unknown.tracked,null);
  assert.equal(ui.elapsedLabel(90061),"25:01:01");
  assert.equal(ui.elapsedLabel(0),"00:00:00");
});

test("storage charts count each byte once with and without dbstat, including empty selections", () => {
  const report = {database:65536,metrics:16384,logs:8192,files:500,versions:2};
  const payload = {metrics:3000,logs:100,meta:10,files:500,versions:2};
  for (const input of [report,{...report,metrics:null,logs:null}]) {
    const project = ui.storageParts(input);
    assert.equal(project.total,66036);
    assert.equal(project.parts.reduce((sum,[,v])=>sum+v,0),project.total);
    const run = ui.storageParts(input,[payload]);
    assert.equal(run.total,3610);
    assert.equal(run.versions,2);
    assert.equal(ui.storageParts(input,[]).total,0);
  }
});
