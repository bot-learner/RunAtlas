import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createContext,runInContext} from "node:vm";

const ui = createContext({previewTypes:new Map([["jpg","image/jpeg"],["mp4","video/mp4"]])});
for (const name of ["axes","statistics","history","chart"]) {
  runInContext(readFileSync(new URL("../src/runatlas/web/"+name+".js",import.meta.url),"utf8"),ui);
}
const plain = value => JSON.parse(JSON.stringify(value));

test("custom X joins by preceding step, not row index or future value",()=>{
  const y = [[1,1],[2,10],[3,20],[7,30],[8,40]], x = [[2,.25],[6,.5],[8,.75]];
  const result = ui.projectX(y,x);
  assert.deepEqual(plain(result),[[.25,20],[.5,30],[.75,40]]);
  assert.equal(ui.projectX(y,x),result);
  assert.equal(y.length,5);
  assert.equal(ui.projectX(y,undefined).length,0);
  assert.deepEqual(plain(ui.projectX(y,[[1,3],[3,1],[6,3]])),[[1,20],[3,40]]);
});

test("fractional x-axis zoom retains sub-step coordinates",()=>{
  const frame={top:0,bottom:100,left:0,right:100,fromX:x=>x/100,fromY:y=>100-y,
    view:{xMin:0,xMax:1,yMin:0,yMax:100},continuousX:true};
  const {range}=ui.zoomRect(frame,{x:12,y:10},{x:35,y:70});
  assert.equal(range.xMin,.12);
  assert.equal(range.xMax,.35);
});

test("seed groups keep just the newest duplicate and isolate ungrouped runs",()=>{
  const runs = [{id:"a",name:"old",created:1,metadata:{group:"G",seed:0}},
    {id:"b",created:2,config:{group:"G",seed:0}}, {id:"c",metadata:{seed:42}},
    {id:"d",name:"single"},{id:"e",name:"single"}];
  const {groups,duplicates} = ui.seedGroups(runs,new Map([["c","G"]]));
  assert.deepEqual(plain(duplicates),["old"]);
  assert.equal(groups.length,3);
  assert.equal(groups.find(g=>g.name==="G").members.size,2);
});

test("mean and bands compare exact shared samples and use Student t for three seeds",()=>{
  const series = [[[0,1],[1,1],[2,2]],[[0,2],[2,2]],[[0,3],[1,3],[2,2]]];
  const {points,band} = ui.aggregateSeeds(series,"sd");
  assert.deepEqual(plain(points),[[0,2],[2,2]]);
  assert.deepEqual(plain(band),[[0,1,3],[2,2,2]]);
  const ci = ui.aggregateSeeds(series,"ci");
  assert.ok(Math.abs(ci.band[0][2] - (2+4.302653/Math.sqrt(3)))<1e-6);
  assert.equal(ui.aggregateSeeds([series[0]],"ci").band.length,0);
  assert.equal(ui.aggregateSeeds([[],series[0]],"ci").points.length,0);
  assert.ok(Math.abs(ui.tCritical(60)-2.000298)<1e-6);
});

test("single-run LaTeX has missing intervals, escaped data and no fake zeros",()=>{
  const text=ui.latexTable([{name:"A&B_1%",metric:"val/#",final:ui.seedStats([2]),steps:[100]}]);
  assert.ok(text.includes("A\\&B\\_1\\% & val/\\# & 1 & 100 & 2 & -- & --"));
});

test("media steps sort numerically and keep only newest matching type per step",()=>{
  const files=["image/a/10.jpg","image/a/2.jpg","image/a/2.jpg","image/a/3.mp4","video/a/4.mp4"]
    .map((path,id)=>({path:"media/"+path,id,uploaded:id}));
  const groups=ui.mediaGroups(files);
  assert.deepEqual(plain(groups.get("image/a").map(f=>f.id)),[2,0]);
  assert.equal(groups.get("video/a")[0].id,4);
});

test("Statistics keeps a project-specific run selection separate from Workspace visibility",()=>{
  const runs=[{id:"a"},{id:"b"},{id:"new"}];
  assert.equal(ui.statisticsRuns(runs,null),runs);
  assert.deepEqual(ui.statisticsRuns(runs,["b","deleted"]),[runs[1]]);
  assert.deepEqual(ui.statisticsRuns(runs,["deleted"]),[]);
});

test("analysis editor lists only the selected runs' metrics and checks each axis",()=>{
  const catalog={a:["epoch","loss","time"],b:["val","train/epoch","loss"],c:["reward"]};
  const selected=new Set(["a","b"]);
  assert.deepEqual(plain(ui.analysisChoices(catalog,selected,"loss","epoch")),
    {keys:["epoch","loss","time","train/epoch","val"],value:"loss",coverage:2});
  assert.equal(ui.analysisChoices(catalog,selected,"val","metric:time").coverage,0);
  assert.equal(ui.analysisChoices(catalog,selected,"loss","metric:time").coverage,1);
  assert.equal(ui.analysisChoices(catalog,new Set(["c"]),"loss","step").value,"");
  assert.equal(ui.analysisChoices(catalog,new Set(),"loss","step").coverage,0);
});

test("adding runs never chooses a metric or assumes a default X axis",()=>{
  const catalog={a:["loss","reward"]}, selected=new Set(["a"]);
  assert.deepEqual(plain(ui.analysisChoices(catalog,selected,undefined,"")),
    {keys:["loss","reward"],value:"",coverage:0});
  assert.equal(ui.analysisChoices(catalog,selected,"","step").value,"");
  assert.equal(ui.analysisChoices(catalog,selected,"loss","").coverage,0);
});

test("new comparisons keep the original color of each group even in a different order",()=>{
  const earlier={groups:[{key:"A"},{key:"B"}]};
  const subset={groups:[{key:"B"}]};
  const latest={groups:[{key:"C"},{key:"B"}]};
  const panels=[latest,subset,earlier];
  const colors=ui.analysisColors(panels,["purple","orange","teal"]);
  assert.deepEqual(plain([...colors]),[["A","purple"],["B","orange"],["C","teal"]]);
  assert.equal(panels[0],latest);
});

test("each selected metric independently counts seeds and records the last step range",()=>{
  const group={name:"Method",members:new Map([["s1",{id:"a",name:"first"}],["s2",{id:"b",name:"second"}]])};
  ui.state={data:new Map([["a",{series:{loss:[[1,4],[2,3]],reward:[[2,8]]}}],
                         ["b",{series:{loss:[[1,2],[4,1]]}}]])};
  const loss=ui.metricSummary(group,"loss","step","sd");
  assert.deepEqual(plain(loss.points),[[1,3]]);
  assert.equal(loss.row.final.mean,2);
  assert.deepEqual(plain(loss.row.steps),[2,4]);
  const reward=ui.metricSummary(group,"reward","step","ci");
  assert.equal(reward.row.final.n,1);
  assert.deepEqual(plain(reward.missing),["second"]);
  assert.deepEqual(plain(reward.band),[]);
});
