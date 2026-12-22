"use strict";

// Bulk selection is independent from the eyes that control chart visibility.
function toggleSelection(selection, runs, checked) {
  for (const {id} of runs) {
    if (checked) selection.add(id);
    else selection.delete(id);
  }
}

function syncCheck(check, selection, runs) {
  const count = runs.filter(r => selection.has(r.id)).length;
  check.disabled = !runs.length;
  check.checked = count > 0 && count === runs.length;
  check.indeterminate = count > 0 && count < runs.length;
}

function batchCheckbox(run, page, matches) {
  const check = el("input","batch-check");
  check.type = "checkbox";
  check.value = run.id;
  check.checked = state.batch.has(run.id);
  check.setAttribute("aria-label",run.name + " · " + run.id);
  check.onchange = () => {
    toggleSelection(state.batch,[run],check.checked);
    syncBatch(page,matches);
  };
  return check;
}

function syncBatch(page, matches) {
  const bin = $("open-trash"), badge = bin.querySelector("b"), toggle = $("select-runs");
  bin.disabled = !state.project;
  badge.hidden = !state.trashCount;
  badge.textContent = state.trashCount;
  toggle.disabled = !state.runs.length;
  toggle.setAttribute("aria-pressed",!!state.batch);
  toggle.querySelector("span").textContent = tr(state.batch ? "cancel" : "bulkDelete");
  toggle.title = tr(state.batch ? "cancel" : "selectRuns");
  $("all").hidden = !!state.batch;
  $("batch-actions").hidden = $("batch-page").hidden = !state.batch;
  if (!state.batch) return;
  const all = $("batch-page"), select = $("batch-matches");
  syncCheck(all,state.batch,page);
  all.onchange = () => {
    toggleSelection(state.batch,page,all.checked);
    showRuns();
  };
  const clear = matches.every(r => state.batch.has(r.id));
  select.textContent = tr(clear ? "clearAll" : "selectTotal",{n:matches.length});
  select.disabled = !matches.length && !state.batch.size;
  select.onclick = () => {
    if (clear) state.batch.clear();
    else toggleSelection(state.batch,matches,true);
    showRuns();
  };
  $("batch-count").textContent = tr("batchCount",{n:state.batch.size});
  $("batch-delete").disabled = !state.batch.size;
}

function bindTrash() {
  $("select-runs").onclick = () => {
    state.batch = state.batch ? null : new Set();
    showRuns();
  };
  $("batch-delete").onclick = () => openTrash(false);
  $("open-trash").onclick = () => openTrash(true);
}

// The move dialog reviews the complete selection, including other pages.
// Restore starts empty and uses a fresh server snapshot of this project's trash.
async function openTrash(restore) {
  const project = state.project, base = "/api/projects/" + project;
  const dialog = $("trash-dialog"), list = $("trash-list"), all = $("trash-all");
  const search = $("trash-search"), error = $("trash-error"), submit = $("trash-submit");
  const cancel = $("trash-cancel"), close = dialog.querySelector(".icon");
  const chosen = new Set(restore ? [] : state.batch);
  let runs = restore ? [] : state.runs.filter(r => chosen.has(r.id));
  let matches = [], busy = false;
  const controller = new AbortController();
  const {signal} = controller;
  $("trash-title").textContent = tr(restore ? "trash" : "moveToTrash");
  $("trash-project").textContent = project;
  $("trash-find").hidden = $("restore-matches").hidden = !restore;
  $("trash-warning").hidden = !runs.some(r => r.status === "running");
  cancel.textContent = tr(restore ? "close" : "cancel");
  submit.classList.toggle("danger",!restore);
  submit.replaceChildren(icon(restore ? "restore" : "trash"),tr(restore ? "restoreRuns" : "moveToTrash"));
  search.value = error.textContent = $("trash-count").textContent = "";
  cancel.disabled = close.disabled = false;
  all.disabled = submit.disabled = true;
  list.textContent = "";
  cancel.onclick = () => dialog.close();
  dialog.oncancel = e => {if (busy) e.preventDefault();};
  dialog.onclose = () => controller.abort();

  function sync() {
    syncCheck(all,chosen,matches);
    $("trash-count").textContent = restore ? tr("selectedRuns",{n:chosen.size,total:runs.length}) :
      tr("batchCount",{n:chosen.size});
    submit.disabled = busy || !chosen.size;
  }
  function draw() {
    const query = search.value.trim().toLowerCase();
    matches = runs.filter(r => (r.name + " " + r.id).toLowerCase().includes(query));
    all.nextElementSibling.textContent = tr(query ? "selectMatches" : "selectAll");
    list.replaceChildren(...matches.map(run => {
      const item = el(restore ? "label" : "div","row export-item");
      if (restore) {
        const check = el("input");
        check.type = "checkbox";
        check.value = run.id;
        check.checked = chosen.has(run.id);
        check.onchange = () => {
          toggleSelection(chosen,[run],check.checked);
          sync();
        };
        item.append(check);
      }
      const label = el("span","export-name");
      label.append(el("span","run-text",run.name),el("small","caption",run.id));
      if (restore) {
        const expires = el("small","expires",tr("expiresAt",{date:dateLabel(run.expires_at)}));
        expires.title = tr("deletedAt",{date:dateLabel(run.deleted_at)});
        label.append(expires);
      }
      item.title = run.name + " · " + run.id;
      item.append(label,status(run));
      return item;
    }));
    if (!matches.length) list.append(el("div","no-logs",tr(runs.length ? "noMatchingRuns" : "emptyTrash")));
    sync();
  }
  search.oninput = draw;
  all.onchange = () => {
    toggleSelection(chosen,matches,all.checked);
    draw();
  };
  submit.onclick = async () => {
    if (busy || !chosen.size || state.project !== project) return;
    busy = true;
    dialog.setAttribute("aria-busy","true");
    cancel.disabled = close.disabled = submit.disabled = true;
    error.textContent = "";
    try {
      await apiResponse(base + (restore ? "/restore" : "/trash"), {runs:[...chosen]}, "POST", signal);
      if (signal.aborted || state.project !== project) return;
      if (!restore) state.batch = null;
      state.zoom.clear();
      dialog.close();
      await refresh(true);
    } catch (e) {
      if (!signal.aborted) {
        error.textContent = e.message.includes("Selection changed") ? tr("staleSelection") : e.message;
        busy = cancel.disabled = close.disabled = false;
        sync();
      }
    } finally {
      dialog.removeAttribute("aria-busy");
    }
  };
  dialog.showModal();
  if (!restore) {
    draw();
    cancel.focus();
    return;
  }
  list.append(el("div","no-logs",tr("loadingTrash")));
  search.focus();
  try {
    const response = await apiResponse(base + "/trash",null,"GET",signal);
    const data = await response.json();
    if (signal.aborted) return;
    runs = data.runs;
    draw();
  } catch (e) {
    if (!signal.aborted) {
      list.replaceChildren();
      error.textContent = e.message;
    }
  }
}
