"use strict";

// Original swatches remain stable keys for saved run and per-chart settings.
// Each pair contains the stroke on a light background, then on a dark one.
const curveShades = new Map([
  ["#8072ed", ["#6549cf", "#b4a1ff"]],
  ["#eb7940", ["#bf5016", "#ffab70"]],
  ["#23988e", ["#087c78", "#56d3cd"]],
  ["#e76097", ["#bb3774", "#ff91c0"]],
  ["#4ba8d0", ["#0877ac", "#77d4ff"]],
  ["#d3a120", ["#976400", "#ffd165"]],
  ["#b86bbf", ["#9942ac", "#e69df5"]],
  ["#9cbf4c", ["#5c7a18", "#bde574"]],
  ["#3679e2", ["#285ac8", "#8bafff"]],
  ["#e45050", ["#cc383d", "#ff878a"]],
  ["#1bb993", ["#087b49", "#65df9e"]],
  ["#8592a6", ["#586a80", "#c0cce0"]]
]);
const curveColors = [...curveShades.keys()];
const palette = curveColors.slice(0, 8);

function curveColor(key, theme = document.documentElement.dataset.theme) {
  const pair = curveShades.get(key);
  if (pair) return pair[theme === "dark" ? 1 : 0];
  // A custom swatch may have the exact same hex value as a preset key.
  return key?.replace(/^custom:/, "");
}

function swatchRGB(hex) { return hex.slice(1).match(/../g).map(pair => parseInt(pair,16)); }
// Red-mean distance gives green differences more weight than red or blue.
function swatchDistance([r,g,b], [x,y,z]) {
  const mean = (r+x)/512;
  return (2+mean)*(r-x)**2 + 4*(g-y)**2 + (3-mean)*(b-z)**2;
}

// Keep the minimum separation across both themes, regardless of the current theme.
function assignRunColors(runs, colors, defaults) {
  const pending = runs.filter(run => !colors.has(run.id));
  if (!pending.length) return false;
  pending.sort((a,b) => a.created-b.created || a.id.localeCompare(b.id));
  const choices = curveColors.map(key => ({key, count:0, gap:Infinity,
    shades:curveShades.get(key).map(swatchRGB)}));
  const seen = new Set();
  function include(key) {
    const choice = choices.find(item => item.key === key);
    if (choice) choice.count++;
    if (seen.has(key)) return;
    seen.add(key);
    const light = swatchRGB(curveColor(key,"light")), dark = swatchRGB(curveColor(key,"dark"));
    for (const item of choices) {
      item.gap = Math.min(item.gap, swatchDistance(item.shades[0],light), swatchDistance(item.shades[1],dark));
    }
  }
  // Archived runs retain their colors without consuming a slot in the live palette.
  for (const {id} of runs) if (colors.has(id)) include(colors.get(id));
  for (const {id} of pending) {
    const best = choices.reduce((a,b) => b.count < a.count ||
      (b.count === a.count && b.gap > a.gap) ? b : a);
    colors.set(id,best.key);
    defaults.set(id,best.key);
    include(best.key);
  }
  return true;
}

function syncRunColors(runs) {
  if (runs.every(r => state.colors.has(r.id))) return;
  // Read current preferences again before adding runs from another tab.
  const defaults = new Map(getPref("autoColors", []));
  const colors = new Map([...defaults, ...getPref("colors", [])]);
  if (assignRunColors(runs,colors,defaults)) setPref("autoColors",[...defaults]);
  state.colors = colors;
}

// Place similar swatches together without changing the run order in the menu.
function scopeGradient(keys, theme) {
  const colors = keys.map(key => curveColor(key,theme)).filter(Boolean);
  if (colors.length < 2) return colors[0] || "transparent";
  const remaining = [...new Set(colors)].sort().map(color => ({color, rgb:swatchRGB(color)}));
  const ordered = [remaining.pop()];
  while (remaining.length) {
    let best = Infinity, index, front;
    for (const [i,item] of remaining.entries()) {
      const left = swatchDistance(item.rgb,ordered[0].rgb);
      const right = swatchDistance(item.rgb,ordered.at(-1).rgb);
      if (Math.min(left,right) < best) {
        best = Math.min(left,right);
        index = i;
        front = left < right;
      }
    }
    const [next] = remaining.splice(index,1);
    if (front) ordered.unshift(next);
    else ordered.push(next);
  }
  // Give each run equal space, with a solid center and blended edges.
  const counts = new Map();
  for (const c of colors) counts.set(c,(counts.get(c) || 0)+1);
  let pos = 0;
  const stops = ordered.map(({color}) => {
    const start = pos;
    pos += counts.get(color);
    const pct = n => (100*n/colors.length).toFixed(2) + "%";
    return color + " " + pct(start+.32) + " " + pct(pos-.32);
  });
  return "linear-gradient(90deg in oklab, " + stops.join(", ") + ")";
}

