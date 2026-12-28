"use strict";

// EMA weights are stored as whole percentages to match the workspace slider.
const smoothingModes = {
  raw: {},
  auto: {min:1, max:100, initial:50, unit:"strength"},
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
  return ["ema","twema"].includes(mode);
}

function smoothingLabel({mode, strength, automatic}) {
  if (mode === "auto") return tr("auto") + " " + autoLevel(strength);
  if (automatic) return tr("auto") + " · " + smoothingLabel({mode,strength});
  if (mode === "raw") return tr("raw");
  const name = {twema:"TWEMA", ema:"EMA", mean:tr("shortMean"), gaussian:tr("gaussian") + " σ"}[mode];
  return name + " " + (weighted(mode) ? (strength / 100).toFixed(2) : strength);
}

function defaultsFor(mode = "auto") {
  return {mode, strength:smoothingModes[mode].initial ?? 0, original:true};
}

function autoLevel(value) {
  // Older Auto settings stored zero because they had no strength control.
  return value >= 1 && value <= 100 ? value : smoothingModes.auto.initial;
}

// Share Auto's live-update history between a formula and its source chart.
// A project switch replaces state.panels, releasing the old history.
const adaptiveHistory = new WeakMap();
function defaultPanelSmoothing(key) {
  // Formula inputs are already smoothed. Apply a second pass only on request.
  return defaultsFor(key !== undefined && (!key || state.calculations?.has(key)) ? "raw" : "auto");
}

function effectiveSmoothing(panel, runId, points, relative = false, range, previous, unchanged = false, key) {
  const pref = panel?.runs.get(runId) ?? panel?.base ?? defaultPanelSmoothing(key);
  if (pref.mode !== "auto") return {...pref,original:pref.mode !== "raw" && pref.original};
  const bounds = range ?? panel?.axes ?? {};
  let history;
  if (key !== undefined && state.panels && state.tab !== "gpu") {
    if (!adaptiveHistory.has(state.panels)) adaptiveHistory.set(state.panels,new Map());
    const charts = adaptiveHistory.get(state.panels);
    if (!charts.has(key)) charts.set(key,new Map());
    history = charts.get(key);
    const last = history.get(runId);
    if (last) {
      unchanged = last.points.deref() === points && last.relative === relative;
      previous = last.adaptive;
    }
  }
  const cached = unchanged && previous && previous.low === (bounds.xMin ?? -Infinity) &&
    previous.high === (bounds.xMax ?? Infinity);
  const adaptive = cached ? previous : adaptiveEMA(points,relative,bounds,previous);
  if (history && !cached) history.set(runId,{points:new WeakRef(points),relative,adaptive});
  // Scale the EMA decay time after reading the cached estimate. Each 25
  // slider units doubles the time, without changing the noise or jump tests.
  const level = autoLevel(pref.strength);
  const decay = 2 ** ((smoothingModes.auto.initial - level) / 25);
  const strength = Math.min(99, Math.round(100 * adaptive.weight ** decay));
  return {mode:strength ? "ema" : "raw", automatic:true, adaptive,
    strength,original:strength > 0};
}

// The empty scope holds panel defaults. A curve overrides only the sliders it changes.
function strokeFor(panel,id) {
  return {...panel?.strokes?.get(""),...panel?.strokes?.get(id)};
}

// Only the number of samples inside the visible X range affects opacity.
function autoRawOpacity(count) {
  return Math.max(5, Math.round(40 / Math.sqrt(1 + count/120)));
}

