import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createContext, runInContext} from "node:vm";

const source = readFileSync(new URL("../src/runatlas/web/controls.js", import.meta.url), "utf8");
function controls(overrides = {}) {
  const ui = createContext({
    localStorage:{getItem:() => null},
    state:{auto:true},
    document:{hidden:false,querySelector:() => null},
    ...overrides
  });
  ui.document.documentElement ??= {dataset:{},classList:{contains:()=>false}};
  runInContext(readFileSync(new URL("../src/runatlas/web/theme.js",import.meta.url),"utf8"),ui);
  runInContext(source, ui);
  return ui;
}

test("idle projects and historical runs do not poll for unrelated live experiments", () => {
  const {activeView} = controls();
  const view = {focus:"",project:"",projects:[{running:0},{running:2}],
    runs:[{id:"old",status:"finished"}]};
  assert.equal(activeView(view),true);
  view.project="current";
  assert.equal(activeView(view),false);
  view.runs.push({id:"new",status:"running"});
  assert.equal(activeView(view),true);
  view.focus="old";
  assert.equal(activeView(view),false);
  view.focus="new";
  assert.equal(activeView(view),true);
  view.runs[1].status="failed";
  assert.equal(activeView(view),false);
});

test("only whole seconds in the supported range are restored", () => {
  const {refreshSeconds} = controls();
  for (const value of [null, "", -5, 0, "1.5", "bad", 3601]) assert.equal(refreshSeconds(value), 5);
  for (const value of ["1", "17", "3600"]) assert.equal(refreshSeconds(value), Number(value));
});

test("a pinned run travels from its own position in each list and its neighbour yields", () => {
  const moves = [];
  const row = (id,top) => ({
    dataset:{id}, getBoundingClientRect:()=>({top,height:40}),
    querySelector:()=>({animate(){}}),
    animate:([first,last],options)=>moves.push([id,first.transform,last.transform,options.id])
  });
  let sidebar = [row("a",0),row("b",64)], table = [row("a",100),row("b",180)];
  const list = {scrollTop:48};
  const ui = controls({
    state:{runPage:1},matchMedia:()=>({matches:false}),
    document:{querySelector:()=>list,querySelectorAll:s=>s.includes("#runs") ? sidebar : table}
  });
  const play = ui.prepareRunPin({id:"b",pinned:true});
  assert.equal(ui.state.runPage,0);
  assert.equal(list.scrollTop,48);
  sidebar = [row("b",0),row("a",42)];
  table = [row("b",100),row("a",149)];
  play();
  assert.equal(list.scrollTop,0);
  assert.deepEqual(moves,[
    ["b","translateY(64px)","translateY(0)","pin-run"],
    ["a","translateY(-42px)","translateY(0)","pin-neighbour"],
    ["b","translateY(80px)","translateY(0)","pin-run"],
    ["a","translateY(-49px)","translateY(0)","pin-neighbour"]
  ]);
  moves.length = 0;
  const undo = ui.prepareRunPin({id:"b",pinned:false});
  sidebar = [row("b",64)];
  table = [];
  undo();
  assert.deepEqual(moves,[["b","translateY(-64px)","translateY(0)","pin-run"]]);
});

test("reduced motion keeps pin pagination without measuring or animating rows", () => {
  const list = {scrollTop:250};
  const ui = controls({state:{runPage:5},matchMedia:()=>({matches:true}),document:{querySelector:()=>list}});
  ui.prepareRunPin({id:"a",pinned:true})();
  assert.equal(ui.state.runPage,0);
  assert.equal(list.scrollTop,0);
});

test("automatic refresh skips inactive pages and editors until they are ready", () => {
  const ui = controls();
  assert.ok(ui.canRefresh());
  ui.document.documentElement = {classList:{contains:name => name === "revealing"}};
  assert.ok(!ui.canRefresh());
  delete ui.document.documentElement;
  ui.state.auto = false;
  assert.ok(!ui.canRefresh());
  ui.state.auto = true;
  ui.document.hidden = true;
  assert.ok(!ui.canRefresh());
  ui.document.hidden = false;
  ui.document.activeElement = {tagName:"TEXTAREA"};
  assert.ok(!ui.canRefresh());
  ui.document.activeElement = null;
  ui.document.querySelector = selectors => selectors.includes("dialog[open]") ? {} : null;
  assert.ok(!ui.canRefresh());
  // Only the live calculation editor allows polling through an open dialog.
  ui.document.querySelector = selectors => selectors.includes("dialog[open]") &&
    !selectors.includes(":not(#calc-editor)") ? {} : null;
  assert.ok(ui.canRefresh());
  ui.document.querySelector = () => null;
  assert.ok(ui.canRefresh());
});

test("manual refresh finishes the current spin and ignores duplicate clicks while busy", async () => {
  let pending, busy = false, calls = 0, revolutions;
  const spin = {currentTime:0, effect:{updateTiming:t => {revolutions = t.iterations;}}};
  const control = {
    hasAttribute:() => busy,
    setAttribute:() => {busy = true;},
    removeAttribute:() => {busy = false;},
    querySelector:() => ({animate:(_, options) => {
      spin.currentTime = 1.2 * options.duration;
      return spin;
    }})
  };
  const ui = controls({
    $:() => control, matchMedia:() => ({matches:false}),
    refresh:force => {
      assert.ok(force);
      calls++;
      return new Promise(resolve => {pending = resolve;});
    }
  });
  const first = ui.manualRefresh();
  await ui.manualRefresh();
  assert.equal(calls, 1);
  pending();
  await first;
  assert.equal(revolutions, 2);
  assert.ok(!busy);
});

test("run editor centers its field at the click and stays within the viewport", () => {
  const ui = controls({innerWidth:1000, innerHeight:600});
  const dialog = {offsetWidth:400, offsetHeight:264, style:{}};
  const field = {offsetTop:80, offsetHeight:120};
  for (const x of [26, 500, 976]) {
    for (const y of [24, 320, 572]) {
      ui.placeEditor(dialog, field, {x,y});
      const left = parseFloat(dialog.style.left), top = parseFloat(dialog.style.top);
      assert.ok(left >= 0 && left + dialog.offsetWidth <= 1000);
      assert.ok(top >= 0 && top + dialog.offsetHeight <= 600);
      assert.ok(left <= x && x <= left + dialog.offsetWidth);
      assert.ok(top <= y && y <= top + dialog.offsetHeight);
      if (y === 320) assert.equal(top + field.offsetTop + field.offsetHeight/2, y);
    }
  }
});

test("the run menu stays open on mouse release and dismisses on outside press or Escape", () => {
  let open = true;
  const menu = {matches:() => open, contains:target => target === menu, hidePopover:() => {open=false;}};
  const doc = new EventTarget();
  const ui = controls({document:doc, $:() => menu});
  ui.bindRunMenu();
  doc.dispatchEvent(new Event("pointerup"));
  doc.dispatchEvent(new Event("auxclick"));
  assert.ok(open);
  doc.dispatchEvent(new Event("pointerdown"));
  assert.ok(!open);
  open = true;
  doc.dispatchEvent(Object.assign(new Event("keydown"), {key:"Escape"}));
  assert.ok(!open);
  const html = readFileSync(new URL("../src/runatlas/web/index.html",import.meta.url),"utf8");
  assert.match(html,/id="run-menu"[^>]*popover="manual"/);
});
