import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createContext, runInContext} from "node:vm";

const source = readFileSync(new URL("../src/runatlas/web/layout.js", import.meta.url), "utf8");
const [a,b,c,d] = ["actor/loss", "actor/weight", "actor/lr", "sft/loss"];
const keys = [a,b,c,d];

function setup() {
  const prefs = new Map();
  const state = {panelOrder:[], panelGroups:new Map(), groupOrder:[], panelWidths:new Map(), pins:new Set(), folded:new Set()};
  const ui = createContext({state, render:()=>{}, setPref:(key,val)=>prefs.set(key, JSON.stringify(val))});
  ui.document={documentElement:{dataset:{}}};
  ui.localStorage={getItem:()=>null};
  runInContext(readFileSync(new URL("../src/runatlas/web/theme.js",import.meta.url),"utf8"),ui);
  runInContext(source, ui);
  const groups = (filter="") => ui.panelSections(keys, filter, state.panelOrder, state.panelGroups, state.pins, undefined, state.groupOrder);
  return {ui,state,groups,prefs};
}

test("dragging just below the header does not scroll the workspace", () => {
  const {ui} = setup();
  assert.equal(ui.dragScrollDelta(55, 800), 0);
  assert.equal(ui.dragScrollDelta(770, 800), 0);
  assert.ok(ui.dragScrollDelta(8, 800) < 0);
  assert.ok(ui.dragScrollDelta(792, 800) > 0);
  assert.equal(ui.dragScrollDelta(160,800,155),0);
  assert.ok(ui.dragScrollDelta(140,800,155)<0);
});

test("hiding the first priority metric leaves the remaining group in place without a panel", () => {
  const {ui,state} = setup();
  const hidden = new Set([a]);
  const groups = () => ui.panelSections([a,d,b], "", state.panelOrder, state.panelGroups,
    state.pins, undefined, state.groupOrder, hidden);
  assert.deepEqual([...groups().keys()],["actor","sft"]);
  assert.deepEqual([...groups().get("actor")],[b]);
  hidden.add(b);
  assert.deepEqual([...groups().keys()],["sft"]);
  hidden.clear();
  assert.deepEqual([...groups().get("actor")],[a,b]);
});

test("cross-group redraw preserves the scroll position at drop", () => {
  const {ui, groups} = setup();
  ui.window = {scrollX:0, scrollY:1700, scrollTo({top}) { this.scrollY = top; }};
  ui.render = () => { ui.window.scrollY = 0; };
  const section = {dataset:{group:"actor"}};
  const card = {dataset:{metric:a}, parentElement:{parentElement:section}};
  ui.applyPanelMove(keys, card, {target:d, group:"sft", after:false});
  assert.deepEqual([...groups().get("sft")], [a,d]);
  assert.equal(ui.window.scrollY, 1700);
});

test("moving in a filtered view retains unlisted and newly discovered metrics", () => {
  const {ui, state, groups, prefs} = setup();
  state.panelOrder = [a,"hidden",b,c];
  ui.placePanel(keys, c,a,"actor",false);
  assert.deepEqual(JSON.parse(prefs.get("panelOrder")), [c,a,"hidden",b,d]);
  assert.deepEqual([...groups("actor/l").get("actor")],[c,a]);
  assert.deepEqual([...groups().get("actor")],[c,a,b]);
  ui.placePanel(keys,c,b,"actor",true);
  assert.deepEqual([...groups().get("actor")],[a,b,c]);
});

test("moving between groups, pinning, and restoring the layout preserve metric identities", () => {
  const {ui,state,groups,prefs} = setup();
  state.folded.add("sft");
  ui.placePanel(keys, a,d,"sft",false);
  assert.ok(!state.folded.has("sft"));
  assert.deepEqual([...groups().keys()],["actor","sft"]);
  assert.deepEqual([...groups().get("sft")],[a,d]);
  state.panelGroups = new Map(JSON.parse(prefs.get("panelGroups")));
  state.panelOrder = JSON.parse(prefs.get("panelOrder"));
  assert.deepEqual([...groups().get("sft")],[a,d]);
  state.pins.add(b);
  ui.placePanel(keys, c,b,"Pinned",false);
  assert.deepEqual([...groups().get("Pinned")],[c,b]);
  ui.placePanel(keys, c,d,"sft",true);
  assert.ok(!state.pins.has(c));
  assert.deepEqual([...groups().get("sft")],[a,d,c]);
  ui.resetLayout();
  assert.deepEqual([...groups().get("actor")],[a,c]);
  assert.deepEqual([...groups().get("sft")],[d]);
  assert.deepEqual([...groups().get("Pinned")],[b]);
});

