import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createContext,runInContext} from "node:vm";

const ui = createContext({location:{origin:"http://localhost:5093"}});
for (const file of ["overview","projects"]) {
  runInContext(readFileSync(new URL("../src/runatlas/web/" + file + ".js",import.meta.url),"utf8"),ui);
}
const source = readFileSync(new URL("../src/runatlas/web/app.js",import.meta.url),"utf8");
runInContext(source.slice(source.indexOf("function readRoute()"),source.indexOf("let route =")),ui);

test("project links and run overview URLs have separate routes", () => {
  for (const [hash,project,tab,id] of [
    ["","","projects",""],["#/projects","","projects",""],["#/projects/overview","projects","project",""],
    ["#/robot/overview","robot","project",""],["#/robot/workspace","robot","workspace",""],
    ["#/robot/table","robot","table",""],["#/robot/runs/one/overview","robot","overview","one"],
    ["#/robot/runs/two/logs","robot","logs","two"]
  ]) {
    ui.location.hash = hash;
    assert.deepEqual({...ui.readRoute()},{project,tab,id});
  }
  assert.match(ui.projectSnippet("robot-01"),/project="robot-01"/);
});

test("catalog filters and recent runs stay scoped, even for matching run IDs", () => {
  const projects = [
    {id:"a",name:"Alpha",description:"vision",starred:true,count:2,created:1,updated:5,running:0,
     recent:[{id:"one",updated:5},{id:"two",updated:1}]},
    {id:"b",name:"Beta",description:"robot",starred:false,count:3,created:2,updated:4,running:2,
     recent:[{id:"one",updated:4},{id:"two",updated:3},{id:"three",updated:2}]},
    {id:"c",name:"Empty",description:"",starred:false,count:0,created:6,updated:null,running:0,recent:[]}
  ];
  const ids = (scope,query,sort) => ui.projectList(projects,scope,query,sort).map(p => p.id).join("");
  assert.equal(ids("all","","active"),"cab");
  assert.equal(ids("all","","count"),"bac");
  assert.equal(ids("all","VisiOn","name"),"a");
  assert.equal(ids("starred","","active"),"a");
  assert.equal(ids("running","","name"),"b");
  assert.equal(ui.recentProjectRuns(projects).map(r => r.project.id).join(""),"abbba");
});

test("project timing excludes missing history and counts authors once", () => {
  const stats = ui.projectStats([{metadata:{author:"abc",tracked_seconds:90},status:"finished"},
    {metadata:{author:"abc",tracked_seconds:5,active_since:100},status:"running"},
    {metadata:{},status:"failed"}],110);
  assert.equal(stats.measured,2);
  assert.equal(stats.seconds,105);
  assert.equal(stats.authors.length,1);
  assert.deepEqual({...stats.counts},{running:1,finished:1,failed:1,stopped:0});
});

test("workspace and individual run navigation have distinct destinations", () => {
  const html=readFileSync(new URL("../src/runatlas/web/index.html",import.meta.url),"utf8");
  const rail=html.match(/<nav id="rail"[^>]*>([\s\S]*?)<\/nav>/)[1];
  const tabs=level=>Array.from(rail.matchAll(new RegExp('data-'+level+'-tab="(\\w+)"','g')),m=>m[1]);
  assert.deepEqual(tabs("project"),["project","workspace","table","compare","statistics"]);
  assert.deepEqual(tabs("run"),["overview","charts","gpu","logs","files","media"]);
  assert.equal(rail.includes('id="project-overview"'),false);
  assert.match(rail,/aria-controls="about-dialog"/);
});

test("About keeps the experiment open when visiting project resources", () => {
  const html=readFileSync(new URL("../src/runatlas/web/index.html",import.meta.url),"utf8");
  const about=html.match(/<dialog id="about-dialog"[^>]*>([\s\S]*?)<\/dialog>/)[1];
  const links=Array.from(about.matchAll(/<a href="([^"]+)"[^>]*>/g));
  const urls=links.map(m=>m[1]);
  assert.ok(urls.includes("https://github.com/bot-learner/RunAtlas"));
  assert.ok(urls.includes("https://pypi.org/project/runatlas/"));
  assert.ok(urls.includes("https://github.com/bot-learner/RunAtlas/issues"));
  assert.ok(urls.includes("https://github.com/bot-learner/RunAtlas/discussions"));
  for (const [link] of links) {
    assert.match(link,/target="_blank"/);
    assert.match(link,/rel="noopener noreferrer"/);
  }
});