// Use one opacity for all automatic overlays in a panel. A raw-only
// trace has no overlay and must not influence the density estimate.
function applyRawOpacity(series, bounds = {}) {
  let maxCount = 0;
  const automatic = [];
  for (const line of series) {
    const {stroke,points,relative} = line;
    if (!line.original || line.mode === "raw") {
      delete stroke.rawOpacity;
      continue;
    }
    if (typeof stroke.rawOpacity === "number") {
      stroke.rawOpacity = Math.max(5,stroke.rawOpacity);
      continue;
    }
    const offset = relative ? points[0][0] : 0;
    const start = bounds.xMin == null ? 0 : traceBound(points,bounds.xMin+offset,false,0);
    const end = bounds.xMax == null ? points.length : traceBound(points,bounds.xMax+offset,true,0);
    maxCount = Math.max(maxCount,end-start);
    automatic.push(line);
  }
  const opacity = autoRawOpacity(maxCount);
  for (const line of automatic) line.stroke.rawOpacity = opacity;
}

function setSmoothing(panel,id,pref) {
  if (!id) {
    panel.base = pref;
    panel.runs.clear();
  } else if (pref) panel.runs.set(id,pref);
  else panel.runs.delete(id);
}

// Compare requested settings, never the data-dependent EMA weights.
function smoothingSelection(panel,ids,key) {
  const base = panel.base ?? defaultPanelSmoothing(key);
  const prefs = ids.map(id => panel.runs.get(id) ?? base);
  const first = prefs[0] ?? base;
  const mixed = prefs.some(p => p.mode !== first.mode || p.strength !== first.strength ||
    p.original !== first.original);
  return {pref:first,mixed};
}

const strokeDefaults = {width:2,opacity:100,rawOpacity:"auto"};

function validStrokeValue(text,slider) {
  if (!/^([0-9]+([.][0-9]+)?|[.][0-9]+)$/.test(text)) return false;
  const value = Number(text);
  return value >= Number(slider.min) && value <= Number(slider.max)
    && Number.isInteger((value - Number(slider.min)) / Number(slider.step || 1));
}

function strokeSelection(strokes,ids,scope,field) {
  const base = strokes.get("")?.[field] ?? strokeDefaults[field];
  const read = id => strokes.get(id)?.[field] ?? base;
  const value = read(scope || ids[0]);
  const mixed = !scope && ids.some(id => read(id) !== value);
  const canReset = scope ? value !== base : ids.some(id => read(id) !== strokeDefaults[field]);
  return {value,mixed,canReset};
}

// A panel edit also clears redundant overrides so all curves follow the slider.
function setStroke(strokes,scope,field,value) {
  const base = strokes.get("")?.[field] ?? strokeDefaults[field];
  function clear(id) {
    const style = strokes.get(id);
    if (!style || !(field in style)) return;
    const {[field]:discard,...rest} = style;
    if (Object.keys(rest).length) strokes.set(id,rest);
    else strokes.delete(id);
  }
  if (scope) clear(scope);
  else for (const id of strokes.keys()) clear(id);
  if (value !== undefined && value !== (scope ? base : strokeDefaults[field])) {
    strokes.set(scope,{...strokes.get(scope),[field]:value});
  }
}

function panelDraft(panel) {
  return {base:panel?.base ?? null, runs:new Map(panel?.runs), colors:new Map(panel?.colors), strokes:new Map(panel?.strokes), axes:{...panel?.axes}};
}

function loadPanels(entries) {
  return new Map(entries.map(([key, panel]) => [key, panelDraft(panel)]));
}

function customized(panel) {
  return !!(panel.base || panel.runs.size || panel.colors.size || panel.strokes.size || Object.keys(panel.axes).length);
}

function storePanel(key, panel) {
  if (customized(panel)) state.panels.set(key, panel);
  else state.panels.delete(key);
  setPref("panels", Array.from(state.panels, ([name, settings]) =>
    [name, {base:settings.base, runs:[...settings.runs], colors:[...settings.colors], strokes:[...settings.strokes], axes:settings.axes}]));
}

function validRange(low, high) {
  if ([low,high].some(v => v !== undefined && !Number.isFinite(v))) return false;
  return low === undefined || high === undefined || (low < high && Number.isFinite(high - low));
}

