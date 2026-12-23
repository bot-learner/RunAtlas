"use strict";

// Raw series stay indexed by logging step for expressions, CSV and replay.
const axisCache = new WeakMap();
function projectX(points, coordinates) {
  if (!points?.length || !coordinates?.length) return [];
  let byAxis = axisCache.get(points);
  if (!byAxis) axisCache.set(points, byAxis = new WeakMap());
  if (byAxis.has(coordinates)) return byAxis.get(coordinates);
  const last = new Map();
  let i = -1;
  for (const [step, value] of points) {
    while (i+1 < coordinates.length && coordinates[i+1][0] <= step) i++;
    if (i >= 0) last.set(coordinates[i][1],value);
  }
  const result = [...last].sort((a,b) => a[0]-b[0]);
  byAxis.set(coordinates,result);
  return result;
}

function coordinatesFor(runId, axis) {
  const data = state.data.get(runId)?.series;
  return axis === "epoch" ? data?.epoch ?? data?.["train/epoch"] : data?.[axis.slice(7)];
}

function xTitle(axis) {
  return axis.startsWith("metric:") ? axis.slice(7) : tr(axis);
}

function syncAxis(select, keys, value, placeholder = "") {
  const names = keys.filter(name => name !== "epoch").sort();
  if (value.startsWith("metric:") && !names.includes(value.slice(7))) names.push(value.slice(7));
  const signature = JSON.stringify([names,locale,placeholder]);
  if (select.dataset.axisList !== signature) {
    const custom = el("optgroup");
    custom.label = tr("customAxis");
    for (const name of names) custom.append(new Option(name,"metric:" + name));
    select.replaceChildren(...["step","relative","epoch"].map(k => new Option(tr(k),k)), custom);
    const relative = select.querySelector('option[value="relative"]');
    relative.setAttribute("aria-description",tr("relativeHelp"));
    if (!globalThis.CSS?.supports("appearance:base-select")) relative.title = tr("relativeHelp");
    if (placeholder) select.prepend(new Option(placeholder,""));
    select.dataset.axisList = signature;
  }
  select.value = value;
}

function axisWarning(axis) {
  if (!axis) return;
  const missing = selected().filter(r => !coordinatesFor(r.id,axis)?.length);
  const note = el("p","axis-note",tr("axisHelp"));
  if (missing.length) {
    note.append(el("strong","", " " + tr("missingAxis",{n:missing.length}) + " " + missing.map(r=>r.name).join(", ")));
  }
  return note;
}
