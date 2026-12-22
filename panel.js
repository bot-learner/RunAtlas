"use strict";

// EMA weights are stored as whole percentages to match the workspace slider.
const smoothingModes = {
  raw: {},
  auto: {min:0, max:99, initial:90, unit:"emaWeight"},
  twema: {min:0, max:100, initial:90, unit:"weight"},
  ema: {min:0, max:99, initial:90, unit:"weight"},
  mean: {min:1, max:200, initial:20, unit:"windowSize"},
  gaussian: {min:1, max:100, initial:5, unit:"sigma"}
};

function modeOption(mode) {
  if (mode === "ema") return new Option("EMA",mode);
  const option = new Option(tr(mode),mode);
  option.dataset.i18n = mode;
  return option;
}

function weighted(mode) {
  return ["auto","ema","twema"].includes(mode);
}

function smoothingLabel({mode, strength}) {
  if (mode === "raw") return tr("raw");
  const name = {auto:tr("auto"), twema:"TWEMA", ema:"EMA", mean:tr("shortMean"), gaussian:tr("gaussian") + " σ"}[mode];
  return name + " " + (weighted(mode) ? (strength / 100).toFixed(2) : strength);
}

function defaultsFor(mode = "raw") {
  return {mode, strength:smoothingModes[mode].initial ?? 0, original:true};
}

function effectiveSmoothing(panel, runId, sparse) {
  const inherited = panel?.runs.get(runId) ?? panel?.base ?? defaultsFor();
  const mode = inherited.mode === "auto" ? (sparse ? "raw" : "ema") : inherited.mode;
  return {...inherited, mode, original:mode !== "raw" && inherited.original};
}

function panelDraft(panel) {
  return {base:panel?.base ?? null, runs:new Map(panel?.runs), colors:new Map(panel?.colors), axes:{...panel?.axes}};
}

function loadPanels(entries) {
  return new Map(entries.map(([key, panel]) => [key, panelDraft(panel)]));
}

function customized(panel) {
  return !!(panel.base || panel.runs.size || panel.colors.size || Object.keys(panel.axes).length);
}

function storePanel(key, panel) {
  if (customized(panel)) state.panels.set(key, panel);
  else state.panels.delete(key);
  setPref("panels", Array.from(state.panels, ([name, settings]) =>
    [name, {base:settings.base, runs:[...settings.runs], colors:[...settings.colors], axes:settings.axes}]));
}

function validRange(low, high) {
  if ([low,high].some(v => v !== undefined && !Number.isFinite(v))) return false;
  return low === undefined || high === undefined || (low < high && Number.isFinite(high - low));
}