function setCurveColor(node, key) {
  node.style.setProperty("--curve-light", curveColor(key, "light") || "");
  node.style.setProperty("--curve-dark", curveColor(key, "dark") || "");
}

// Each icon preset has a darker tint for light surfaces and a brighter tint for gray surfaces.
const iconColors = [
  ["#2469c7","#86bdff"], ["#087c79","#58d4ca"], ["#7552c9","#b59aff"],
  ["#b83269","#ff8fbb"], ["#bf5014","#ffab74"], ["#956600","#ffd06a"]
];

function setIconColors(index) {
  const root = document.documentElement;
  const colors = iconColors[index];
  root.toggleAttribute("data-accent", Boolean(colors));
  if (colors) {
    root.style.setProperty("--icon-light", colors[0]);
    root.style.setProperty("--icon-dark", colors[1]);
  } else {
    root.style.removeProperty("--icon-light");
    root.style.removeProperty("--icon-dark");
  }
}

function openPalette(anchor, title, choices, selected, resetText, commit, custom = false) {
  const dialog = $("color-picker"), reset = $("color-reset");
  const choose = value => {
    dialog.close();
    commit(value);
  };
  $("color-title").textContent = title;
  $("color-options").replaceChildren(...choices.map(key => {
    const color = custom ? curveColor(key) : key;
    const option = el("button", "color-option");
    option.type = "button";
    option.title = color;
    option.setAttribute("aria-label", color);
    option.setAttribute("aria-pressed", key === selected);
    option.style.setProperty("--swatch", color);
    if (key === selected) option.append(icon("check"));
    option.onclick = () => choose(key);
    return option;
  }));
  reset.textContent = resetText;
  reset.onclick = () => choose(null);
  $("custom-color").hidden = !custom;
  const input = $("custom-color").querySelector("input");
  if (custom) input.value = curveColor(selected);
  input.onchange = () => choose("custom:" + input.value);
  dialog.onclick = e => {
    const rect = dialog.getBoundingClientRect();
    if (e.target === dialog && (e.clientX < rect.left || e.clientX > rect.right ||
        e.clientY < rect.top || e.clientY > rect.bottom)) dialog.close();
  };
  const rect = anchor.getBoundingClientRect();
  dialog.showModal();
  const left = rect.left + rect.width / 2 - dialog.offsetWidth / 2;
  const below = rect.bottom + 8;
  const top = below + dialog.offsetHeight <= innerHeight - 8 ? below : rect.top - dialog.offsetHeight - 8;
  dialog.style.left = Math.max(8, Math.min(innerWidth - dialog.offsetWidth - 8, left)) + "px";
  dialog.style.top = Math.max(8, top) + "px";
}

function bindColorControls() {
  const key = "runatlas:icon-colors";
  let index = Number(localStorage.getItem(key) ?? -1);
  setIconColors(index);
  $("icon-colors").onclick = e => {
    const dark = document.documentElement.dataset.theme === "dark";
    const choices = iconColors.map(colors => colors[dark ? 1 : 0]);
    openPalette(e.currentTarget, tr("iconColors"), choices, choices[index], tr("defaultColor"), color => {
      index = choices.indexOf(color);
      setIconColors(index);
      localStorage.setItem(key, String(index));
    });
  };
  $("active-color").onclick = e => editRunColor(e.currentTarget, state.focus);
}

function editRunColor(anchor, id) {
  openPalette(anchor, tr("runColor"), curveColors, state.colors.get(id), tr("defaultColor"), color => {
    const overrides = new Map(getPref("colors", []));
    if (color) overrides.set(id,color);
    else overrides.delete(id);
    setPref("colors",[...overrides]);
    state.colors = new Map([...getPref("autoColors", []), ...overrides]);
    syncRunColors(state.runs);
    showRuns();
    if (state.tab === "logs" || state.tab === "files") syncHeader();
    else render();
  }, true);
}
