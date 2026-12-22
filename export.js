"use strict";

// Ask for the local destination during the click gesture, before any network wait.
// The server only receives the project, run IDs and format, never a client path.
async function saveMetrics(path, filename, data, signal) {
  const ext = filename.endsWith(".zip") ? "zip" : "csv";
  const mime = ext === "zip" ? "application/zip" : "text/csv";
  let destination;
  if (window.showSaveFilePicker) {
    try {
      destination = await window.showSaveFilePicker({
        id:"runatlas-metrics", suggestedName:filename,
        types:[{description:ext.toUpperCase(), accept:{[mime]:["." + ext]}}]
      });
    } catch (e) {
      // Embedded browsers may expose the picker but block it. Respect explicit cancellation.
      if (e.name !== "SecurityError" && e.name !== "NotSupportedError") throw e;
    }
  }
  const response = await apiResponse(path, data, "POST", signal);
  if (destination) {
    const writable = await destination.createWritable();
    return response.body.pipeTo(writable, {signal});
  }
  downloadBlob(await response.blob(),filename);
}

function downloadBlob(blob,filename) {
  const anchor = document.createElement("a");
  anchor.download = filename;
  anchor.href = URL.createObjectURL(blob);
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 30000);
}

function openExport(runId) {
  const project = state.project, runs = state.runs;
  const chosen = new Set(runId ? [runId] : selected().map(run => run.id));
  const dialog = $("export-dialog"), form = $("export-form"), fields = $("export-fields");
  const search = $("export-search"), all = $("export-all"), list = $("export-list");
  const error = $("export-error"), save = $("export-save");
  const controller = new AbortController();
  const saveLabel = window.showSaveFilePicker ? "saveAs" : "download";
  let matches;
  form.reset();
  fields.disabled = false;
  $("export-project").textContent = project;
  $("export-fallback").hidden = Boolean(window.showSaveFilePicker);
  error.textContent = "";

  function sync() {
    const count = matches.filter(run => chosen.has(run.id)).length;
    all.disabled = matches.length === 0;
    all.checked = count > 0 && count === matches.length;
    all.indeterminate = count > 0 && count < matches.length;
    $("export-count").textContent = tr("selectedRuns", {n:chosen.size, total:runs.length});
    save.disabled = fields.disabled || chosen.size === 0;
    save.querySelector("span").textContent = tr(fields.disabled ? "exporting" : saveLabel);
  }

  function draw() {
    const query = search.value.trim().toLowerCase();
    matches = runs.filter(run => matchesRun(run, query));
    all.nextElementSibling.textContent = tr(query ? "selectMatches" : "selectAll");
    list.replaceChildren(...matches.map(run => {
      const item = el("label", "row export-item");
      const check = el("input");
      check.type = "checkbox";
      check.value = run.id;
      check.checked = chosen.has(run.id);
      check.onchange = () => {
        if (check.checked) chosen.add(run.id);
        else chosen.delete(run.id);
        sync();
      };
      const dot = el("i", "run-color");
      setCurveColor(dot, state.colors.get(run.id));
      const label = el("span", "export-name");
      label.append(el("span", "run-text", run.name), el("small", "caption", run.id));
      item.title = [run.name, run.id, run.notes].filter(Boolean).join("\n");
      item.append(check, dot, label, status(run));
      return item;
    }));
    if (!matches.length) list.append(el("div", "no-logs", tr("noMatchingRuns")));
    sync();
  }
  search.oninput = draw;
  all.onchange = () => {
    for (const run of matches) {
      if (all.checked) chosen.add(run.id);
      else chosen.delete(run.id);
    }
    draw();
  };
  $("export-cancel").onclick = () => dialog.close();
  dialog.onclose = () => controller.abort();
  form.onsubmit = async event => {
    event.preventDefault();
    if (save.disabled) return;
    const format = form.elements.format.value;
    const ids = runs.filter(run => chosen.has(run.id)).map(run => run.id);
    fields.disabled = true;
    error.textContent = "";
    sync();
    try {
      await saveMetrics("/api/projects/" + project + "/export", project + "-metrics." + format,
        {runs:ids, format}, controller.signal);
      if (!controller.signal.aborted) dialog.close();
    } catch (e) {
      if (controller.signal.aborted) return;
      if (e.name !== "AbortError") error.textContent = e.message;
      fields.disabled = false;
      sync();
    }
  };
  draw();
  dialog.showModal();
  search.focus();
}
