"use strict";

// A deliberately small arithmetic grammar. Formula text never becomes JavaScript.
function parseFormula(text) {
  const tokens = text.toUpperCase().replaceAll("×","*").replaceAll("÷","/").replaceAll("−","-")
    .match(/(?:\d+\.?\d*|\.\d+)(?:E[+-]?\d+)?|\S/g) || [];
  let i = 0;
  const letters = new Set();
  function invalid() { throw new Error("formulaError"); }
  function atom() {
    const token = tokens[i++];
    if (token === "(") {
      const inner = sum();
      if (tokens[i++] !== ")") invalid();
      return inner;
    }
    if (token === "-") {
      const inner = atom();
      return values => -inner(values);
    }
    if (token === "+") return atom();
    if (/^[A-Z]$/.test(token)) {
      letters.add(token);
      return values => values[token];
    }
    const number = Number(token);
    if (!Number.isFinite(number)) invalid();
    return () => number;
  }
  function product() {
    let result = atom();
    while (tokens[i] === "*" || tokens[i] === "/") {
      const op = tokens[i++], a = result, b = atom();
      result = op === "*" ? v => a(v) * b(v) : v => {
        const denominator = b(v);
        return denominator === 0 ? NaN : a(v) / denominator;
      };
    }
    return result;
  }
  function sum() {
    let result = product();
    while (tokens[i] === "+" || tokens[i] === "-") {
      const op = tokens[i++], a = result, b = product();
      result = op === "+" ? v => a(v) + b(v) : v => a(v) - b(v);
    }
    return result;
  }
  if (text.length > 256) invalid();
  const calculate = sum();
  if (i !== tokens.length || !letters.size) invalid();
  return {calculate,letters:[...letters]};
}

// Input points are sorted by absolute step. Join only the referenced streams,
// advancing each cursor once even for sparse validation metrics.
function calculatePoints(parsed, inputs, lookup) {
  const streams = parsed.letters.map(name => ({name, points:lookup(inputs[name]), index:0}));
  if (streams.some(s => !s.points?.length)) return [];
  const output = [], values = {};
  for (const [step] of streams[0].points) {
    let aligned = true;
    for (const s of streams) {
      while (s.index < s.points.length && s.points[s.index][0] < step) s.index++;
      if (s.points[s.index]?.[0] !== step) {aligned = false; break;}
      values[s.name] = s.points[s.index][1];
    }
    if (!aligned) continue;
    const result = parsed.calculate(values);
    if (Number.isFinite(result)) output.push([step,result]);
  }
  return output;
}

function rawKeys({includeOmitted = false} = {}) {
  return [...new Set(selected().flatMap(r => {
    const data = state.data.get(r.id);
    const keys = Object.keys(data?.series || {});
    return includeOmitted && data?.omitted ? keys.concat(data.omitted) : keys;
  }))];
}

// Python declares the ordered sources. Keep the original samples intact for
// exports and calculated panels, including metrics logged at different steps.
const multiPrefix = "@metrics:";
function metricPanelKeys(raw) {
  const definitions = new Map(), standalone = new Set();
  state.multiPanels = new Map();
  state.groupedMetrics = new Map();
  for (const run of selected()) {
    const panels = run.metadata?.panels;
    if (!panels) continue;
    const grouped = new Set();
    state.groupedMetrics.set(run.id, grouped);
    for (const [title, metrics] of Object.entries(panels)) {
      const key = multiPrefix + encodeURIComponent(JSON.stringify([title,metrics]));
      if (!definitions.has(key)) definitions.set(key,{title,metrics,runs:[]});
      definitions.get(key).runs.push(run);
      for (const metric of metrics) grouped.add(metric);
    }
  }
  if (!definitions.size) return raw;
  for (const run of selected()) {
    const data = state.data.get(run.id);
    const used = state.groupedMetrics.get(run.id);
    for (const key of [...Object.keys(data?.series ?? {}), ...data?.omitted ?? []]) {
      if (!used?.has(key)) standalone.add(key);
    }
  }
  for (const [key,{title,metrics,runs}] of definitions) {
    // Never split a run's metrics across charts. Reserve its slots even
    // before the first validation sample so a live chart won't reshuffle.
    const size = Math.floor(6 / metrics.length);
    const count = Math.ceil(runs.length / size);
    for (let page = 0; page < count; page++) {
      const batch = runs.slice(page * size, (page + 1) * size);
      const lines = [];
      for (const run of batch) {
        const name = batch.some(other => other !== run && other.name === run.name)
          ? run.name + " · " + run.id : run.name;
        metrics.forEach((metric, style) => {
          if (!panelPoints(run.id,metric)?.length) return;
          lines.push({id:run.id + "/" + metric, runId:run.id, metric, style,
            name:batch.length > 1 ? metric + " · " + name : metric,
            created:run.created, metadata:run.metadata});
        });
      }
      if (!lines.length) continue;
      const label = count === 1 ? title : title + " · " +
        (batch.length === 1 ? batch[0].name : (page + 1) + "/" + count);
      state.multiPanels.set(page ? key + ":" + page : key, {name:label,title,lines,metrics});
    }
  }
  return [...state.multiPanels.keys(), ...raw.filter(key => standalone.has(key))];
}