function setupPanelNote(key, series) {
  const input = $("panel-note"), reset = $("panel-note-reset"), status = $("panel-note-status");
  const gpu = state.tab === "gpu";
  const title = (!gpu && state.multiPanels?.get(key)?.title) || key;
  const ids = new Set(series.map(line => line.runId));
  const defaults = new Set();
  for (const run of selected()) {
    const value = run.metadata?.panel_notes?.[title];
    if ((gpu || ids.has(run.id)) && typeof value === "string") defaults.add(value);
  }
  // Avoid attributing one run's explanation to runs with conflicting definitions.
  const fallback = defaults.size === 1 ? [...defaults][0] : "";
  const storage = storageKey("panel-note:" + (gpu ? "gpu:" : "metric:") + key);
  const toggle = $("panel-note-toggle"), fields = $("panel-note-fields");
  function caption() {
    $("panel-note-caption").textContent = input.value.trim() || tr("addNotes");
    toggle.setAttribute("data-empty",String(!input.value.trim()));
    toggle.title = input.value.trim() || tr("addNotes");
    toggle.setAttribute("aria-label",tr("panelNote"));
    toggle.setAttribute("aria-describedby","panel-note-caption");
  }
  toggle.onclick = () => fields.showModal();
  $("panel-note-done").onclick = () => fields.close();
  input.onkeydown = event => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      $("panel-note-done").click();
    }
  };
  function update(local) {
    reset.hidden = local === null;
    status.textContent = tr("noteLocal");
  }
  try {
    const local = localStorage.getItem(storage);
    input.value = local ?? fallback;
    update(local);
  } catch {
    input.value = fallback;
    reset.hidden = true;
    status.textContent = tr("noteFailed");
  }
  caption();
  input.oninput = () => {
    caption();
    try {
      localStorage.setItem(storage, input.value);
      update(input.value);
    } catch { status.textContent = tr("noteFailed"); }
  };
  reset.onclick = () => {
    try {
      localStorage.removeItem(storage);
      input.value = fallback;
      update(null);
      caption();
    } catch { status.textContent = tr("noteFailed"); }
  };
}