function editPanel(key, initialRun = "") {
  const dialog = $("panel-editor"), scope = $("panel-scope"), mode = $("panel-mode");
  const slider = $("panel-slider"), number = $("panel-number"), original = $("panel-original");
  const currentPanel = state.panels.get(key);
  // Settings objects are replaced, never mutated, so cancel/escape cannot change the live view.
  const draft = panelDraft(currentPanel);
  const combined = state.tab !== "gpu" && state.multiPanels?.has(key);
  const runs = seriesFor(key,draft);
  scope.replaceChildren(new Option(tr(state.tab === "gpu" ? "allGpus" : "allPanel"),""));
  for (const r of runs) {
    const label = runs.some(other => other !== r && other.name === r.name) ? r.name + " · " + r.id : r.name;
    scope.add(new Option(label,r.id));
  }
  scope.value = initialRun;
  mode.replaceChildren();
  for (const id of Object.keys(smoothingModes)) mode.add(modeOption(id));

  let panel, frame, axisPreview = false;
  const fields = [...dialog.querySelectorAll("[data-bound]")];
  const apply = dialog.querySelector('[type="submit"]');
  function syncAxes() {
    const axes = {};
    for (const input of fields) {
      if (input.value || input.validity.badInput) axes[input.dataset.bound] = input.valueAsNumber;
    }
    const xOK = validRange(axes.xMin, axes.xMax), yOK = validRange(axes.yMin, axes.yMax);
    for (const input of fields) {
      input.setAttribute("aria-invalid", !(input.dataset.bound.startsWith("x") ? xOK : yOK));
    }
    $("axes-auto").disabled = !Object.keys(axes).length;
    $("axis-error").hidden = xOK && yOK;
    apply.disabled = !xOK || !yOK;
    if (apply.disabled) return;
    draft.axes = axes;
    $("panel-reset").disabled = !customized(draft);
    preview();
  }
  for (const input of fields) {
    input.value = draft.axes[input.dataset.bound] ?? "";
    input.oninput = () => { axisPreview = true; syncAxes(); };
  }
  function resetAxes() {
    for (const input of fields) input.value = "";
    axisPreview = true;
    syncAxes();
  }
  $("axes-auto").onclick = resetAxes;
  const inherited = () => (scope.value && draft.base) || defaultsFor();
  const custom = () => scope.value ? draft.runs.get(scope.value) : draft.base;
  const active = () => custom() ?? inherited();
  const colorTarget = () => scope.value || (runs.length === 1 ? runs[0].id : "");
  $("scope-color").onclick = e => {
    const id = colorTarget();
    openPalette(e.currentTarget, tr("lineColor"), curveColors, draft.colors.get(id) ?? lineColor(id),
      tr(state.tab === "gpu" ? "gpuColor" : "useRunColor"), color => {
        if (color) draft.colors.set(id,color);
        else draft.colors.delete(id);
        sync();
      }, true);
  };
  let revision = 0, ready = 0, saveRevision = -1;
  function preview() {
    revision++;
    if (frame) return;
    frame = requestAnimationFrame(async () => {
      frame = 0;
      if (!dialog.open) return;
      const current = revision;
      // Let pointer events through during expensive previews. A newer input
      // cancels the stale computation, leaving the last complete frame visible.
      const chunks = prepareTraces(seriesFor(key,draft));
      while (!advanceTraces(chunks)) {
        await new Promise(resolve => setTimeout(resolve,0));
        if (current !== revision || !dialog.open) return;
      }
      ready = current;
      if (saveRevision === current && !apply.disabled) return save();
      // Keep both canvas layers mounted while the slider is moving.
      if (panel?.updateSeries(axisPreview)) return;
      panel?.dispose();
      panel = card(key, {preview:draft, axisPreview, chooseRun(id) {
        scope.value = id;
        sync();
      }});
      $("panel-preview").replaceChildren(panel.root);
    });
  }
  function sync() {
    const pref = active();
    const spec = smoothingModes[pref.mode];
    const single = Boolean(scope.value);
    const id = colorTarget();
    $("scope-color").hidden = combined || !id;
    if (!combined) setCurveColor($("scope-color"), draft.colors.get(id) ?? lineColor(id));
    if (mode.options[0].value === "inherit") mode.remove(0);
    if (single) mode.add(new Option(tr("usePanel") + " · " + smoothingLabel(inherited()),"inherit"),0);
    mode.value = custom()?.mode ?? (single ? "inherit" : pref.mode);
    const raw = pref.mode === "raw";
    $("panel-strength").hidden = $("panel-original-label").hidden = raw;
    number.disabled = raw;
    if (!raw) {
      const scale = weighted(pref.mode) ? 100 : 1;
      $("panel-parameter").textContent = tr(spec.unit);
      for (const control of [slider, number]) {
        control.min = spec.min / scale;
        control.max = spec.max / scale;
        control.step = 1 / scale;
        control.value = (pref.strength / scale).toFixed(scale === 100 ? 2 : 0);
      }
      original.checked = pref.original;
    }
    $("panel-help").textContent = tr(pref.mode + "Help");
    $("panel-inheritance").textContent = single
      ? tr("singleHelp")
      : (draft.runs.size ? tr("customCount", {n:draft.runs.size}) : tr("panelOnly"));
    $("panel-reset").disabled = !customized(draft);
    preview();
  }
  function update(pref, input) {
    if (!scope.value) draft.base = pref;
    else if (pref) draft.runs.set(scope.value,pref);
    else draft.runs.delete(scope.value);
    if (input) {
      mode.value = pref.mode;
      if (input === number) slider.value = number.value;
      else number.value = input.valueAsNumber.toFixed(weighted(pref.mode) ? 2 : 0);
      $("panel-reset").disabled = false;
      preview();
    } else sync();
  }
  scope.onchange = sync;
  mode.onchange = () => update(mode.value === "inherit" ? null :
    mode.value === active().mode ? {...active()} : defaultsFor(mode.value));
  for (const input of [number,slider]) input.oninput = () => {
    if (!input.validity.valid || input.value === "") return;
    const strength = Math.round(input.valueAsNumber * (weighted(active().mode) ? 100 : 1));
    update({...active(), strength}, input);
  };
  original.onchange = () => update({...active(), original:original.checked});
  $("panel-reset").onclick = () => {
    draft.base = null;
    draft.runs.clear();
    draft.colors.clear();
    resetAxes();
    scope.value = "";
    sync();
  };
  $("panel-cancel").onclick = () => dialog.close();
  $("panel-form").onsubmit = e => {
    e.preventDefault();
    if (apply.disabled) return;
    // A quick submit can arrive during a long calculation. Reuse it instead
    // of starting a synchronous copy on the workspace thread.
    if (ready === revision) save();
    else saveRevision = revision;
  };
  function save() {
    if (axisPreview) state.zoom.delete(key);
    storePanel(key, draft);
    dialog.close();
    refreshPanel(key);
  }
  dialog.onclose = () => {
    revision++;
    cancelAnimationFrame(frame);
    panel?.dispose();
    $("panel-preview").replaceChildren();
  };
  dialog.showModal();
  syncAxes();
  sync();
}