// An input may be needed through several layers of calculated panels. Saved
// formulas contain only the letters actually used in the expression.
function requiredInputs() {
  const needed = new Set([...state.calculations.keys()].filter(key => !state.hiddenPanels.has(key)));
  for (const key of needed) {
    const formula = state.calculations.get(key);
    if (formula) for (const source of Object.values(formula.inputs)) needed.add(source);
  }
  return needed;
}

function excludedMetrics() {
  const needed = requiredInputs();
  for (const [key,panel] of state.panels ?? []) {
    if (state.hiddenPanels.has(key)) continue;
    const axis = panel.axes?.axis;
    if (axis === "epoch") { needed.add("epoch"); needed.add("train/epoch"); }
    if (axis?.startsWith("metric:")) needed.add(axis.slice(7));
  }
  for (const run of state.runs ?? []) {
    for (const metrics of Object.values(run.metadata?.panels ?? {})) {
      for (const key of metrics) needed.add(key);
    }
  }
  return new Set([...state.hiddenPanels].filter(key => !key.startsWith(multiPrefix) &&
    !state.calculations.has(key) && !needed.has(key)));
}

function panelName(key) {
  if (state.tab === "gpu" && key.startsWith("@gpu/")) return tr(gpuMetrics[key.slice(5)]);
  if (state.multiPanels?.has(key)) return state.multiPanels.get(key).name;
  if (key.startsWith(multiPrefix)) {
    // A hidden panel may belong to a run that isn't currently selected.
    try { return JSON.parse(decodeURIComponent(key.slice(multiPrefix.length).split(":")[0]))[0]; }
    catch { return key; }
  }
  return state.calculations.get(key)?.name ?? key;
}

function panelPoints(id,key) {
  if (state.tab === "gpu") return gpuHistory.cards.get(id)?.series.get(key);
  if (state.calculations.has(key)) return state.derived.get(id)?.get(key);
  const series = state.data.get(id)?.series;
  return series && Object.hasOwn(series,key) ? series[key] : undefined;
}

// Formulas always join on absolute steps. Use the same smoothing transform as
// the source chart, even when the source uses a different horizontal axis.
const formulaSamples = new WeakMap();
function formulaInput(id,key,points) {
  if (!points?.length || !state.panels) return points;
  let panelKey = key, lineId = id;
  if (state.groupedMetrics?.get(id)?.has(key)) {
    for (const [group,definition] of state.multiPanels) {
      const line = definition.lines.find(item => item.runId === id && item.metric === key);
      if (line) {
        panelKey = group;
        lineId = line.id;
        break;
      }
    }
  }
  const panel = state.panels.get(panelKey);
  const axis = panel?.axes?.axis ?? "step";
  const relative = axis === "relative";
  const custom = axis === "epoch" || axis.startsWith("metric:");
  const coordinates = custom ? coordinatesFor(id,axis) : null;
  const plotted = custom ? projectX(points,coordinates) : points;
  if (!plotted.length) return plotted;
  const opts = effectiveSmoothing(panel,lineId,plotted,relative,state.zoom?.get(panelKey),
    null,false,panelKey);
  if (opts.mode === "raw") return points;
  const samples = traceData(plotted,opts.mode,opts.strength,relative,opts.adaptive?.jump);
  if (!formulaSamples.has(samples)) {
    let values;
    if (custom) {
      const byX = new Map(samples.data.map(p => [p.x,p.avg]));
      values = [];
      let index = -1;
      for (const [step] of points) {
        while (index+1 < coordinates.length && coordinates[index+1][0] <= step) index++;
        if (index >= 0) values.push([step,byX.get(coordinates[index][1])]);
      }
    } else values = samples.data.map(p => [p.step,p.avg]);
    formulaSamples.set(samples,values);
  }
  return formulaSamples.get(samples);
}

