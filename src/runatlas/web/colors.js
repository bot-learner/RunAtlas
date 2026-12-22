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
    const index = [...state.colors.keys()].indexOf(id);
    state.colors.set(id, color ?? palette[index % palette.length]);
    setPref("colors", [...state.colors]);
    showRuns();
    if (state.tab === "logs" || state.tab === "files") syncHeader();
    else render();
  }, true);
}
