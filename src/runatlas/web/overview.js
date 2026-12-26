"use strict";

function clockValues(run, now = Date.now() / 1000) {
  const meta = run.metadata;
  const end = meta.ended_at ?? (meta.active_since != null ? now : null);
  const runtime = meta.started_at != null && end != null ? Math.max(0, end - meta.started_at) : null;
  const tracked = meta.tracked_seconds == null ? null :
    meta.tracked_seconds + (meta.active_since == null ? 0 : Math.max(0, now - meta.active_since));
  return {runtime, tracked};
}

function elapsedLabel(seconds) {
  if (seconds == null) return "—";
  const parts = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, Math.floor(seconds) % 60];
  return parts.map(n => String(n).padStart(2, "0")).join(":");
}

function dateLabel(seconds) {
  return seconds == null ? null : new Date(seconds * 1000).toLocaleString(locale);
}

function timingLabels(run) {
  const runtime = el("span"), tracked = el("span");
  tracked.title = tr("trackInfo");
  function tick() {
    const value = clockValues(run);
    runtime.textContent = elapsedLabel(value.runtime);
    tracked.textContent = value.tracked == null ? "—" : (value.tracked / 3600).toLocaleString(locale, {
      minimumFractionDigits:2, maximumFractionDigits:4
    }) + " h";
  }
  tick();
  if (run.metadata.active_since != null) {
    const timer = setInterval(tick, 1000);
    disposers.push(() => clearInterval(timer));
  }
  return {runtime, tracked};
}

function propertyList(title, entries) {
  const section = el("section","properties"), list = el("dl");
  section.append(el("h3","",tr(title)),list);
  for (const [key,value] of entries) {
    const field = el("dd");
    if (value == null || value === "") {
      field.textContent = "—";
      field.title = tr("missingInfo");
    } else if (value instanceof Node) field.append(value);
    else field.textContent = value;
    list.append(el("dt","",tr(key)),field);
  }
  return section;
}

function overviewFields(run) {
  const meta = run.metadata;
  const {runtime,tracked} = timingLabels(run);
  const fields = el("div","overview-fields");
  fields.append(propertyList("overview", [
    ["author",meta.author], ["startTime",dateLabel(meta.started_at)], ["endTime",dateLabel(meta.ended_at)],
    ["runtime",runtime], ["tracked",tracked], ["step",run.last_step < 0 ? null : run.last_step],
    ["runPath",state.project + "/" + run.id], ["program",meta.program], ["tags",run.tags.join(", ")]
  ]), propertyList("hardware", [
    ["hostName",meta.hostname], ["osName",meta.os], ["pythonVersion",meta.python_version],
    ["gpuCount",meta.gpu_count], ["gpuType",meta.gpu_type], ["driver",meta.driver_version],
    ...(meta.gpu_error ? [["gpuError",el("span","gpu-error",meta.gpu_error)]] : []),
    ["cpuType",meta.cpu_type], ["cpuCount",meta.cpu_count],
    ["memory",meta.memory_bytes == null ? meta.memory_label : bytes(meta.memory_bytes)], ["executable",meta.python_executable]
  ]));
  return fields;
}

// A whole project has exact database page totals. For a subset we can only
// attribute the payload of each record, because a page can contain several runs.
function storageParts(report, runs = null) {
  const sum = key => runs.reduce((total,r) => total + r[key], 0);
  const data = runs ? sum("metrics") + sum("logs") + sum("meta") : report.database;
  const files = runs ? sum("files") : report.files;
  const versions = runs ? sum("versions") : report.versions;
  const metrics = runs ? sum("metrics") : report.metrics;
  const logs = runs ? sum("logs") : report.logs;
  const parts = metrics == null || logs == null ? [["dataBytes",data,"metrics"]] : [
    ["metricsBytes",metrics,"metrics"], ["consoleBytes",logs,"console"],
    [runs ? "metaBytes" : "otherBytes",data - metrics - logs,"other"]
  ];
  parts.push(["files",files,"files"]);
  return {parts, data, files, versions, total:data + files};
}