function editPanel(key, initialRun = "") {
  const dialog = $("panel-editor"), scope = $("panel-scope"), mode = $("panel-mode");
  const slider = $("panel-slider"), number = $("panel-number"), original = $("panel-original");
  const tabs = [$("curves-tab"), $("axes-tab")];
  function showTab(active) {
    for (const tab of tabs) {
      tab.setAttribute("aria-selected", String(tab === active));
      tab.tabIndex = tab === active ? 0 : -1;
      $(tab.getAttribute("aria-controls")).hidden = tab !== active;
    }
  }
  for (const tab of tabs) {
    tab.onclick = () => showTab(tab);
    tab.onkeydown = event => {
      if (!["ArrowLeft","ArrowRight","Home","End"].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === "Home" ? tabs[0] : event.key === "End" ? tabs[1] : tabs.find(t => t !== tab);
      showTab(next);
      next.focus();
    };
  }
  showTab(tabs[0]);
  dialog.querySelector(".editor-help").open = false;
  const currentPanel = state.panels.get(key);
  const panels = state.panels;
  const draft = panelDraft(currentPanel);
  const combined = state.tab !== "gpu" && state.multiPanels?.has(key);
  const runs = seriesFor(key,{...draft,axes:{}});
  setupPanelNote(key,runs);
  const axis = $("panel-axis"), modeBreak = $("panel-break");
  // Keep the reading delay independent of animation settings. CSS holds the
  // help open while the picker owns the pointer, even outside the label.
  const breakField = $("break-field");
  const breakTip = $("break-help");
  function positionBreakHelp() {
    if (breakTip.offsetWidth) positionAxisTip(modeBreak,breakTip,modeBreak);
  }
  // CSS reveals the help on delayed hover and keyboard or pointer opening.
  const helpObserver = new ResizeObserver(positionBreakHelp);
  helpObserver.observe(breakTip);
  dialog.addEventListener("scroll",positionBreakHelp,true);
  window.addEventListener("resize",positionBreakHelp);
  modeBreak.onpointerdown = modeBreak.onkeydown = () => requestAnimationFrame(positionBreakHelp);
  let helpTimer;
  function clearBreakHelp() {
    clearTimeout(helpTimer);
    breakField.classList.remove("help-ready");
  }
  breakField.onpointerenter = event => {
    if (event.pointerType === "touch") return;
    clearBreakHelp();
    helpTimer = setTimeout(() => breakField.classList.add("help-ready"), 1500);
  };
  breakField.onpointerleave = clearBreakHelp;
  const start = $("gap-start"), end = $("gap-end");
  $("panel-axis-field").hidden = state.tab === "gpu";
  syncAxis(axis,rawKeys({includeOmitted:true}),draft.axes.axis ?? "step");
  modeBreak.value = draft.axes.breakMode ?? "auto";
  start.value = draft.axes.gapStart ?? "";
  end.value = draft.axes.gapEnd ?? "";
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
  // Persist valid changes synchronously. Share the preview's prepared traces
  // with the workspace and flush any outstanding redraw when closing early.
  let dirty = false, invalidAxes = false;
  function commit() {
    storePanel(key, panelDraft(draft));
    dirty = true;
  }
  function redrawPanel() {
    if (!dirty || state.panels !== panels) return;
    dirty = false;
    refreshPanel(key);
  }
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
    if (axis.value !== "step") axes.axis = axis.value;
    if (modeBreak.value !== "auto") axes.breakMode = modeBreak.value;
    const manual = modeBreak.value === "manual";
    $("manual-gap").hidden = !manual;
    start.disabled = end.disabled = !manual;
    let gapOK = true;
    if (manual) {
      axes.gapStart = start.valueAsNumber;
      axes.gapEnd = end.valueAsNumber;
      gapOK = axisGaps(seriesFor(key,{...draft,axes}),axes,axes.xMin ?? -Infinity,axes.xMax ?? Infinity).length > 0;
    }
    $("gap-error").hidden = gapOK;
    const custom = axis.value === "epoch" || axis.value.startsWith("metric:");
    const note = $("axis-note");
    note.replaceChildren();
    if (custom) note.append(axisWarning(axis.value));
    if (axis.value === "relative") note.append(el("p","axis-note",tr("relativeSummary")));
    $("axis-error").hidden = xOK && yOK;
    invalidAxes = !xOK || !yOK || !gapOK;
    if (invalidAxes) {
      $("panel-reset").disabled = false;
      return;
    }
    draft.axes = axes;
    if (axisPreview) {
      state.zoom.delete(key);
      commit();
    }
    $("panel-reset").disabled = !invalidAxes && !customized(draft);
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
  axis.onchange = () => {
    for (const input of fields) if (input.dataset.bound.startsWith("x")) input.value = "";
    start.value = end.value = "";
    if (modeBreak.value === "manual") modeBreak.value = "auto";
    axisPreview = true;
    syncAxes();
    const excluded = excludedMetrics();
    if (!invalidAxes && selected().some(r => needsMetrics(r,excluded))) refresh(true).then(() => {
      if (dialog.open && state.panels === panels) preview();
    });
  };
  modeBreak.onchange = start.oninput = end.oninput = () => { axisPreview = true; syncAxes(); };
  const inherited = () => (scope.value && draft.base) || defaultPanelSmoothing(key);
  const selection = () => smoothingSelection(draft,scope.value ? [scope.value] : runs.map(r=>r.id),key);
  const active = () => selection().pref;
  const colorTarget = () => scope.value || (runs.length === 1 ? runs[0].id : "");
  $("scope-color").onclick = e => {
    const id = colorTarget();
    openPalette(e.currentTarget, tr("lineColor"), curveColors, draft.colors.get(id) ?? lineColor(id),
      tr(state.tab === "gpu" ? "gpuColor" : "useRunColor"), color => {
        if (color) draft.colors.set(id,color);
        else draft.colors.delete(id);
        commit();
        sync();
      }, true);
  };
  let revision = 0;
  function preview() {
    revision++;
    if (frame) return;
    frame = requestAnimationFrame(async () => {
      frame = 0;
      if (!dialog.open) return;
      const current = revision;
      // Let pointer events through during expensive previews. A newer input
      // cancels the stale computation, leaving the last complete frame visible.
      const chunks = prepareTraces(seriesFor(key,draft,null,axisPreview ? null : state.zoom.get(key)));
      while (!advanceTraces(chunks)) {
        await new Promise(resolve => setTimeout(resolve,0));
        if (current !== revision || !dialog.open) return;
      }
      redrawPanel();
      // Keep both canvas layers mounted while the slider is moving.
      if (panel?.updateSeries(axisPreview)) return;
      panel?.dispose();
      panel = card(key, {preview:draft, axisPreview, selectedCurve:() => scope.value, onSeries:showOpacity, chooseRun(id) {
        showTab(tabs[0]);
        scope.value = id;
        sync();
      }});
      $("panel-note-box").hidden = false;
      $("panel-preview").replaceChildren(panel.root);
    });
  }
  const strokeInputs = dialog.querySelectorAll("input[data-stroke]");
  function fillSlider(input) {
    const fraction = (input.valueAsNumber - input.min) / (input.max - input.min);
    input.style.setProperty("--fill", (fraction * 100) + "%");
  }
  const rawMode = $("raw-mode"), rawInput = $("raw-slider").querySelector("input");
  let suggested = 20, rawLabel = "";
  function showOpacity(lines) {
    if (rawMode.value !== "auto") return;
    const automatic = lines.find(line => line.original && (!scope.value || line.id === scope.value)
      && typeof strokeFor(draft,line.id).rawOpacity !== "number");
    suggested = automatic?.stroke.rawOpacity ?? 20;
    rawLabel = automatic ? suggested + "%" : "—";
    rawInput.value = suggested;
    fillSlider(rawInput);
    rawInput.nextElementSibling.value = rawLabel;
    rawInput.setAttribute("aria-valuetext",rawLabel);
  }
  const strokeIds = runs.map(run => run.id);
  const resetButtons = {width:$("width-reset"),opacity:$("opacity-reset"),rawOpacity:$("raw-reset")};
  function changeStroke(field,value) {
    const selected = strokeSelection(draft.strokes,strokeIds,scope.value,field);
    if (value !== undefined && selected.mixed) return;
    setStroke(draft.strokes,scope.value,field,value);
    commit();
    syncStroke();
    $("panel-reset").disabled = !invalidAxes && !customized(draft);
    preview();
  }
  rawMode.onchange = () => changeStroke("rawOpacity",rawMode.value === "auto" ? "auto" : suggested);
  function syncStroke() {
    for (const input of strokeInputs) {
      const field = input.dataset.stroke;
      const {value,mixed,canReset} = strokeSelection(draft.strokes,strokeIds,scope.value,field);
      const automatic = value === "auto";
      if (input === rawInput) {
        if (rawMode.options[0].value === "mixed") rawMode.remove(0);
        if (mixed) rawMode.add(new Option(tr("mixedStyle"),"mixed"),0);
        rawMode.value = mixed ? "mixed" : automatic ? "auto" : "manual";
        rawMode.disabled = mixed;
      }
      input.disabled = mixed || automatic;
      input.value = automatic ? suggested : value;
      fillSlider(input);
      const text = mixed ? tr("mixedStyle") : automatic ? rawLabel : input.value + (field === "width" ? " px" : "%");
      const editor = input.nextElementSibling;
      editor.disabled = input.disabled;
      editor.title = editor.disabled ? "" : tr("editStroke",{min:input.min,max:input.max,step:input.step || 1});
      if (document.activeElement !== editor) editor.value = text;
      input.setAttribute("aria-valuetext",text);
      input.parentElement.classList.toggle("mixed", mixed);
      input.parentElement.title = mixed ? tr("resetMixedStyle") : "";
      const button = resetButtons[field];
      const label = tr(scope.value ? "autoReset" : "strokeReset");
      button.querySelector("span").textContent = label;
      button.setAttribute("aria-label",label + " · " + tr(field === "rawOpacity" ? field : field === "width" ? "lineWidth" : "lineOpacity"));
      button.disabled = !canReset;
    }
  }
  for (const input of strokeInputs) {
    const field = input.dataset.stroke;
    const editor = input.nextElementSibling;
    const partial = field === "width" ? /^\d?(?:\.\d?)?$/ : /^\d{0,3}$/;
    const warning = editor.nextElementSibling;
    const rangeHint = tr("strokeRange",{min:input.min,max:input.max,step:input.step || 1,unit:field === "width" ? "px" : "%"});
    function warn(message = "") {
      warning.hidden = !message;
      warning.textContent = message;
      if (message) warning.scrollIntoView({block:"nearest",inline:"nearest"});
    }
    function reject(text) {
      const numeric = field === "width" ? /^\d*\.?\d*$/ : /^\d*$/;
      warn(numeric.test(text) ? rangeHint : tr(field === "width" ? "strokeDecimal" : "strokeDigits"));
    }
    let previous, cancelled;
    editor.onfocus = () => {
      cancelled = false;
      editor.value = previous = input.value;
      editor.select();
    };
    editor.onbeforeinput = event => {
      if (!event.data || !event.inputType.startsWith("insert")) return;
      const next = editor.value.slice(0,editor.selectionStart) + event.data + editor.value.slice(editor.selectionEnd);
      if (!partial.test(next)) {
        event.preventDefault();
        reject(next);
      }
    };
    editor.oninput = () => {
      if (!partial.test(editor.value)) {
        reject(editor.value);
        editor.value = previous;
        return;
      }
      previous = editor.value;
      const invalid = !validStrokeValue(editor.value,input);
      editor.setAttribute("aria-invalid",String(invalid));
      const incomplete = !editor.value || editor.value === "." || editor.value === "0" && field === "width" || /^[0-6]\.$/.test(editor.value);
      warn(invalid && !incomplete ? rangeHint : "");
    };
    editor.onkeydown = event => {
      if (event.key !== "Enter" && event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      cancelled = event.key === "Escape";
      if (!cancelled && !validStrokeValue(editor.value,input)) {
        warn(rangeHint);
        editor.select();
        return;
      }
      editor.blur();
    };
    editor.onblur = () => {
      warn();
      editor.removeAttribute("aria-invalid");
      if (!cancelled && !input.disabled && validStrokeValue(editor.value,input) && Number(editor.value) !== input.valueAsNumber) {
        changeStroke(field,Number(editor.value));
      } else editor.value = input.getAttribute("aria-valuetext");
    };
    input.oninput = () => changeStroke(field,input.valueAsNumber);
    resetButtons[field].onclick = () => changeStroke(field);
  }
  const autoReset = $("auto-reset");
  function syncAutoReset(pref) {
    autoReset.hidden = pref.mode !== "auto";
    autoReset.disabled = autoLevel(pref.strength) === smoothingModes.auto.initial;
    autoReset.title = tr("autoResetHelp", {n:smoothingModes.auto.initial});
    autoReset.setAttribute("aria-label", autoReset.title);
  }
  autoReset.onclick = () => {
    const parent = inherited();
    update(parent.mode === "auto" && autoLevel(parent.strength) === smoothingModes.auto.initial
      ? null : defaultsFor("auto"));
  };
  function sync() {
    syncStroke();
    const {pref,mixed} = selection();
    syncAutoReset(pref);
    const swatches = new Map();
    runs.forEach((run,index) => {
      const color = combined ? lineColor(run.runId) : draft.colors.get(run.id) ?? lineColor(run.id);
      setCurveColor(scope.options[index + 1],color);
      swatches.set(combined ? run.runId : run.id,color);
    });
    const colors = [...swatches.values()];
    const spec = smoothingModes[pref.mode];
    const single = Boolean(scope.value);
    const id = colorTarget();
    const scopeDot = $("scope-preview");
    scopeDot.hidden = !combined && Boolean(id);
    $("scope-color").hidden = !scopeDot.hidden;
    if (scopeDot.hidden) setCurveColor($("scope-color"), draft.colors.get(id) ?? lineColor(id));
    const selected = combined && single ? runs[scope.selectedIndex - 1] : null;
    for (const theme of ["light","dark"]) {
      dialog.style.setProperty("--scope-" + theme, scopeGradient(colors,theme));
      scopeDot.style.setProperty("--scope-" + theme, selected ? curveColor(lineColor(selected.runId),theme) : "");
    }
    if (mode.options[0].value === "mixed") mode.remove(0);
    if (mixed) {
      const placeholder = new Option(tr("mixed"),"mixed");
      placeholder.disabled = true;
      mode.add(placeholder,0);
    }
    mode.value = mixed ? "mixed" : pref.mode;
    const raw = mixed || pref.mode === "raw";
    $("panel-strength").hidden = raw;
    $("panel-original-label").hidden = raw || pref.mode === "auto";
    number.disabled = raw;
    if (!raw) {
      const scale = weighted(pref.mode) ? 100 : 1;
      $("panel-parameter").textContent = tr(spec.unit);
      for (const control of [slider, number]) {
        control.min = spec.min / scale;
        control.max = spec.max / scale;
        control.step = 1 / scale;
        const value = pref.mode === "auto" ? autoLevel(pref.strength) : pref.strength;
        control.value = (value / scale).toFixed(scale === 100 ? 2 : 0);
      }
      fillSlider(slider);
      original.checked = pref.original;
    }
    dialog.querySelector(".editor-help").hidden = mixed;
    $("panel-help").textContent = mixed ? "" : tr(pref.mode + "Help");
    $("panel-inheritance").textContent = tr(single ? "singleHelp" : "allSmoothingHelp");
    $("panel-reset").disabled = !invalidAxes && !customized(draft);
    preview();
  }
  function update(pref, input) {
    setSmoothing(draft,scope.value,pref);
    commit();
    if (input) {
      syncAutoReset(pref);
      mode.value = pref.mode;
      if (input === number) slider.value = number.value;
      else number.value = input.valueAsNumber.toFixed(weighted(pref.mode) ? 2 : 0);
      fillSlider(slider);
      $("panel-reset").disabled = false;
      preview();
    } else sync();
  }
  scope.onchange = sync;
  mode.onchange = () => update(defaultsFor(mode.value));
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
    draft.strokes.clear();
    axis.value = "step";
    modeBreak.value = "auto";
    start.value = end.value = "";
    resetAxes();
    scope.value = "";
    sync();
  };
  $("panel-form").onsubmit = event => event.preventDefault();
  dialog.onclose = () => {
    redrawPanel();
    clearBreakHelp();
    helpObserver.disconnect();
    dialog.removeEventListener("scroll",positionBreakHelp,true);
    window.removeEventListener("resize",positionBreakHelp);
    revision++;
    cancelAnimationFrame(frame);
    panel?.dispose();
    $("panel-note-fields").close();
    $("panel-note-box").hidden = true;
    $("panel-preview").replaceChildren();
  };
  dialog.showModal();
  $("curve-settings").scrollTop = $("axis-settings").scrollTop = 0;
  syncAxes();
  sync();
}
