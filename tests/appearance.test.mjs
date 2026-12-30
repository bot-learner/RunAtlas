import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createContext, runInContext} from "node:vm";

const source = name => readFileSync(new URL("../src/runatlas/web/" + name, import.meta.url), "utf8");
const ui = createContext({
  document:{documentElement:{dataset:{}}},
  navigator:{languages:["ja-JP"]},
  localStorage:{getItem:key => key === "runatlas:theme" ? "dark" : null}
});
runInContext(source("i18n.js"),ui);
runInContext(source("theme.js"),ui);
runInContext(source("colors.js"),ui);
const {languages,messages} = runInContext("({languages,messages})",ui);

test("motion preferences persist and the system can still suppress animation", () => {
  for (const saved of [null,"unknown","standard","enhanced","reduced"]) {
    const root = {dataset:{}};
    let systemReduce = false;
    const ctx = createContext({
      document:{documentElement:root},
      localStorage:{getItem:key => key === "runatlas:motion" ? saved : null},
      matchMedia:() => ({matches:systemReduce})
    });
    runInContext(source("theme.js"),ctx);
    assert.equal(root.dataset.motion,["enhanced","reduced"].includes(saved) ? saved : "standard");
    assert.equal(ctx.reducedMotion(),saved === "reduced");
    assert.equal(ctx.motionDuration(100),saved === "enhanced" ? 125 : 100);
    systemReduce = true;
    assert.equal(ctx.reducedMotion(),true);
  }
});

function luminance(hex) {
  return hex.slice(1).match(/../g).reduce((sum, byte, i) => {
    const v = parseInt(byte,16) / 255;
    const linear = v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
    return sum + [.2126,.7152,.0722][i] * linear;
  },0);
}

