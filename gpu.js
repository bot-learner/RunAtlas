"use strict";

// GPU samples use wall time. They never enter the optimizer step axis or the
// calculated training panels. Keep only the current run in the browser.
const gpuMetrics = {
  utilization_pct: "gpuUtilization",
  temperature_c: "gpuTemp",
  memory_used_pct: "gpuMemoryPct",
  memory_used_mib: "gpuMemoryUsed",
  memory_io_pct: "gpuMemoryIo",
  power_w: "gpuPower",
  clock_mhz: "gpuClock",
  fan_pct: "gpuFan"
};
let gpuHistory;

function collectGpuSamples(history, {started_at, samples}, hidden) {
  for (const [stamp,devices] of samples) {
    if (stamp <= history.last) continue;
    history.last = stamp;
    history.count++;
    for (const [index,values] of Object.entries(devices)) {
      const id = "gpu-" + index;
      if (!history.cards.has(id)) {
        history.cards.set(id, {id, name:"GPU " + index, index, series:new Map(),
          color:curveColors[history.cards.size % curveColors.length]});
      }
      const device = history.cards.get(id);
      for (const [key,value] of Object.entries(values)) {
        if (!Object.hasOwn(gpuMetrics,key)) continue;
        const metric = "@gpu/" + key;
        if (hidden?.has(metric)) continue;
        if (!device.series.has(metric)) device.series.set(metric,[]);
        device.series.get(metric).push([Math.max(0,stamp-started_at), value]);
      }
    }
  }
}

async function fetchGpuSamples(generation) {
  const path = url(state.focus) + "/gpu";
  const cached = gpuHistory?.path === path;
  const history = cached ? gpuHistory :
    {path,last:-1,count:0,cards:new Map()};
  const exclude = Object.keys(gpuMetrics).filter(key => state.hiddenGpu.has("@gpu/" + key));
  const request = path + "?after=" + history.last + (exclude.length ? "&exclude=" + exclude.join(",") : "");
  const data = cached ? await api(request) :
    (await loadWithProgress([request],generation,"loadingGpu"))[0];
  if (generation !== state.generation) return false;
  gpuHistory = history;
  collectGpuSamples(history,data,state.hiddenGpu);
  // An empty first response must also replace the loading bar after a retry.
  return !cached || data.samples.length > 0;
}

function panelRuns() {
  return state.tab === "gpu" ? [...gpuHistory.cards.values()] : selected();
}

function lineColor(id) {
  return state.tab === "gpu" ? gpuHistory.cards.get(id)?.color : state.colors.get(id);
}

function gpuCSV(history) {
  const rows = ["gpu,elapsed_seconds,metric,value"];
  for (const device of history.cards.values()) {
    for (const [key,points] of device.series) {
      for (const [second,value] of points) rows.push([device.index,second,key.slice(5),value].join(","));
    }
  }
  return rows.join("\n") + "\n";
}

async function exportGpu(run) {
  try {
    let history = gpuHistory;
    // A deliberate export includes every sensor, regardless of the chart layout.
    if (state.hiddenGpu.size) {
      history = {last:-1,count:0,cards:new Map()};
      collectGpuSamples(history,await api(url(run.id) + "/gpu"));
    }
    downloadExport(new Blob([gpuCSV(history)],{type:"text/csv"}),run.id+"-gpu.csv");
  } catch (error) {
    message(error.message);
  }
}

function gpuPanelKeys() {
  if (!gpuHistory?.cards.size) return [];
  const devices = panelRuns();
  return Object.keys(gpuMetrics).map(metric => "@gpu/" + metric)
    .filter(key => !state.hiddenGpu.has(key) && devices.some(device => device.series.has(key)));
}

function updateGpuSummary(bar,run) {
  bar.querySelector("strong").textContent = run.metadata.gpu_type || "GPU";
  bar.querySelector(".count").textContent = gpuHistory.cards.size;
  bar.querySelector(".readings").textContent = tr("gpuReadings",{n:gpuHistory.count});
  bar.querySelector(".updated").textContent = tr("updated") + " " + new Date(1000*gpuHistory.last).toLocaleTimeString(locale);
  const warning = bar.querySelector(".gpu-error");
  const error = run.metadata.gpu_error;
  warning.hidden = !error;
  warning.textContent = error ? tr("gpuError") + " · " + error : "";
}

function renderGpu(content,keys) {
  const run = current();
  if (gpuHistory?.path !== url(run.id) + "/gpu") {
    return metricProgress(true,"loadingGpu");
  }
  if (!gpuHistory.cards.size) {
    if (run.metadata.gpu_error) {
      const panel = empty(tr("gpuError"),run.metadata.gpu_error);
      panel.classList.add("gpu-failed");
      panel.setAttribute("role","status");
      return panel;
    }
    if (run.status === "running" && run.metadata.gpu_count !== 0) {
      return metricProgress(false,"waitingGpu","gpuMissing");
    }
    return empty(tr("noGpuSamples"),tr("gpuMissing"));
  }
  const bar = el("div","row gpu-summary");
  bar.append(el("strong"),el("span","count"),el("span","readings"),el("span","updated"),
    el("div","spacer"),button("CSV","action",()=>exportGpu(run),"download"),el("div","gpu-error"));
  bar.lastElementChild.setAttribute("role","status");
  updateGpuSummary(bar,run);
  const grid = el("div","grid gpu-grid");
  bindPanelSorting([], {resizeOnly:true});
  for (const key of keys) mountPanel(grid,key);
  if (!grid.childElementCount && state.hiddenGpu.size) {
    hiddenEmpty();
    content.prepend(bar);
  } else content.replaceChildren(bar,el("p","gpu-note",tr("gpuNote")),grid);
}
