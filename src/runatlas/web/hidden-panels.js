"use strict";

// Workspace and run charts share a layout. GPU charts have their own namespace.
function hiddenInView() {
  return state.tab === "gpu" ? state.hiddenGpu : state.hiddenPanels;
}

function syncHiddenButton() {
  const open = $("open-hidden"), count = hiddenInView().size;
  open.hidden = !count || Boolean(state.focus) || state.tab !== "workspace";
  open.querySelector(".count").textContent = count;
  open.setAttribute("aria-label",tr("hiddenPanels") + " (" + count + ")");
}

// Also prune runs outside the current selection and responses that were in
// flight before a panel was hidden. Only keep names for later cache checks.
function pruneMetrics() {
  if (!state.hiddenPanels.size) return;
  const excluded = excludedMetrics();
  for (const run of state.data.values()) {
    for (const key of excluded) {
      if (!Object.hasOwn(run.series,key)) continue;
      delete run.series[key];
      (run.omitted ??= []).push(key);
    }
  }
}

function needsMetrics(run, excluded) {
  const cached = state.data.get(run.id);
  return !cached || cached.revision !== run.revision || Boolean(cached.omitted?.some(key => !excluded.has(key)));
}

function panelMotion() {
  return !!$("open-hidden").animate && !reducedMotion();
}

// A long page can put the actual tray above the sticky header. Briefly echo
// the receipt inside the viewport instead of scrolling or moving the toolbar.
function receiptTarget(duration) {
  const tray = $("open-hidden"), rail = $("rail");
  const top = Math.max(document.querySelector("header").getBoundingClientRect().bottom,
    getComputedStyle(rail).flexDirection === "row" ? rail.getBoundingClientRect().bottom : 0);
  if (tray.getBoundingClientRect().top >= top) return tray;
  document.querySelector(".panel-receipt")?.remove();
  const receipt = el("div","panel-tray panel-receipt",tr("hiddenPanels"));
  receipt.setAttribute("aria-hidden","true");
  receipt.prepend(icon("archive"));
  receipt.append(el("span","count",hiddenInView().size));
  receipt.style.top = top + 10 + "px";
  receipt.style.right = "16px";
  document.body.append(receipt);
  const fade = receipt.animate([{opacity:0},{opacity:1,offset:.14},{opacity:1,offset:.82},{opacity:0}],
    {id:"panel-receipt",duration:duration + 620,fill:"forwards"});
  fade.onfinish = fade.oncancel = () => receipt.remove();
  return receipt;
}

function pulseTray(tray, delay) {
  const badge = tray.querySelector(".count");
  for (const node of [tray,badge]) {
    for (const active of node.getAnimations()) if (active.id === "tray-pulse") active.cancel();
    const scale = node === badge ? 1.32 : 1.055;
    node.animate([{transform:"scale(1)"},{transform:"scale(" + scale + ")"},{transform:"scale(1)"}],
      {id:"tray-pulse",delay,duration:motionDuration(260),easing:"ease-in-out"});
  }
}

// The removed chart is already disconnected. Reuse its painted canvas
// for the flight without drawing it again.
function flyToTray(card, from) {
  const duration = motionDuration(460), target = receiptTarget(duration);
  const to = target.getBoundingClientRect();
  const dx = to.left + to.width / 2 - (from.left + from.width / 2);
  const dy = to.top + to.height / 2 - (from.top + from.height / 2);
  const lift = Math.min(80,Math.abs(dx) * .14 + 18);
  card.inert = true;
  card.removeAttribute("data-metric");
  card.classList.add("panel-flight");
  for (const prop of ["left","top","width","height"]) card.style[prop] = from[prop] + "px";
  document.body.append(card);
  card.querySelector(".hide-panel svg").animate([
    {transform:"rotate(-14deg)"},{transform:"scale(1.4) rotate(14deg)"},{transform:"scale(.8)"}
  ],{id:"panel-trash",duration:motionDuration(200),easing:"ease-out"});
  const flight = card.animate([
    {transform:"translate(0,0) scale(1)",opacity:1},
    {transform:"translate(0,-5px) scale(.97)",offset:.2,opacity:1},
    {transform:`translate(${dx*.4}px,${dy*.4-lift}px) scale(.49)`,offset:.6,opacity:.96},
    {transform:`translate(${dx}px,${dy}px) scale(.045)`,opacity:0}
  ],{id:"panel-collect",duration,easing:"cubic-bezier(.42,0,.4,1)",fill:"forwards"});
  flight.onfinish = flight.oncancel = () => card.remove();
  pulseTray(target,duration * .78);
}

