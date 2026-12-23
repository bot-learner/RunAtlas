"use strict";

function refreshSeconds(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 3600 ? n : 5;
}

const intervalKey = "runatlas:refresh-seconds";
let seconds = refreshSeconds(localStorage.getItem(intervalKey));

function renderInterval() {
  const label = n => tr("shortSeconds", {n});
  const toggle = $("refresh-interval");
  toggle.querySelector("span").textContent = label(seconds);
  toggle.setAttribute("aria-label", tr("interval") + " · " + label(seconds));
  for (const choice of $("interval-presets").children) {
    choice.textContent = label(choice.value);
    choice.setAttribute("aria-pressed", Number(choice.value) === seconds);
  }
}

function canRefresh() {
  if (document.documentElement?.classList.contains("revealing")) return false;
  if (globalThis.CSS?.supports("selector(select:open)") && document.querySelector("select:open")) return false;
  return state.auto && !document.hidden && !document.body?.classList.contains("sorting") && !document.querySelector(
    "dialog[open]:not(#calc-editor), .plot canvas:active, #page-options:popover-open, #run-menu:popover-open, .chart-menu:popover-open, .legend-menu:popover-open"
  ) && document.activeElement?.tagName !== "TEXTAREA";
}

async function manualRefresh() {
  const control = $("refresh");
  if (control.hasAttribute("aria-busy")) return;
  control.setAttribute("aria-busy", "true");
  const glyph = control.querySelector("svg");
  const duration = motionDuration(560);
  const spin = !reducedMotion() &&
    glyph.animate([{transform:"rotate(0)"}, {transform:"rotate(1turn)"}], {duration, iterations:Infinity});
  try {
    await refresh(true);
  } finally {
    // Finish the current revolution, even when the local API responds immediately.
    if (spin) spin.effect.updateTiming({iterations:Math.floor(spin.currentTime / duration) + 1});
    control.removeAttribute("aria-busy");
  }
}

function positionBelow(menu, anchor) {
  const rect = anchor.getBoundingClientRect();
  menu.style.top = rect.bottom + 8 + "px";
  menu.style.right = Math.max(8, Math.min(innerWidth - rect.right, innerWidth - parseFloat(getComputedStyle(menu).width) - 8)) + "px";
}

function bindLanguageMenu(select) {
  const toggle = $("language"), menu = $("language-menu");
  const items = [...menu.querySelectorAll("button:enabled")];
  bindMenuKeys(menu, items, toggle);
  menu.onbeforetoggle = e => {
    if (e.newState === "open") positionBelow(menu, toggle);
  };
  menu.ontoggle = e => {
    if (e.newState === "open") menu.querySelector('[aria-checked="true"]').focus({preventScroll:true});
  };
  for (const item of items) {
    item.onclick = () => {
      menu.hidePopover();
      toggle.focus({preventScroll:true});
      if (item.value !== locale) select(item.value);
    };
  }
}

function activeView(view) {
  if (view.focus) return view.runs.some(r => r.id === view.focus && r.status === "running");
  if (view.project) return view.runs.some(r => r.status === "running");
  return view.projects.some(p => p.running > 0);
}

