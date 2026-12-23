import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createContext, runInContext} from "node:vm";

const ui = createContext({
  Blob, tr:k=>k, curveColor:key=>key,
  getComputedStyle:()=>({getPropertyValue:()=>"#fff"}),
  document:{createElement:()=>({getContext:()=>({measureText:s=>({width:s.length*8})})})}
});
for (const file of ["axes","chart","chart-export"]) {
  runInContext(readFileSync(new URL("../src/runatlas/web/"+file+".js",import.meta.url),"utf8"),ui);
}

test("image downloads keep readable names but never include directory separators",()=>{
  assert.equal(ui.chartFilename("train/loss:模型","svg"),"train_loss_模型.svg");
  assert.equal(ui.chartFilename("...","pdf"),"chart.pdf");
  assert.equal(ui.chartFilename("x\\y?","jpg"),"x_y_.jpg");
});

test("zoomed exported traces keep both boundary neighbours and the active smoothing",()=>{
  const domain = {xMin:12,xMax:18,yMin:0,yMax:5};
  const data = [0,10,20,30].map(x=>({x,avg:2,value:4}));
  const run = {id:"id1",name:"run",color:"#112233",label:"EMA",data};
  const fig = ui.chartFigure("loss",{domain,zoom:domain,series:[{...run,original:true}]},"relative");
  const [raw,avg] = fig.traces;
  assert.equal(raw.points.length,2);
  assert.ok(raw.points[0][0]<fig.area.x && raw.points[1][0]>fig.area.x+fig.area.width);
  assert.ok(raw.points[0][1]<avg.points[0][1]);
  assert.ok(raw.alpha<avg.alpha);
  assert.ok(fig.text.some(t=>t.value==="relative"));
  assert.ok(fig.text.some(t=>t.value.includes("X 12")));
  assert.ok(fig.text.some(t=>t.value.includes("run · EMA")));
  assert.deepEqual(ui.chartFigure("loss",{domain,zoom:domain,series:[run]}).traces,fig.traces.slice(1));
  assert.equal(ui.traceWindow(data,31,32),null);
});

test("exports stack recent runs above older runs and retain the original legend",()=>{
  const domain = {xMin:0,xMax:10,yMin:0,yMax:5};
  const data = [0,10].map(x=>({x,avg:2,value:4}));
  const series = [
    {name:"new",color:"#ee1122",startedAt:20,created:30},
    {name:"old",color:"#330077",startedAt:10,created:40}
  ].map(run=>({...run,id:run.name,original:true,label:"EMA",data}));
  const fig = ui.chartFigure("loss",{domain,series});
  assert.deepEqual(Array.from(fig.traces,line=>line.ink),["#330077","#ee1122","#330077","#ee1122"]);
  assert.deepEqual(Array.from(fig.guides.slice(0,2),g=>g.ink),["#ee1122","#330077"]);
});

test("PDF cross-reference offsets use bytes for binary objects",async ()=>{
  const pdf = ui.pdfDocument(["<< /Type /Catalog >>",new Blob([new Uint8Array([0,255,3])]),"end"]);
  assert.equal(pdf.type,"application/pdf");
  const text = Buffer.from(await pdf.arrayBuffer()).toString("latin1");
  const offset = Number(text.match(/startxref\n(\d+)/)[1]);
  const entries = text.slice(offset).split("\n");
  assert.equal(entries[0],"xref");
  assert.equal(entries[1],"0 4");
  for (let i=1;i<=3;i++) assert.ok(text.startsWith(i+" 0 obj",Number(entries[i+2].slice(0,10))));
});

test("breaks respect all visible samples and preserve step coordinates in both directions",()=>{
  const cluster = start=>({points:Array.from({length:10},(_,j)=>[start+j,1])});
  const lines = [cluster(1717),cluster(3665)];
  const gaps = axes=>ui.axisGaps(lines,axes,1717,3674);
  assert.equal(JSON.stringify(gaps({})),"[[1726,3665]]");
  assert.equal(gaps({breakMode:"off"}).length,0);
  const manual = {breakMode:"manual",gapStart:1800,gapEnd:3500};
  assert.equal(gaps(manual).length,1);
  const scale = ui.horizontalScale(1717,3674,40,290,gaps({}));
  for (const {points} of lines) for (const [x] of points) {
    assert.ok(Math.abs(scale.fromX(scale.px(x))-x)<1e-8);
  }
  assert.ok(scale.crosses(1726,3665));
  assert.equal(scale.ticks(3,true).join(","),"1717,1726,3665,3674");
  lines.push({points:[[2500,1]]});
  assert.equal(gaps(manual).length,0);
  assert.ok(gaps({}).every(([a,b])=>2500<=a || 2500>=b));
  assert.equal(ui.axisGaps(lines.map(l=>({...l,relative:true})),{},0,9).length,0);
});

test("an exported discontinuous trace has a break label and no connecting stroke",()=>{
  const domain={xMin:0,xMax:109,yMin:0,yMax:2};
  const data=[0,9,100,109].map(x=>({x,value:1,avg:1}));
  const series=[{id:"a",name:"a",color:"#111111",data}];
  const fig=ui.chartFigure("loss",{domain,series,gaps:[[9,100]]},"Step");
  assert.equal(fig.traces.length,2);
  assert.ok(fig.text.some(t=>t.value==="//"));
});

test("exports use the same curve width and separate raw opacity as the canvas",()=>{
  const domain = {xMin:0,xMax:10,yMin:0,yMax:5};
  const data = [0,10].map(x=>({x,avg:2,value:4}));
  const stroke = {width:3.5,opacity:65,rawOpacity:8};
  const run = {id:"r",name:"run",color:"#112233",label:"EMA",data,stroke,original:true};
  const [raw,avg] = ui.chartFigure("loss",{domain,series:[run]}).traces;
  assert.equal(raw.alpha,.08);
  assert.equal(avg.alpha,.65);
  assert.equal(avg.width,3.5);
});

test("paper export uses physical sizing and keeps the next ordinary export unchanged",()=>{
  const domain={xMin:0,xMax:12,yMin:0,yMax:4};
  const run={id:"r",name:"A (v1)",color:"#abcd12",data:[{x:1,avg:1,value:2}],label:"Raw"};
  const snapshot={domain,series:[run]};
  const fig=ui.chartFigure("Title",snapshot,"Step",{mm:85,pt:9,weight:1.5,legend:"bottom"});
  assert.equal(fig.background,"#ffffff");
  assert.equal(fig.width,85*144/25.4);
  assert.equal(fig.traces[0].width,3);
  assert.ok(fig.text.some(t=>t.value===run.name && t.y>fig.area.y+fig.area.height && t.size===18));
  assert.ok(ui.paperLabels(fig).includes("A \\(v1\\)"));
  const normal=ui.chartFigure("Title",snapshot,"Step");
  assert.equal(normal.width,960);
  assert.equal(normal.traces[0].ink,run.color);
});