test("every preset is darker on white and lighter on gray, with distinct strokes on both", () => {
  const keys = runInContext("curveColors",ui);
  assert.equal(keys.length,12);
  const surfaces = [...source("style.css").matchAll(/--surface:(#[a-f0-9]+);/g)].map(m => m[1]);
  assert.equal(surfaces.length,2);
  const [white,gray] = surfaces.map(s => luminance(s === "#fff" ? "#ffffff" : s));
  for (const key of keys) {
    const darkStroke = luminance(ui.curveColor(key,"light"));
    const lightStroke = luminance(ui.curveColor(key,"dark"));
    assert.ok(darkStroke < luminance(key) && luminance(key) < lightStroke, key);
    assert.ok((white + .05) / (darkStroke + .05) >= 4.5, key);
    assert.ok((lightStroke + .05) / (gray + .05) >= 4.5, key);
  }
  for (const theme of ["light","dark"]) {
    assert.equal(new Set(keys.map(key => ui.curveColor(key,theme))).size,keys.length);
  }
});

test("custom hex colors stay fixed, even if the value matches a legacy preset", () => {
  for (const theme of ["light","dark"]) {
    assert.equal(ui.curveColor("#ecaef0",theme),"#ecaef0");
    assert.equal(ui.curveColor("custom:#8072ed",theme),"#8072ed");
    assert.notEqual(ui.curveColor("#8072ed",theme),"#8072ed");
  }
});

test("first visit uses English regardless of browser locale and later visits honor saved choices", () => {
  assert.equal(ui.tr("workspace"),"Workspace");
  for (const saved of [null,"unknown",...languages]) {
    const page = createContext({
      navigator:{languages:["zh-Hant-HK"]},
      localStorage:{getItem:key => key === "runatlas:language" ? saved : null}
    });
    runInContext(source("i18n.js"),page);
    assert.equal(runInContext("locale",page),languages.includes(saved) ? saved : "en");
    if (saved === "ja") assert.equal(page.tr("shown",{n:3}),"（3 件を表示）");
  }
});

test("all languages have complete messages and use the same placeholders", () => {
  const params = s => (s.match(/\{\w+\}/g) || []).sort();
  for (const [key,row] of Object.entries(messages)) {
    assert.equal(row.length,languages.length,key);
    for (const text of row) {
      assert.ok(text.trim(),key);
      assert.deepEqual(params(text),params(row[0]),key);
    }
  }
  const html = source("index.html");
  for (const code of languages) assert.ok(html.includes('value="' + code + '"'),code);
  for (const [,key] of html.matchAll(/data-(?:i18n|aria|placeholder|tip)="(\w+)"/g)) {
    assert.ok(Object.hasOwn(messages,key),key);
  }
  for (const file of ["accounts","app","projects","run","gpu","chart","chart-export","panel","colors","controls","export","layout","overview","run-list","calculation","hidden-panels","trash"]) {
    for (const [,key] of source(file+".js").matchAll(/\btr\("(\w+)"/g)) {
      assert.ok(Object.hasOwn(messages,key),file + " " + key);
    }
  }
});

test("dark preference is applied before the first render and the circle covers all corners", () => {
  assert.equal(ui.document.documentElement.dataset.theme,"dark");
  const page = source("index.html");
  assert.ok(page.indexOf('src="/theme.js"') < page.indexOf('rel="stylesheet"'));
  for (const [width,height,left,top] of [[1440,900,1360,12],[390,844,330,9],[1024,730,20,660]]) {
    const {x,y,radius} = ui.revealCircle({left,top,width:30,height:32},width,height);
    assert.equal(x,left+15);
    assert.equal(y,top+16);
    for (const dx of [x,width-x]) for (const dy of [y,height-y]) {
      assert.ok(radius>=Math.hypot(dx,dy));
    }
  }
});

test("light mode retracts the old dark layer from bottom left to top right", () => {
  for (const [width,height] of [[1440,900],[390,844],[2560,1080]]) {
    const {x,y,radius} = ui.revealCircle({left:20,top:10,width:30,height:30},width,height,"light");
    assert.equal(x,width);
    assert.equal(y,0);
    assert.equal(radius,Math.ceil(Math.hypot(width,height)));
  }
});

test("the static soft edge clears the corners without zooming the page", () => {
  const button = {left:290,top:8,width:32,height:32};
  for (const [w,h] of [[390,844],[1440,896],[3840,2160]]) {
    for (const theme of ["light","dark"]) {
      const circle = ui.revealCircle(button,w,h,theme);
      const {mask,page} = ui.revealFrames(circle);
      const scale = frame => Number(frame.transform.match(/scale\(([^)]+)\)/)[1]);
      assert.equal(mask[0].offset,0);
      assert.equal(mask.at(-1).offset,1);
      assert.ok(scale(mask.at(-1))*192*.9 >= circle.radius);
      for (let i=1;i<mask.length;i++) {
        assert.equal(mask[i].offset,page[i].offset);
        assert.ok(mask[i].offset>mask[i-1].offset);
        const outer = (scale(mask[i])+scale(mask[i-1]))/2;
        const inner = (scale(page[i])+scale(page[i-1]))/2;
        assert.ok(Math.abs(outer * inner - 1) * outer * 192 < .2);
      }
    }
  }
  assert.doesNotMatch(source("style.css"), /mask-(size|position):/);
});

test("small CPUs, low memory and large physical displays use the lighter sweep", () => {
  assert.equal(ui.lightweightTheme(4,8,1920*1080),true);
  assert.equal(ui.lightweightTheme(8,4,1280*720),true);
  assert.equal(ui.lightweightTheme(8,8,3840*2160),true);
  assert.equal(ui.lightweightTheme(8,undefined,1536*864),false);
});

test("panel gradient clusters close shades and follows actual theme colors", () => {
  const colors = ["#ff0000","#0000ff","#fe0000","#0000fe"];
  const fill = ui.scopeGradient(colors,"light");
  assert.match(fill.match(/#\w{6}/g).map(hex=>hex[1]).join(""),/^(ff00|00ff)$/);
  assert.equal(ui.scopeGradient(["#8072ed"],"dark"),"#b4a1ff");
  assert.match(ui.scopeGradient(["#8072ed","#23988e"],"light"),/#6549cf/);
  assert.match(ui.scopeGradient(["#8072ed","#23988e"],"dark"),/#56d3cd/);
});

test("run colors persist across reload, reordering, additions and manual resets", () => {
  const prefs = new Map([["colors",[["legacy","custom:#123456"]]]]);
  const runs = ["legacy","a","b"].map((id,created)=>({id,created}));
  const state = {runs,colors:new Map()};
  let choose;
  const ctx = createContext({state, getPref:(k,d)=>prefs.get(k) ?? d,
    setPref:(k,v)=>prefs.set(k,v),showRuns(){},render(){},tr:k=>k});
  runInContext(source("colors.js"),ctx);
  ctx.openPalette = (...args)=>{ choose=args[5]; };
  ctx.syncRunColors(runs);
  assert.equal(state.colors.get("legacy"),"custom:#123456");
  const original = state.colors.get("a");
  ctx.editRunColor(null,"a");
  choose("custom:#000000");
  state.colors.clear();
  runs.unshift({id:"new",created:4});
  ctx.syncRunColors(runs);
  assert.equal(state.colors.get("a"),"custom:#000000");
  assert.equal(state.colors.get("legacy"),"custom:#123456");
  const added = state.colors.get("new");
  ctx.editRunColor(null,"a");
  choose(null);
  assert.equal(state.colors.get("a"),original);
  assert.equal(state.colors.get("new"),added);
});

test("automatic colors maximize separation across themes and balance reused presets", () => {
  const runs = Array.from({length:24},(_,created)=>({id:String(created),created}));
  const colors = new Map();
  ui.assignRunColors(runs.slice().reverse(),colors,new Map());
  const keys = runInContext("curveColors",ui);
  const distance = (a,b) => Math.min(...["light","dark"].map(theme =>
    ui.swatchDistance(ui.swatchRGB(ui.curveColor(a,theme)),ui.swatchRGB(ui.curveColor(b,theme)))));
  assert.equal(distance(colors.get("0"),colors.get("1")),Math.max(...keys.map(k=>distance(colors.get("0"),k))));
  assert.equal(new Set([...colors.values()].slice(0,12)).size,12);
  for (const key of keys) assert.equal([...colors.values()].filter(c=>c===key).length,2);
});