let scheduleRefresh;
function bindRefreshControls() {
  const options = $("refresh-options"), field = $("seconds");
  const auto = $("auto");
  let timer, watch, cursor;

  function tick() {
    if (!state.auto) return;
    if (canRefresh() && !syncing) refresh();
    else timer = setTimeout(tick, 1000);
  }
  function stopWatching() {
    watch?.close();
    watch = null;
  }
  function watchStarts() {
    // The static demo has no server-side jobs or event stream.
    if (globalThis.runatlasDemo) return;
    const query = new URLSearchParams({after:cursor});
    if (state.project) query.set("project",state.project);
    const path = "/api/activity?" + query;
    if (watch?.path === path) return;
    stopWatching();
    const subscription = {path};
    watch = subscription;
    function wake() {
      if (watch !== subscription) return;
      stopWatching();
      tick();
    }
    if (!identity && !sessionStorage.getItem("token") && window.EventSource) {
      const events = new EventSource(path);
      subscription.close = () => events.close();
      events.onmessage = wake;
      return;
    }
    // EventSource cannot send the bearer or account headers. Keep credentials out of the URL.
    const controller = new AbortController();
    subscription.close = () => controller.abort();
    apiResponse(path,null,"GET",controller.signal).then(async response => {
      const stream = response.body.pipeThrough(new TextDecoderStream());
      const reader = stream.getReader();
      let text = "";
      while (true) {
        const {done,value} = await reader.read();
        if (done) throw new Error("Disconnected");
        text = (text + value).slice(-100);
        if (text.includes("data: changed")) return wake();
      }
    }).catch(() => {
      if (watch !== subscription) return;
      stopWatching();
      timer = setTimeout(scheduleRefresh,15000);
    });
  }
  scheduleRefresh = (next, failed = false) => {
    if (next) cursor = next;
    clearTimeout(timer);
    // A stale cursor would immediately wake us again after a failed refresh.
    const idle = state.auto && !failed && !!cursor && !activeView(state);
    const label = auto.querySelector("span");
    label.dataset.i18n = !state.auto ? "paused" : idle ? "idle" : "live";
    label.textContent = tr(label.dataset.i18n);
    auto.classList.toggle("idle",idle);
    auto.classList.toggle("paused",!state.auto);
    auto.setAttribute("aria-pressed",state.auto);
    if (idle) return watchStarts();
    stopWatching();
    if (state.auto) timer = setTimeout(tick, (failed ? Math.max(5,seconds) : seconds) * 1000);
  };
  window.addEventListener("pagehide", () => { clearTimeout(timer); stopWatching(); });
  window.addEventListener("pageshow", e => { if (e.persisted) scheduleRefresh(); });
  function setIntervalSeconds(n) {
    seconds = refreshSeconds(n);
    localStorage.setItem(intervalKey, String(seconds));
    renderInterval();
    options.hidePopover();
    scheduleRefresh();
  }
  for (const n of [1, 2, 5, 10, 30, 60]) {
    const choice = el("button");
    choice.type = "button";
    choice.value = n;
    choice.onclick = () => setIntervalSeconds(n);
    $("interval-presets").append(choice);
  }
  options.onbeforetoggle = event => {
    if (event.newState !== "open") return;
    field.value = seconds;
    positionBelow(options, $("refresh-interval"));
  };
  options.onsubmit = e => {
    e.preventDefault();
    setIntervalSeconds(field.value);
  };
  auto.onclick = () => {
    state.auto = !state.auto;
    scheduleRefresh();
    if (state.auto) refresh();
  };
  $("refresh").onclick = manualRefresh;
  renderInterval();
}

const maxRunPins = 10;
const runPinCount = () => state.runs.filter(r => r.pinned_at != null).length;

// Take the snapshot just before refresh replaces the rows. A run can appear
// twice (sidebar and table), with a different position in each list.
function prepareRunPin({id, pinned}) {
  const motion = !reducedMotion();
  const lists = ["#runs .run[data-id]", ".run-table tr[data-id]"];
  const positions = selector => {
    const map = new Map();
    for (const row of document.querySelectorAll(selector)) {
      const rect = row.getBoundingClientRect();
      if (rect.height) map.set(row.dataset.id, {row, top:rect.top});
    }
    return map;
  };
  const before = motion ? lists.map(positions) : [];
  if (pinned) state.runPage = 0;
  return () => {
    if (pinned) document.querySelector(".run-list").scrollTop = 0;
    if (!motion) return;
    lists.forEach((selector, index) => {
      const old = before[index];
      if (!old.size) return;
      for (const [key, {row, top}] of positions(selector)) {
        const previous = old.get(key);
        if (!previous) continue;
        const dy = previous.top - top;
        const active = key === id;
        if (!active && (Math.abs(dy) < 2 || Math.abs(dy) > 160)) continue;
        const from = {transform:`translateY(${dy}px)`};
        const to = {transform:"translateY(0)"};
        if (active) {
          // Keep the travelling row opaque over the rows sliding out of its way.
          from.zIndex = to.zIndex = 1;
          from.backgroundColor = "var(--wash)";
          to.backgroundColor = pinned ? "var(--wash)" : "var(--surface)";
          from.boxShadow = "0 4px 12px #102e4133";
          to.boxShadow = "0 0 0 #102e4100";
          row.querySelector(".run-pin svg").animate([
            {transform:"scale(.8) rotate(-15deg)"}, {transform:"scale(1.22)"}, {transform:"scale(1)"}
          ], {id:"pin-icon",duration:motionDuration(280), easing:"ease-out"});
        }
        row.animate([from,to], {
          id:active ? "pin-run" : "pin-neighbour", duration:motionDuration(active ? 380 : 300),
          easing:"cubic-bezier(.22,.72,.25,1)"
        });
      }
    });
  };
}