test("run navigation keeps the original entry, including the view restored on return", () => {
  const state = {tab:"table",focus:"",runPage:2,zoom:new Map()};
  const history = {state:null,replaceState(value){this.state=value;},pushState(value){this.state=value;}};
  const page = createContext({state, history, location:{hash:"#/robot/table"}, window:{scrollY:150},
    document:{querySelector:()=>({scrollTop:45})}, $:id=>({value:id,scrollLeft:170})});
  runInContext(source.slice(source.indexOf("function readRoute()"),source.indexOf("function openRecentRun(")),page);
  const origin = page.runEntry();
  assert.equal(history.state.view.page,2);
  assert.equal(history.state.view.query,"find-run");
  assert.equal(history.state.view.y,150);
  assert.deepEqual({...origin},{tab:"table",depth:1});
  Object.assign(state,{project:"robot",tab:"charts",focus:"one"});
  page.writeRoute(origin);
  assert.deepEqual({...page.runEntry()},{tab:"table",depth:2});
  history.state = null;
  assert.equal(page.runEntry(),null);
});

test("back to a cached workspace restores the view before the project request completes", async () => {
  const run = {id:"one"};
  const state = {project:"p",tab:"charts",focus:"one",runs:[run],generation:0,data:new Map([["one",{}]])};
  const view = {tab:"workspace",page:2,query:"base",metric:"loss",zoom:[["loss",{xMin:20}]],y:480,x:0,list:42};
  const nodes = {"find-run":{},"find-metric":{},content:{}}, list = {}, events = [];
  let finish;
  const page = createContext({state,history:{state:{view}},location:{hash:"#/p/workspace"},
    $:id=>nodes[id],document:{querySelector:()=>list},visibleRun:()=>true,
    window:{scrollTo:(_,y)=>events.push(y)},showRuns:()=>events.push("runs"),render:()=>events.push(state.tab),
    apiResponse:()=>new Promise(resolve=>{events.push("request");finish=resolve;})});
  runInContext(source.slice(source.indexOf("function readRoute()"),source.indexOf("function writeRoute(")),page);
  runInContext(source.slice(source.indexOf("let syncing ="),source.indexOf("function matchesRun(")),page);
  const pending = page.refresh(true);
  assert.deepEqual(events,["runs","workspace",480,"request"]);
  assert.equal(state.focus,"");
  assert.equal(state.runPage,2);
  assert.equal(list.scrollTop,42);
  assert.equal(nodes["find-run"].value,"base");
  assert.equal(nodes["find-metric"].value,"loss");
  assert.equal(state.zoom.get("loss").xMin,20);
  state.generation++; // Another navigation supersedes the in-flight response.
  finish({json:async()=>[]});
  await pending;
  assert.equal(events.length,4);
});

test("cold, cross-project and table returns skip the workspace shortcut", () => {
  const state = {project:"p",focus:"one",runs:[{id:"one"},{id:"two"}],data:new Map([["one",{}]])};
  for (const hash of ["#/p/workspace","#/other/workspace","#/p/table"]) {
    const page = createContext({state,location:{hash},visibleRun:()=>true});
    runInContext(source.slice(source.indexOf("function readRoute()"),source.indexOf("function writeRoute(")),page);
    assert.equal(page.restoreCachedWorkspace(null),false);
    assert.equal(state.focus,"one");
  }
});

test("onboarding commands use the local package and project-specific examples", () => {
  ui.URL = URL;
  const cmd = ui.installCommand("http://127.0.0.1:5093");
  assert.match(cmd,/no_proxy=127\.0\.0\.1 python -m pip install/);
  assert.match(cmd,/--no-index --find-links http:\/\/127\.0\.0\.1:5093\/sdk\/ runatlas/);
  assert.doesNotMatch(ui.installCommand("https://atlas.example.org"),/no_proxy=/);
  for (const framework of ["python","torch","keras","trainer"]) {
    const code = ui.projectSnippet("existing-project",framework);
    assert.match(code,/project="existing-project"/);
    assert.doesNotMatch(code,/localhost|RUNATLAS_TOKEN/);
    assert.match(code,/\.log\(/);
  }
});

test("project name links open the workspace and preserve explicit destinations", () => {
  const project = {id:"robot"};
  ui.el = () => ({});
  try {
    assert.equal(ui.projectLink(project,"Robot").href,"#/robot/workspace");
    assert.equal(ui.projectLink(project,"Runs","table").href,"#/robot/table");
    assert.equal(ui.projectLink(project,"Overview","overview").href,"#/robot/overview");
  } finally {
    delete ui.el;
  }
});
