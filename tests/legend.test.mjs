import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createContext, runInContext} from "node:vm";

const ui = createContext({});
runInContext(readFileSync(new URL("../src/runatlas/web/chart.js", import.meta.url), "utf8"), ui);

test("legends keep every label at the one- and two-row boundaries", () => {
  const widths = [50,50,50,50,50];
  const layout = available => ({...ui.legendLayout(widths,available,10,30)});
  assert.deepEqual(layout(290),{count:5,width:290});
  assert.deepEqual(layout(230),{count:5,width:170}); // 3 + 2, not 4 + 1
  assert.deepEqual(layout(170),{count:5,width:170});
  assert.deepEqual(layout(169),{count:4,width:150}); // 2 + (2 and the badge)
  assert.deepEqual(layout(110),{count:3,width:110});
  assert.deepEqual(layout(64),{count:1,width:50});
});

test("uneven labels leave room for the counter without folding any extra runs", () => {
  const widths = [34,104,63,26,60,132,87,57,29,51];
  // Independently enumerate every possible break and prefix at each panel width.
  const fits = (items,width) => {
    const span = row => row.reduce((s,v) => s+Math.min(v,width),0) + (row.length-1)*12;
    return items.some((_,i) => span(items.slice(0,i)) <= width && span(items.slice(i)) <= width);
  };
  for (let w=82;w<850;w++) {
    const {count,width} = ui.legendLayout(widths,w,12,38);
    const shown = n => n === widths.length ? widths : [...widths.slice(0,n),38];
    assert(width <= w);
    assert(fits(shown(count),width));
    if (count < widths.length) assert(!fits(shown(count+1),w));
  }
});