function revealPanel(card, index, origin) {
  // Keep bulk and scrolled-in restores local to their grid slots.
  let start = "translateY(-20px) scale(.93)";
  if (origin) {
    const box = card.getBoundingClientRect();
    const dx = origin.left + origin.width / 2 - (box.left + box.width / 2);
    const dy = origin.top + origin.height / 2 - (box.top + box.height / 2);
    start = `translate(${dx}px,${dy}px) scale(.12)`;
  }
  card.animate([
    {transform:start,opacity:0,zIndex:3},
    {transform:"translateY(2px) scale(1.01)",opacity:1,zIndex:3,offset:.8},
    {transform:"none",opacity:1,zIndex:3}
  ], {id:"panel-restore",duration:motionDuration(380),delay:Math.min(index,5)*42,
    easing:"cubic-bezier(.2,.65,.26,1)",fill:"backwards"});
}

function animateRestored(keys, origin) {
  const restored = new Set(keys);
  const top = workspaceTop();
  let index = 0, pending;
  for (const card of $("content").querySelectorAll(".card[data-metric]")) {
    if (!restored.has(card.dataset.metric)) continue;
    const box = card.getBoundingClientRect();
    if (box.bottom > top && box.top < innerHeight) {
      revealPanel(card,index++,keys.length === 1 ? origin : null);
    } else {
      pending ??= new IntersectionObserver(entries => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          pending.unobserve(entry.target);
          if (entry.target.isConnected && panelMotion()) revealPanel(entry.target,0);
        }
      },{rootMargin:`-${top}px 0px 0px 0px`});
      pending.observe(card);
    }
  }
  if (pending) disposers.push(() => pending.disconnect());
}

// Keep the other charts mounted, including their canvases and scroll anchors.
function detachPanel(card) {
  const dispose = mountedPanels.get(card)?.dispose;
  const index = disposers.indexOf(dispose);
  if (index < 0 || !card?.isConnected) return render();
  const grid = card.parentElement;
  disposers.splice(index,1);
  dispose();
  card.remove();
  const section = grid.closest(".panel-group");
  if (section) {
    if (grid.childElementCount) {
      section.dataset.first = grid.firstElementChild.dataset.metric;
      section.querySelector(".section-toggle .count").textContent = grid.childElementCount;
      setGridColumns(grid);
    } else section.remove();
  }
  // The last card may leave an empty search, folded sections, or a restore prompt.
  if (!$("content").querySelector(".card")) return render();
  if (state.tab !== "gpu") {
    pruneMetrics();
    const needed = requiredInputs();
    for (const cache of state.derived.values()) {
      for (const key of cache.keys()) if (!needed.has(key)) cache.delete(key);
    }
  }
  syncHiddenButton();
}

// Removing a row at the end can make the old scroll offset impossible. Keep
// only the extra room needed now, giving it back as the user scrolls upward.
let releasePanelSpace;
function preservePanelScroll(left, top) {
  const content = $("content"), main = content.parentElement;
  const limit = Math.max(0,document.scrollingElement.scrollHeight - innerHeight);
  if (top > limit && content.querySelector(".card")) {
    const base = innerHeight - (main.getBoundingClientRect().top + window.scrollY);
    // After repeated removals, keep some of the last row in view.
    const bounds = content.getBoundingClientRect();
    const bottom = bounds.bottom + window.scrollY;
    top = Math.min(top,Math.max(limit,bottom - workspaceTop() - 120));
    if (top > limit) {
      main.style.minHeight = Math.ceil(base + top) + "px";
      const shrink = () => {
        if (window.scrollY <= limit) return release();
        if (window.scrollY >= top) return;
        top = window.scrollY;
        main.style.minHeight = Math.ceil(base + top) + "px";
      };
      const release = () => {
        observer.disconnect();
        main.style.removeProperty("min-height");
        window.removeEventListener("scroll",shrink);
        window.removeEventListener("resize",release);
        releasePanelSpace = null;
      };
      // A metrics refresh can replace the entire grid without changing its
      // height. Keep the space across those redraws, but drop it on reflow.
      const observer = new ResizeObserver(() => {
        if (content.getBoundingClientRect().height !== bounds.height) release();
      });
      observer.observe(content);
      releasePanelSpace = release;
      window.addEventListener("scroll",shrink,{passive:true});
      window.addEventListener("resize",release);
    }
  }
  window.scrollTo({left,top,behavior:"instant"});
}