function drawStorage(report, runs) {
  const {parts,data,files,versions,total} = storageParts(report,runs);
  const panel = el("div","storage-chart"), pie = el("div","storage-pie");
  const center = el("div","pie-center");
  center.append(el("span","caption",tr(runs ? "estimated" : "totalBytes")),el("strong","",bytes(total)));
  pie.append(center);
  const legend = el("div","storage-legend"), stops = [];
  let offset = 0;
  for (const [label,size,color] of parts) {
    const pct = total ? size * 100 / total : 0;
    if (size) stops.push("var(--slice-" + color + ") " + offset + "% " + (offset + pct) + "%");
    offset += pct;
    const item = el("div","storage-entry");
    const dot = el("i");
    dot.style.backgroundColor = "var(--slice-" + color + ")";
    const percent = pct > 0 && pct < .1 ? "<0.1%" : pct.toFixed(1) + "%";
    item.title = size.toLocaleString(locale) + " B";
    item.append(dot,el("span","",tr(label)),el("b","",bytes(size)),el("span","caption",percent));
    legend.append(item);
  }
  if (stops.length) pie.style.setProperty("--slices","conic-gradient(" + stops.join(",") + ")");
  panel.append(pie,legend);
  const totals = el("div","storage-totals");
  for (const [key,value] of [["dataBytes",data],["files",files]]) {
    const cell = el("div","row");
    cell.append(el("span","",tr(key)),el("strong","",bytes(value)));
    cell.title = value.toLocaleString(locale) + " B";
    totals.append(cell);
  }
  const note = tr(runs ? "estimateNote" : "dbNote") + " " + tr("uploadNote") +
    (!runs && report.trash_count ? " " + tr("trashStorage",{n:report.trash_count}) : "");
  $("storage-content").replaceChildren(panel,totals,el("p","caption",tr("fileVersions",{n:versions})),el("p","caption",note));
  if (report.database_path) {
    const location = el("div","storage-location");
    const path = el("code","",report.database_path);
    const heading = el("div","row");
    heading.append(el("strong","",tr("projectLogPath")),guideCopy(path,tr("copyPath")));
    location.append(heading,path);
    totals.after(location);
  }
}

function openStorage(id = "") {
  const dialog = $("storage-dialog"), scope = $("storage-scope"), content = $("storage-content");
  const project = state.project, refreshButton = $("storage-refresh");
  const controller = new AbortController();
  dialog.onclose = () => { controller.abort(); scope.onchange = refreshButton.onclick = null; };
  async function loadStorage() {
    scope.disabled = refreshButton.disabled = true;
    content.textContent = tr("calcStorage");
    try {
      const response = await apiResponse("/api/projects/" + project + "/storage", null, "GET", controller.signal);
      const report = await response.json();
      if (controller.signal.aborted) return;
      const ids = new Set(state.runs.filter(visibleRun).map(r => r.id));
      const visible = report.runs.filter(r => ids.has(r.id));
      scope.replaceChildren(new Option(tr("projectTotal",{n:report.runs.length}),""),
        new Option(tr("visibleTotal",{n:visible.length}),":visible"),
        ...report.runs.map(r => new Option(r.name + " · " + r.id, r.id)));
      scope.value = id;
      scope.onchange = () => {
        id = scope.value;
        drawStorage(report, !id ? null : id === ":visible" ? visible : report.runs.filter(r => r.id === id));
      };
      scope.onchange();
    } catch (e) {
      if (!controller.signal.aborted) content.textContent = e.message;
    } finally {
      if (!controller.signal.aborted) scope.disabled = refreshButton.disabled = false;
    }
  }
  scope.replaceChildren();
  refreshButton.onclick = loadStorage;
  dialog.showModal();
  loadStorage();
}
