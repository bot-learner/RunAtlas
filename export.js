"use strict";

// Ask for the local destination during the click gesture, before any network wait.
// The server only receives the project, run IDs and format, never a client path.
async function saveMetrics(path, filename, data, signal, report) {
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
  signal?.throwIfAborted();
  const response = await apiResponse(path, data, "POST", signal);
  signal?.throwIfAborted();
  if (!response.body) throw new Error(tr("exportIncomplete"));
  if (destination) {
    const writable = await destination.createWritable();
    await exportStream(response,signal,report).pipeTo(writable,{signal});
    signal?.throwIfAborted();
    // pipeTo resolves only after the file writer has closed successfully.
    exportNotice("exportSaved",destination.name || filename);
  } else {
    const body = exportStream(response,signal,report);
    // Browsers can mask an interrupted response as a generic fetch error.
    const type = response.headers.get("Content-Type") || mime;
    const blob = await new Response(body,{headers:{"Content-Type":type}}).blob().catch(error => {
      signal?.throwIfAborted();
      throw new Error(tr("exportIncomplete"),{cause:error});
    });
    signal?.throwIfAborted();
    downloadExport(blob,filename);
  }
}

function exportStream(response, signal, report) {
  const {body,headers} = response;
  if (!report || !globalThis.TransformStream) return body;
  // Fetch exposes decoded bytes, but Content-Length may describe a compressed body.
  const encoding = headers.get("Content-Encoding");
  const total = encoding && encoding !== "identity" ? 0 : Number(headers.get("Content-Length")) || 0;
  let received = 0;
  report(received,total);
  return body.pipeThrough(new TransformStream({
    transform(chunk,controller) {
      received += chunk.byteLength;
      report(received,total);
      controller.enqueue(chunk);
    },
    flush() {
      if (total && received !== total) throw new Error(tr("exportIncomplete"));
      report(received,total,true);
    }
  }), {signal});
}

function exportNotice(key, detail) {
  showNotice(key, detail, key === "exportFailed");
}

function showNotice(key, detail, failed = false) {
  const stack = $("export-notices");
  const notice = el("div","row export-notice" + (failed ? " failed" : ""));
  const text = el("div");
  text.append(el("strong","",tr(key)),el("div","caption",detail));
  notice.append(icon(failed ? "info" : "check"),text);
  stack.append(notice);
  // A background request can finish over another modal. Keep the notice
  // independent of both that modal and the workspace's refresh messages.
  if (stack.showPopover) {
    if (stack.matches(":popover-open")) stack.hidePopover();
    stack.showPopover();
  }
  setTimeout(() => {
    notice.remove();
    if (!stack.childElementCount) stack.hidePopover?.();
  },failed ? 8000 : 4500);
}

function downloadExport(blob,filename) {
  downloadBlob(blob,filename);
  exportNotice("exportDownloaded",filename);
}

function downloadBlob(blob,filename) {
  const anchor = document.createElement("a");
  anchor.download = filename;
  anchor.href = URL.createObjectURL(blob);
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 30000);
}

// The task owns its progress elements. Moving them out of the dialog lets
// the next export start independently, even for the same project or filename.
function exportProgress(filename, controller) {
  const root = el("div","export-task");
  const row = el("div","row"), name = el("strong","",filename);
  const amount = el("span","caption",tr("exportPreparing"));
  const track = el("div","metric-track"), fill = el("span");
  name.title = filename;
  track.setAttribute("role","progressbar");
  track.setAttribute("aria-label",tr("exporting") + " " + filename);
  track.append(fill);
  row.append(name,amount);
  const hint = el("div","caption",tr("exportHint"));
  root.append(row,track,hint);
  $("export-progress").replaceChildren(root);
  let frame, latest;
  function report(received,total,saving = false) {
    latest = {received,total,saving};
    if (frame != null) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      const {received,total,saving} = latest;
      if (total > 0) {
        const percent = Math.min(100,Math.floor(received * 100 / total));
        track.setAttribute("aria-valuenow",percent);
        fill.style.transform = "scaleX(" + percent / 100 + ")";
        amount.textContent = bytes(received) + " / " + bytes(total) + " · " + percent + "%";
      } else amount.textContent = tr("exporting") + " " + bytes(received);
      if (saving) amount.textContent = tr("exportSaving");
    });
  }
  function background() {
    hint.remove();
    const cancel = button(tr("cancelExport"),"soft",() => controller.abort());
    cancel.type = "button";
    cancel.dataset.i18n = "cancelExport";
    root.append(cancel);
    $("export-background").append(root);
  }
  function remove() {
    cancelAnimationFrame(frame);
    root.remove();
  }
  return {report,background,remove};
}

function openExport(runId) {
  const project = state.project, runs = state.runs;
  const chosen = new Set(runId ? [runId] : selected().map(run => run.id));
  const dialog = $("export-dialog"), form = $("export-form"), fields = $("export-fields");
  const search = $("export-search"), all = $("export-all"), list = $("export-list");
  const error = $("export-error"), save = $("export-save");
  const close = $("export-close"), cancel = $("export-cancel");
  let task;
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
    close.title = tr(fields.disabled ? "exportBackground" : "close");
    close.setAttribute("aria-label",close.title);
    cancel.textContent = tr(fields.disabled ? "cancelExport" : "cancel");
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
  cancel.onclick = () => {
    task?.controller.abort();
    dialog.close();
  };
  // The title-bar X, Escape and in-app navigation only dismiss the view.
  const current = () => dialog.open && form.onsubmit === submit;
  dialog.addEventListener("close",function detach() {
    // A queued close event can arrive after the next dialog has opened.
    if (current()) return;
    dialog.removeEventListener("close",detach);
    if (task && !task.controller.signal.aborted) task.progress.background();
  });

  async function submit(event) {
    event.preventDefault();
    if (save.disabled || task) return;
    const format = form.elements.format.value;
    const ids = runs.filter(run => chosen.has(run.id)).map(run => run.id);
    const report = $("export-report").checked;
    const filename = project + "-metrics." + (report ? "zip" : format);
    const controller = new AbortController();
    const progress = exportProgress(filename,controller);
    task = {controller,progress};
    fields.disabled = true;
    error.textContent = "";
    sync();
    try {
      await saveMetrics("/api/projects/" + project + "/export",filename,
        {runs:ids,format,...(report ? {report:true,language:locale} : {})},controller.signal,progress.report);
      if (current()) dialog.close();
    } catch (e) {
      if (controller.signal.aborted || e.name === "AbortError") return;
      if (current()) error.textContent = e.message;
      else exportNotice("exportFailed",filename + " · " + e.message);
    } finally {
      progress.remove();
      task = null;
      if (current()) {
        fields.disabled = false;
        sync();
      }
    }
  }
  form.onsubmit = submit;
  draw();
  dialog.showModal();
  search.focus();
}