function hidePanel(key,card) {
  if (!card) card = [...$("content").querySelectorAll(".card")].find(node => node.dataset.metric === key);
  const {scrollX,scrollY} = window;
  const from = card && panelMotion() && card.getBoundingClientRect();
  const hidden = hiddenInView();
  hidden.add(key);
  if (state.tab === "gpu") {
    for (const device of gpuHistory.cards.values()) device.series.delete(key);
    setPref("hiddenGpu",[...hidden]);
  } else {
    setPref("hiddenPanels",[...hidden]);
  }
  releasePanelSpace?.();
  // A restore may fetch data before another render. Its previous layout
  // signature no longer represents the grid after this card is detached.
  mountedLayout = null;
  detachPanel(card);
  preservePanelScroll(scrollX,scrollY);
  if (from?.width && from.bottom > 0 && from.top < innerHeight) flyToTray(card,from);
}

async function restorePanels(keys,row) {
  const hidden = hiddenInView();
  const origin = panelMotion() && $("open-hidden").getBoundingClientRect();
  for (const key of keys) hidden.delete(key);
  if (!hidden.size) $("hidden-panels").close();
  else if (origin && row) {
    $("hidden-count").textContent = hidden.size;
    row.inert = true;
    const exit = row.animate([
      {transform:"translateX(0)",opacity:1,backgroundColor:"var(--wash)"},
      {transform:"translateX(24px)",opacity:0}
    ],{id:"restore-item",duration:motionDuration(180),easing:"ease-out",fill:"forwards"});
    exit.onfinish = exit.oncancel = () => {
      if (row.isConnected && $("hidden-panels").open) listHiddenPanels();
    };
  } else listHiddenPanels();
  syncHiddenButton();
  if (origin && hidden.size) pulseTray($("open-hidden"),0);
  if (state.tab === "gpu") {
    setPref("hiddenGpu",[...hidden]);
    // The incremental cursor has passed the hidden readings.
    gpuHistory = null;
    render();
    await refresh(true);
  } else {
    setPref("hiddenPanels",[...hidden]);
    $("find-metric").value = "";
    for (const key of keys) {
      const group = state.pins.has(key) ? "Pinned" : state.panelGroups.get(key) ?? defaultSection(key);
      state.folded.delete(group);
    }
    setPref("folded",[...state.folded]);
    const excluded = excludedMetrics();
    if (selected().some(run => needsMetrics(run,excluded))) await refresh(true);
    else render();
  }
  if (origin && hidden === hiddenInView() && panelMotion()) animateRestored(keys,origin);
}

function listHiddenPanels() {
  const query = $("hidden-search").value.trim().toLowerCase();
  const list = $("hidden-list"), hidden = hiddenInView();
  $("hidden-count").textContent = hidden.size;
  list.replaceChildren();
  for (const key of [...hidden].reverse()) {
    const name = panelName(key);
    if (!name.toLowerCase().includes(query)) continue;
    const row = el("div","row hidden-item");
    const restore = button(tr("restorePanel"),"soft",()=>restorePanels([key],row),"restore");
    restore.setAttribute("aria-label",tr("restorePanel") + " · " + name);
    const label = el("span","",name);
    const gpu = state.tab === "gpu";
    const formula = !gpu && state.calculations.get(key);
    if (formula) label.append(el("small","","ƒx  " + formula.expression));
    row.append(icon(gpu ? "gpu" : state.pins.has(key) ? "pin" : "chart"),label,restore);
    list.append(row);
  }
  if (!list.childElementCount) list.append(el("p","",tr("noMetrics")));
}

function openHiddenPanels() {
  $("hidden-search").value = "";
  listHiddenPanels();
  $("hidden-panels").showModal();
  $("hidden-list").scrollTop = 0;
}

function hiddenEmpty() {
  const box = empty(tr("allPanelsHidden"),tr("hiddenHelp"));
  if (state.focus) {
    box.append(button(tr("restoreAll"),"action",() => restorePanels([...hiddenInView()]),"restore"));
  } else box.append(button(tr("hiddenPanels"),"action",openHiddenPanels,"archive"));
}