test("panel widths snap to quarters, including the gutters and the full-width limits", () => {
  const {ui} = setup();
  for (const [width,units] of [[-30,1],[241,1],[365,1],[369,2],[494,2],[747,3],[1000,4],[1400,4]]) {
    assert.equal(ui.snappedWidth(width,1000,12),units);
  }
});

test("resize animates true widths and wrapped cards, and committing the same span does not restart it", () => {
  const {ui} = setup();
  ui.matchMedia = () => ({matches:false});
  ui.innerHeight = 800;
  let span = "6";
  const moves = [];
  const animate = ([from,to]) => {
    moves.push({from,to});
    return {cancel(){}};
  };
  const card = {
    isConnected:true, animate,
    style:{getPropertyValue:()=>span, setProperty:(_, value)=>{span = value;}},
    getBoundingClientRect:()=>({top:0,left:0,width:span==="6" ? 494 : 747,height:300})
  };
  const next = {animate,getBoundingClientRect:()=>({
    left:span==="6" ? 506 : 0, top:span==="6" ? 0 : 312, width:494,height:300
  })};
  card.parentElement = {children:[card,next],parentElement:{}};
  ui.resizeGrid(card,"9");
  ui.resizeGrid(card,"9");
  assert.equal(moves.length,2);
  assert.equal(moves[0].from.width,"494px");
  assert.equal(moves[0].to.width,"747px");
  assert.equal(moves[1].from.transform,"translate(506px,-312px)");
  ui.matchMedia = () => ({matches:true});
  ui.resizeGrid(card,"6");
  assert.equal(span,"6");
  assert.equal(moves.length,2);
});

test("moving a group keeps pinned first, survives filtering, and does not reset widths or folding", () => {
  const {ui,state,prefs} = setup();
  const keys = [a,b,"critic/loss",d,"validation/score"];
  state.pins.add(b);
  state.folded.add("actor");
  state.panelWidths.set(a,3);
  ui.window = {scrollX:0,scrollY:240,scrollTo({top}){ assert.equal(top,240); }};
  ui.$ = () => ({});
  const actor = {dataset:{group:"actor"}};
  const sft = {dataset:{group:"sft"},insertAdjacentElement(pos,node){
    assert.equal(pos,"afterend");
    assert.equal(node,actor);
  }};
  ui.applyGroupMove(keys, actor, {target:sft,after:true});
  const list = (filter="") => [...ui.panelSections(keys,filter,state.panelOrder,state.panelGroups,state.pins,
    undefined,JSON.parse(prefs.get("groupOrder"))).keys()];
  assert.deepEqual(list(),["Pinned","critic","sft","actor","validation"]);
  assert.deepEqual(list("loss"),["critic","sft","actor"]);
  assert.deepEqual(JSON.parse(prefs.get("panelWidths")),[[a,3]]);
  assert.ok(state.folded.has("actor"));
  ui.resetLayout();
  assert.deepEqual(list(),["Pinned","actor","critic","sft","validation"]);
  assert.deepEqual(JSON.parse(prefs.get("panelWidths")),[]);
});

test("a chart only exposes a right resize handle and retains keyboard resizing", () => {
  const {ui,state} = setup();
  const handles = [];
  const card = {dataset:{metric:a},style:{getPropertyValue:()=>"",setProperty(){}},
    append:handle=>handles.push(handle),querySelectorAll:()=>handles};
  ui.el = () => ({dataset:{},setAttribute(name,value){ this[name] = value; }});
  ui.tr = ui.panelName = key => key;
  ui.updateLayoutReset = () => {};
  state.panelWidths.set(a,2);
  ui.setupResize(card,a);
  assert.equal(handles.length,1);
  const handle=handles[0];
  assert.equal(handle.dataset.edge,"right");
  assert.equal(handle["aria-valuetext"],"2/4");
  handle.onkeydown({key:"ArrowRight",preventDefault(){}});
  assert.equal(state.panelWidths.get(a),3);
  handle.ondblclick();
  assert.equal(state.panelWidths.has(a),false);
});
