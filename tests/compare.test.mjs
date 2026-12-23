import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createContext,runInContext} from "node:vm";

const ui = createContext({});
for (const name of ["statistics","compare"]) {
  runInContext(readFileSync(new URL("../src/runatlas/web/"+name+".js",import.meta.url),"utf8"),ui);
}

test("selection order keeps the first checked run as baseline when runs are reordered",()=>{
  ui.state = {runs:[{id:"a"},{id:"b"}]};
  ui.getPref = ()=>["b","missing","a"];
  assert.deepEqual(Array.from(ui.comparisonRuns(),r=>r.id),["b","a"]);
});

test("compare distinguishes nested keys, literal dots, nulls and types",()=>{
  const fields = ui.configFields({"a.b":3,a:{b:"3"},c:null,d:[3]});
  assert.equal(fields.get("a.b"),'"3"');
  assert.equal(fields.get("a\\.b"),"3");
  assert.equal(fields.get("c"),"null");
  assert.equal(fields.get("d"),"[3]");
  assert(!fields.has("absent"));
});

test("compare takes the final logged step and both extrema without smoothing",()=>{
  const map = ui.comparisonMetrics({series:{loss:[[8,1],[1,4],[5,-2],[10,NaN]],empty:[]}});
  assert.deepEqual([...map.get("loss")],[1,-2,4]);
  assert(!map.has("empty"));
});

test("comparison exports escape special characters in all formats",()=>{
  const rows = [["Field","=cmd"],["a_b|c","run, 1"]];
  assert.match(ui.comparisonFile(rows,"csv"),/"'=cmd"/);
  assert.ok(ui.comparisonFile(rows,"md").includes("a_b\\|c"));
  assert.ok(ui.comparisonFile(rows,"tex").includes("a\\_b"));
});