async function toggleRunPin(run) {
  const project = state.project;
  const pinned = run.pinned_at == null;
  try {
    if (pinned && runPinCount() >= maxRunPins) return message(tr("pinLimit"));
    await api(url(run.id), {pinned});
    if (project !== state.project) return;
    await refresh(true, {project, id:run.id, pinned});
  } catch (e) {
    if (project === state.project) message(e.message.includes("10 pinned") ? tr("pinLimit") : e.message);
  }
}

function runPinButton(run) {
  const pinned = run.pinned_at != null;
  const label = tr(pinned ? "unpinRun" : state.pinLimitReached ? "pinLimit" : "pinRun");
  const pin = button(label, "icon run-pin", () => toggleRunPin(run), "pin");
  pin.setAttribute("aria-pressed", pinned);
  pin.setAttribute("aria-label", label + " · " + run.name);
  pin.disabled = state.pinLimitReached && !pinned;
  return pin;
}

function runLabelTitle(run) {
  return [run.name, tr(run.status), tr("step") + " " + run.last_step].join(" · ");
}

function updateRunNote(label, run) {
  label.querySelector(".run-note")?.remove();
  const notes = run.notes.trim();
  if (notes) {
    const preview = el("span", "run-note", notes);
    preview.title = notes;
    label.append(preview);
  }
  label.setAttribute("aria-label", [run.name, notes].filter(Boolean).join(" · "));
}

// Both the sidebar and table operate on the immutable run ID, even when names are identical.
function appendRunLabel(row, container, run) {
  row.dataset.id = run.id;
  const label = button(run.name, "run-name", () => openRun(run.id));
  label.replaceChildren(el("span", "run-text", run.name));
  label.title = runLabelTitle(run);
  updateRunNote(label, run);
  const more = button(tr("runActions"), "icon run-more", () => showRunMenu(run, more), "more");
  more.setAttribute("aria-label", tr("runActions") + " · " + run.name);
  more.setAttribute("aria-haspopup", "menu");
  more.setAttribute("aria-controls", "run-menu");
  row.oncontextmenu = e => {
    e.preventDefault();
    showRunMenu(run, more, e);
  };
  const actions = el("div","row run-actions");
  actions.append(runPinButton(run), more);
  row.classList.toggle("run-pinned", run.pinned_at != null);
  container.append(label, actions);
}

function bindRunMenu() {
  const menu = $("run-menu");
  // Some browsers dispatch contextmenu before pointerup. Never use that release
  // to dismiss the menu opened by the very same right click.
  document.addEventListener("pointerdown", e => {
    if (menu.matches(":popover-open") && !menu.contains(e.target)) menu.hidePopover();
  }, true);
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && menu.matches(":popover-open")) menu.hidePopover();
  });
}

function showRunMenu(run, anchor, event) {
  // The row can outlive its original metadata after a background refresh.
  run = state.runs.find(r => r.id === run.id);
  if (!run) return;
  const menu = $("run-menu");
  const noteKey = run.notes.trim() || drafts.has(url(run.id)) ? "editNotes" : "addNotes";
  $("menu-name").textContent = run.name;
  const limited = run.pinned_at == null && state.pinLimitReached;
  $("pin-run").querySelector("span").textContent = tr(run.pinned_at != null ? "unpinRun" : limited ? "pinLimit" : "pinRun");
  $("pin-run").disabled = limited;
  $("edit-notes").querySelector("span").textContent = tr(noteKey);
  const items = [...menu.querySelectorAll("button")];
  for (const item of items) {
    item.onclick = e => {
      const rect = item.getBoundingClientRect();
      const point = e.detail ? {x:e.clientX, y:e.clientY} :
        {x:rect.left + rect.width / 2, y:rect.top + rect.height / 2};
      menu.hidePopover();
      if (item.id === "pin-run") toggleRunPin(run);
      else if (item.id === "export-run") openExport(run.id);
      else editRun(run, item.id === "rename-run" ? "renameRun" : noteKey, point);
    };
  }
  bindMenuKeys(menu, items, anchor);
  const rect = anchor.getBoundingClientRect();
  const pointer = event && (event.clientX || event.clientY);
  if (!menu.matches(":popover-open")) menu.showPopover();
  const x = pointer ? event.clientX : rect.right - menu.offsetWidth;
  const y = pointer ? event.clientY : rect.bottom + 4;
  menu.style.left = Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8)) + "px";
  menu.style.top = Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 8)) + "px";
  items[0].focus({preventScroll:true});
}