// Metric responses replace their arrays. Reuse a derived series only when
// the expression and every input (including intermediate results) match.
const calculationSources = new WeakMap();
function rebuildCalculations() {
  const previous = state.derived;
  // Keep the other runs' computed curves while inspecting one run. On
  // return, resolve() still checks the formula and all source arrays.
  state.derived = state.focus && state.calculations.size ? new Map(previous) : new Map();
  if (!state.calculations.size) return;
  const formulas = new Map();
  for (const key of requiredInputs()) {
    const item = state.calculations.get(key);
    if (item) formulas.set(key,parseFormula(item.expression));
  }
  for (const run of selected()) {
    const cache = new Map();
    state.derived.set(run.id,cache);
    const inputsForRun = new Map();
    function input(key) {
      if (!inputsForRun.has(key)) inputsForRun.set(key,formulaInput(run.id,key,resolve(key)));
      return inputsForRun.get(key);
    }
    function resolve(key) {
      if (!formulas.has(key)) return panelPoints(run.id,key);
      if (!cache.has(key)) {
        cache.set(key,[]);
        const parsed = formulas.get(key);
        const {expression,inputs} = state.calculations.get(key);
        const sources = parsed.letters.map(letter => input(inputs[letter]));
        const old = previous.get(run.id)?.get(key);
        const saved = calculationSources.get(old);
        if (saved?.expression === expression && sources.every((s,i) => s === saved.sources[i])) {
          cache.set(key,old);
        } else {
          const points = calculatePoints(parsed,inputs,input);
          calculationSources.set(points,{expression,sources});
          cache.set(key,points);
        }
      }
      return cache.get(key);
    }
    for (const key of formulas.keys()) resolve(key);
  }
}

function dependents(definitions, key) {
  const blocked = new Set([key]);
  for (const source of blocked) {
    for (const [id,def] of definitions) {
      if (Object.values(def.inputs).includes(source)) blocked.add(id);
    }
  }
  return blocked;
}

// Different training stages often have disjoint step ranges. Start with a
// meaningful preview even if the first two metrics never occur together.
function initialInputs(sources, runs, points) {
  const first = sources.find(key => runs.some(r => points(r.id,key)?.length));
  if (!first) return {A:sources[0]};
  const steps = runs.map(r => new Set(points(r.id,first)?.map(([step]) => step)));
  const second = sources.find(key => key !== first && runs.some((r,i) =>
    steps[i].size && points(r.id,key)?.some(([step]) => steps[i].has(step))));
  return second ? {A:first,B:second} : {A:first};
}

function editCalculation(key) {
  const existing = state.calculations.get(key);
  const blocked = dependents(state.calculations,key);
  function availableSources() {
    return [...rawKeys(), ...state.calculations.keys()].filter(id => !blocked.has(id) &&
      (!state.hiddenPanels.has(id) || Object.values(existing?.inputs ?? {}).includes(id)))
      .sort((a,b) => priority(a) - priority(b) || panelName(a).localeCompare(panelName(b)));
  }
  let sources = availableSources();
  const dialog = $("calc-editor"), form = $("calc-form"), root = $("calc-inputs");
  const name = $("calc-name"), expression = $("calc-expression"), error = $("calc-error");
  const save = $("save-calc"), remove = $("delete-calc"), chart = $("calc-chart");
  const inputs = existing ? {...existing.inputs} : initialInputs(sources,selected(),panelPoints);
  name.value = existing?.name ?? "";
  expression.value = existing?.expression ?? (inputs.B ? "A + B" : "A");
  $("calc-title").textContent = tr(existing ? "editFormula" : "addPanel");
  save.textContent = tr(existing ? "save" : "addPanel");
  remove.hidden = !existing || Boolean(state.focus);
  let previewChart, frame;
  function clearPreview() {
    previewChart?.dispose();
    previewChart = null;
    chart.replaceChildren();
    $("calc-export").replaceChildren();
  }
  function preview() {
    error.textContent = $("calc-count").textContent = "";
    $("calc-label").textContent = name.value.trim() || expression.value;
    save.disabled = true;
    let parsed;
    try { parsed = parseFormula(expression.value); }
    catch { error.textContent = tr("formulaError"); return clearPreview(); }
    if (parsed.letters.some(letter => !inputs[letter])) {
      error.textContent = tr("formulaError");
      return clearPreview();
    }
    const runs = selected(), series = [], panel = state.panels?.get(key);
    let points = 0;
    for (const run of runs) {
      let raw = calculatePoints(parsed,inputs,source => formulaInput(run.id,source,panelPoints(run.id,source)));
      const axis = panel?.axes?.axis ?? "step";
      const customX = axis === "epoch" || axis.startsWith("metric:");
      if (customX) raw = projectX(raw,coordinatesFor(run.id,axis));
      if (!raw.length) continue;
      points += raw.length;
      const relative = axis === "relative";
      series.push({id:run.id,name:run.name,color:state.colors.get(run.id),
        startedAt:run.metadata?.started_at,created:run.created,
        continuousX:customX,points:raw,relative,get data() { return this.samples.data; }});
    }
    if (!series.length) {
      error.textContent = tr("noOverlap");
      return clearPreview();
    }
    for (const line of series) {
      const opts = effectiveSmoothing(panel,line.id,line.points,line.relative,null,null,false,key ?? "");
      Object.assign(line,opts,{label:smoothingLabel(opts),
        samples:traceData(line.points,opts.mode,opts.strength,line.relative,opts.adaptive?.jump)});
    }
    if (previewChart) previewChart.replaceSeries(series);
    else {
      const box = el("div","plot"), tip = el("div","tip");
      const badge = el("div","zoom-range");
      badge.append(el("span"));
      tip.hidden = true;
      box.append(el("canvas"),el("canvas","cursor"),tip,badge);
      chart.append(box);
      previewChart = drawChart(box,series,null,null);
    }
    const titleText = $("calc-label").textContent;
    const download = $("calc-export");
    if (!download.firstChild || download.dataset.title !== titleText) {
      download.dataset.title = titleText;
      download.replaceChildren(chartExportButton(previewChart,titleText,false,xTitle(state.panels?.get(key)?.axes?.axis ?? "step")));
    }
    const labels = new Set(series.map(line => line.label));
    $("calc-count").textContent = (labels.size > 1 ? tr("mixed") : series[0].label) + " · " + tr("formulaPreview",{n:series.length,total:runs.length,points});
    const title = name.value.trim();
    if (sources.some(id => panelName(id) === title) || state.hiddenPanels.has(title) ||
        [...state.calculations].some(([id,def]) => id !== key && def.name === title)) {
      error.textContent = tr("nameConflict");
      return;
    }
    save.disabled = !title;
    return {name:title,expression:expression.value.trim(),
      inputs:Object.fromEntries(parsed.letters.map(letter=>[letter,inputs[letter]]))};
  }
  function schedule() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(preview);
  }
  function updateChoices(select, value) {
    const choices = new Set(sources);
    if (value) choices.add(value);
    select.replaceChildren(...Array.from(choices,id => new Option(panelName(id),id)));
    select.value = value;
  }
  // A live refresh can add a run or its first metric while a formula is being
  // typed. Keep the same controls, draft, cursor and selected metric IDs.
  dialog.refreshSources = () => {
    const next = availableSources();
    if (next.length !== sources.length || next.some((id,i) => id !== sources[i])) {
      sources = next;
      for (const select of root.querySelectorAll("select")) updateChoices(select,inputs[select.dataset.letter]);
      $("add-source").disabled = Object.keys(inputs).length >= 26 || !sources.length;
    }
    schedule();
  };
  function renderInputs() {
    root.replaceChildren();
    const letters = Object.keys(inputs).sort();
    for (const letter of letters) {
      const row = el("div","row");
      const select = el("select");
      select.setAttribute("aria-label",tr("sources") + " " + letter);
      select.dataset.letter = letter;
      updateChoices(select,inputs[letter]);
      select.onchange = () => {inputs[letter]=select.value; schedule();};
      const drop = button(tr("removeSource") + " " + letter,"icon",()=>{
        delete inputs[letter];
        renderInputs();
      },"close");
      drop.disabled = letters.length === 1;
      row.append(el("b","",letter),select,drop);
      root.append(row);
    }
    $("add-source").disabled = letters.length >= 26 || !sources.length;
    $("calc-presets").hidden = !inputs.A || !inputs.B;
    schedule();
  }
  $("add-source").onclick = () => {
    const letter = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].find(l => !(l in inputs));
    inputs[letter] = sources.find(id => !Object.values(inputs).includes(id)) || sources[0];
    renderInputs();
  };
  $("calc-presets").replaceChildren(...["A + B","A − B","A × B","A ÷ B","(A + B) / 2"].map(text =>
    button(text,"soft",()=>{expression.value=text; schedule();})));
  name.oninput = expression.oninput = schedule;
  $("cancel-calc").onclick = () => dialog.close();
  function commit() {
    setPref("calculations",[...state.calculations]);
    for (const id of blocked) state.zoom.delete(id);
    dialog.close();
    render();
  }
  remove.onclick = () => {
    dialog.close();
    hidePanel(key);
  };
  form.onsubmit = e => {
    e.preventDefault();
    const draft = preview();
    if (!draft || save.disabled) return;
    const id = key ?? "Calculated/" + crypto.getRandomValues(new Uint32Array(4)).join("-");
    state.calculations.set(id,draft);
    if (!existing) {
      $("find-metric").value = "";
      state.folded.delete("Calculated");
      setPref("folded",[...state.folded]);
    }
    commit();
    if (!existing) {
      const panel = document.querySelector('[data-metric="'+id+'"]');
      panel?.scrollIntoView({block:"nearest"});
    }
  };
  dialog.onclose = () => {
    cancelAnimationFrame(frame);
    dialog.refreshSources = null;
    clearPreview();
  };
  dialog.showModal();
  renderInputs();
}