function showChartMenu(anchor, menu, items) {
  // Keep the popover inside its owning dialog when exporting an editor preview.
  anchor.after(menu);
  bindMenuKeys(menu,items,anchor);
  const close = event => {
    if (event.type === "scroll" && menu.contains(event.target)) return;
    if (menu.matches(":popover-open")) menu.hidePopover();
  };
  menu.ontoggle = e => {
    if (e.newState !== "closed") return;
    document.removeEventListener("scroll",close,true);
    window.removeEventListener("resize",close);
    anchor.setAttribute("aria-expanded","false");
    menu.remove();
  };
  menu.showPopover({source:anchor});
  anchor.setAttribute("aria-expanded","true");
  positionChartMenu(anchor,menu);
  items[0].focus({preventScroll:true});
  document.addEventListener("scroll",close,true);
  window.addEventListener("resize",close);
}

function positionChartMenu(anchor,menu) {
  menu.style.maxHeight = "";
  const rect = anchor.getBoundingClientRect();
  const left = Math.min(rect.right-menu.offsetWidth,innerWidth-menu.offsetWidth-8);
  const below = innerHeight - rect.bottom - 13, above = rect.top - 13;
  const up = menu.offsetHeight > below && above > below;
  if (menu.offsetHeight > Math.max(above,below)) menu.style.maxHeight = Math.max(above,below) + "px";
  const top = up ? rect.top-menu.offsetHeight-5 : rect.bottom+5;
  menu.style.left = Math.max(8,left)+"px";
  menu.style.top = Math.max(8,top)+"px";
}

function bindMenuKeys(menu, items, anchor) {
  menu.onkeydown = e => {
    if (menu.classList.contains("chart-download") && (e.key === "Tab" || e.target.tagName === "SELECT")) return;
    const index = items.indexOf(document.activeElement);
    if (["ArrowDown","ArrowUp","Home","End"].includes(e.key)) {
      e.preventDefault();
      const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 :
        (index + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      items[next].focus();
    } else if (e.key === "Tab" || e.key === "Escape") {
      e.preventDefault();
      menu.hidePopover();
      anchor.focus({preventScroll:true});
    }
  };
}

function placeEditor(dialog, field, point) {
  // Center the input under the click, then keep the entire dialog on screen.
  const clamp = (coord, size, limit) => {
    const gap = Math.max(0, Math.min(8, (limit - size) / 2));
    return Math.max(gap, Math.min(coord, limit - size - gap));
  };
  dialog.style.left = clamp(point.x - dialog.offsetWidth / 2, dialog.offsetWidth, innerWidth) + "px";
  dialog.style.top = clamp(point.y - field.offsetTop - field.offsetHeight / 2, dialog.offsetHeight, innerHeight) + "px";
}

function editRun(run, title, point) {
  const path = url(run.id);
  const rename = title === "renameRun";
  const dialog = $("run-editor"), form = $("run-form");
  const name = $("run-title"), notes = $("run-notes");
  const field = rename ? name : notes;
  const save = form.querySelector('[type="submit"]');
  const error = $("run-error");
  $("run-editor-title").textContent = tr(title);
  $("run-description").textContent = rename ? run.id : run.name;
  name.disabled = name.hidden = !rename;
  notes.disabled = notes.hidden = rename;
  field.readOnly = false;
  field.value = rename ? run.name : drafts.get(path) ?? run.notes;
  error.textContent = "";
  field.oninput = () => { save.disabled = rename && !name.value.trim(); };
  field.oninput();
  $("cancel-run").onclick = () => dialog.close();
  notes.onkeydown = e => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.isComposing) {
      e.preventDefault();
      form.requestSubmit();
    }
  };
  form.onsubmit = async function submit(e) {
    e.preventDefault();
    if (save.disabled) return;
    field.readOnly = save.disabled = true;
    error.textContent = "";
    if (!rename) {
      dialog.close();
      return saveRunNotes(run, notes.value);
    }
    try {
      await api(path, {name:name.value.trim()});
      // A pending response must not close a different run's editor.
      if (dialog.open && form.onsubmit === submit) dialog.close();
      await refresh(true);
    } catch (err) {
      if (!dialog.open || form.onsubmit !== submit) return message(err.message);
      error.textContent = err.message;
      field.readOnly = save.disabled = false;
    }
  };
  dialog.showModal();
  const position = () => placeEditor(dialog, field, point);
  position();
  const observer = new ResizeObserver(position);
  observer.observe(dialog);
  window.addEventListener("resize", position);
  dialog.addEventListener("close", () => {
    observer.disconnect();
    window.removeEventListener("resize", position);
  }, {once:true});
  field.focus({preventScroll:true});
  if (rename) name.select();
}
