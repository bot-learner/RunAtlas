"use strict";

function defaultSection(key) {
  return key.includes("/") ? key.split("/")[0] : "Charts";
}

function setGridColumns(grid) {
  const columns = $("columns").value;
  if (columns !== "0") grid.style.setProperty("--cols",columns);
  else if ([2,4].includes(grid.childElementCount)) grid.style.setProperty("--cols",2);
  else grid.style.removeProperty("--cols");
}

// Even hidden names anchor their original section, so removing its highest
// priority panel doesn't move the rest of the section across the workspace.
function panelSections(keys, filter, order, groups, pins, name = key => key, groupOrder = [], hidden = new Set()) {
  const sections = new Map();
  const visible = new Set(keys.filter(key => !hidden.has(key) && name(key).toLowerCase().includes(filter)));
  const section = key => pins.has(key) ? "Pinned" : groups.get(key) ?? defaultSection(key);
  if (pins.size) sections.set("Pinned", []);
  for (const key of keys) sections.set(defaultSection(key), []);
  for (const key of new Set([...order, ...keys])) {
    if (!visible.has(key)) continue;
    const group = section(key);
    if (!sections.has(group)) sections.set(group, []);
    sections.get(group).push(key);
  }
  for (const [group, names] of sections) if (!names.length) sections.delete(group);
  if (!groupOrder.length) return sections;
  const sorted = new Map();
  for (const group of ["Pinned", ...groupOrder, ...sections.keys()]) {
    if (sections.has(group)) sorted.set(group, sections.get(group));
  }
  return sorted;
}

function movePanel(order, key, target, after) {
  if (key === target || !order.includes(target)) return order;
  const result = order.filter(name => name !== key);
  result.splice(result.indexOf(target) + Number(after), 0, key);
  return result;
}

function saveLayout() {
  setPref("panelOrder", state.panelOrder);
  setPref("panelGroups", [...state.panelGroups]);
  setPref("groupOrder", state.groupOrder);
  setPref("panelWidths", [...state.panelWidths]);
}

function updateLayoutReset() {
  $("reset-order").hidden = !(state.panelOrder.length || state.groupOrder.length || state.panelWidths.size);
}

function resetLayout() {
  state.panelOrder = [];
  state.panelGroups.clear();
  state.groupOrder = [];
  state.panelWidths.clear();
  saveLayout();
  render();
}

function applyGroupMove(keys, source, {target, after}) {
  // A search may hide entire sections. Keep those in the saved order.
  const all = panelSections(keys, "", state.panelOrder, state.panelGroups, state.pins);
  const order = [...new Set([...state.groupOrder, ...all.keys()])].filter(name => name !== "Pinned");
  state.groupOrder = movePanel(order, source.dataset.group, target.dataset.group, after);
  saveLayout();
  const {scrollX, scrollY} = window;
  target.insertAdjacentElement(after ? "afterend" : "beforebegin", source);
  $("reset-order").hidden = false;
  window.scrollTo({left:scrollX, top:scrollY, behavior:"instant"});
}

// A quarter includes one gutter. Measure once before dragging, even if a card wraps.
function snappedWidth(width, gridWidth, gap) {
  return Math.max(1, Math.min(4, Math.round(4 * (width + gap) / (gridWidth + gap))));
}

// Grid spans switch in one frame. Measure the actual slots on either side of
// that switch, including neighbours that wrap and the groups below this one.
const widthAnimations = new WeakMap();
function resizeGrid(card, span) {
  if (card.style.getPropertyValue("--panel-span") === span) return;
  const grid = card.parentElement;
  const animate = card.isConnected && card.animate && !reducedMotion();
  const items = animate ? [...grid.children] : [];
  if (animate) {
    for (let next = grid.parentElement.nextElementSibling; next; next = next.nextElementSibling) {
      items.push(next);
      if (next.getBoundingClientRect().top > innerHeight + grid.clientHeight) break;
    }
  }
  // Capture the interpolated positions first so a quick reversal continues
  // from the visible width rather than jumping to the previous destination.
  const before = items.map(item => item.getBoundingClientRect());
  for (const item of items) widthAnimations.get(item)?.cancel();
  card.style.setProperty("--panel-span", span);
  const after = items.map(item => item.getBoundingClientRect());
  items.forEach((item, i) => {
    const a = before[i], b = after[i];
    if (Math.min(a.top,b.top) > innerHeight || Math.max(a.bottom,b.bottom) < 0) return;
    const dx = a.left - b.left, dy = a.top - b.top;
    const resizing = a.width !== b.width;
    if (!dx && !dy && !resizing) return;
    const from = {transform:`translate(${dx}px,${dy}px)`};
    const to = {transform:"translate(0,0)"};
    if (resizing) {
      // Animate the border itself. The canvas redraws at its real width and
      // the text stays undistorted as the header crosses a wrapping threshold.
      from.width = a.width + "px";
      to.width = b.width + "px";
      from.height = to.height = b.height + "px";
      from.zIndex = to.zIndex = 2;
    }
    widthAnimations.set(item, item.animate([from,to], {
      id:"panel-resize", duration:motionDuration(210), easing:"cubic-bezier(.22,.75,.25,1)"
    }));
  });
}

function showWidth(card, units) {
  resizeGrid(card, units ? String(units * 3) : "");
  for (const handle of card.querySelectorAll(".panel-resize")) {
    handle.setAttribute("aria-valuenow", units || 0);
    handle.setAttribute("aria-valuetext", units ? units + "/4" : tr("auto"));
  }
}

function saveWidth(card, units) {
  const key = card.dataset.metric;
  if (units) state.panelWidths.set(key, units);
  else state.panelWidths.delete(key);
  showWidth(card, units);
  setPref("panelWidths", [...state.panelWidths]);
  updateLayoutReset();
}

function setupResize(card, key) {
  const handle = el("div", "panel-resize");
  handle.dataset.edge = "right";
  handle.tabIndex = 0;
  handle.title = tr("resizePanel");
  handle.setAttribute("role", "slider");
  handle.setAttribute("aria-label", panelName(key) + " · " + handle.title);
  handle.setAttribute("aria-valuemin", 0);
  handle.setAttribute("aria-valuemax", 4);
  handle.ondblclick = () => saveWidth(card, null);
  handle.onkeydown = e => {
    const grid = card.parentElement;
    const units = state.panelWidths.get(key) ??
      snappedWidth(card.getBoundingClientRect().width, grid.clientWidth, parseFloat(getComputedStyle(grid).columnGap));
    const target = {ArrowLeft:units - 1, ArrowRight:units + 1, Home:1, End:4, Delete:0}[e.key];
    if (target === undefined) return;
    e.preventDefault();
    saveWidth(card, e.key === "Delete" ? null : Math.max(1, Math.min(4, target)));
  };
  card.append(handle);
  showWidth(card, state.panelWidths.get(key));
}

function placePanel(keys, key, target, group, after) {
  // Include hidden metrics and previously seen runs so a filtered drag cannot erase their order.
  const all = [...new Set([...state.panelOrder, ...keys])];
  state.panelOrder = movePanel(all, key, target, after);
  if (group === "Pinned") state.pins.add(key);
  else {
    state.pins.delete(key);
    if (group === defaultSection(key)) state.panelGroups.delete(key);
    else state.panelGroups.set(key, group);
  }
  setPref("pins", [...state.pins]);
  if (state.folded.delete(group)) setPref("folded", [...state.folded]);
  saveLayout();
}

function applyPanelMove(keys, source, {target, group, after}) {
  const grid = source.parentElement;
  const section = grid.parentElement;
  const {scrollX, scrollY} = window;
  placePanel(keys, source.dataset.metric, target, group, after);
  if (section.dataset.group === group) {
    // Keep the charts mounted. Only the source changes slots within this grid.
    const sibling = [...grid.children].find(card => card.dataset.metric === target);
    sibling.insertAdjacentElement(after ? "afterend" : "beforebegin", source);
    section.dataset.first = grid.firstElementChild.dataset.metric;
    $("reset-order").hidden = false;
  } else {
    // A cross-group drop can change the column count or remove an empty section.
    render({layoutOnly:true,replaceKey:source.dataset.metric});
  }
  // Preserve the position at release, including any intentional edge scrolling.
  window.scrollTo({left:scrollX, top:scrollY, behavior:"instant"});
}

function workspaceTop() {
  return state.tab === "workspace" ? $("workspace-toolbar").getBoundingClientRect().bottom : 0;
}

function dragScrollDelta(y, height, toolbarBottom = 0) {
  // Start scrolling only after the pointer leaves the first visible row.
  const edge = 24;
  const top = Math.max(edge, toolbarBottom);
  const delta = y < top ? y - top : Math.max(0, y - height + edge);
  return Math.sign(delta) * Math.min(12, Math.ceil(Math.abs(delta) / 2));
}

function bindPanelSorting(keys, {resizeOnly = false} = {}) {
  const content = $("content");
  const events = new AbortController();
  const options = {signal:events.signal};
  let cancel, draggedHeading;
  disposers.push(() => { cancel?.(); events.abort(); });
  content.addEventListener("keydown", e => {
    if (e.target.matches(".group-grip") && ["ArrowUp","ArrowDown"].includes(e.key)) {
      e.preventDefault();
      const source = e.target.closest(".panel-group"), after = e.key === "ArrowDown";
      const target = after ? source.nextElementSibling : source.previousElementSibling;
      if (!target || target.dataset.group === "Pinned") return;
      applyGroupMove(keys, source, {target, after});
      e.target.focus({preventScroll:true});
      return;
    }
    if (!e.target.matches(".panel-grip") || !["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key)) return;
    e.preventDefault();
    const card = e.target.closest(".card");
    const grid = card.parentElement;
    const after = e.key === "ArrowRight" || e.key === "ArrowDown";
    let target = after ? card.nextElementSibling : card.previousElementSibling;
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      // Rows can contain different numbers of panels. Find the nearest card in the next row.
      const rect = card.getBoundingClientRect();
      let best = Infinity;
      target = null;
      for (const sibling of grid.children) {
        const other = sibling.getBoundingClientRect();
        const dy = after ? other.top - rect.top : rect.top - other.top;
        if (dy <= 0) continue;
        const distance = dy * (grid.clientWidth + 1) + Math.abs(other.left - rect.left);
        if (distance < best) { target = sibling; best = distance; }
      }
    }
    if (!target) return;
    applyPanelMove(keys, card, {target:target.dataset.metric, group:grid.parentElement.dataset.group, after});
    card.querySelector(".panel-grip").focus({preventScroll:true});
  }, options);

  // A captured pointer can deliver a click on release, even after cancelling a drag.
  content.addEventListener("click", event => {
    if (event.detail && draggedHeading?.contains(event.target)) event.stopPropagation();
    draggedHeading = null;
  }, {capture:true, ...options});
  content.addEventListener("pointerdown", start => {
    draggedHeading = null;
    const handle = start.target.closest(".panel-grip,.group-grip,.section-toggle,.panel-resize");
    if (!handle || start.button !== 0 || !start.isPrimary || cancel) return;
    if (resizeOnly && !handle.matches(".panel-resize")) return;
    const groupDrag = handle.matches(".group-grip,.section-toggle");
    const source = handle.closest(groupDrag ? ".panel-group" : ".card");
    const key = groupDrag ? source.dataset.group : source.dataset.metric;
    if (groupDrag && key === "Pinned") return;
    const resize = handle.matches(".panel-resize");
    const width = source.getBoundingClientRect().width;
    const gridWidth = source.parentElement.clientWidth;
    const gap = resize ? parseFloat(getComputedStyle(source.parentElement).columnGap) : 0;
    let units;
    const drag = new AbortController();
    const listen = {signal:drag.signal};
    let label, marker, drop, frame, x, y;
    handle.setPointerCapture(start.pointerId);

    function clearMarker() {
      marker?.removeAttribute("data-drop");
      marker = drop = null;
    }
    function locate() {
      clearMarker();
      const hit = document.elementFromPoint(x, y);
      const section = hit?.closest(".panel-group");
      if (!section) return;
      const group = section.dataset.group;
      if (groupDrag) {
        if (section === source || group === "Pinned") return;
        const after = Boolean(source.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING);
        marker = section;
        marker.dataset.drop = after ? "bottom" : "top";
        drop = {target:section, after};
        return;
      }
      const card = hit.closest(".card");
      if (card === source) return;
      if (!card) {
        const heading = hit.closest(".section-head")?.querySelector(".section-toggle");
        if (!heading || key === section.dataset.first) return;
        marker = heading;
        marker.dataset.drop = "group";
        drop = {group, target:section.dataset.first, after:false};
        return;
      }
      const rect = card.getBoundingClientRect();
      const single = card.parentElement.clientWidth < rect.width * 1.5;
      // Dropping on another card in the same grid moves to that card's slot.
      const after = source.parentElement === card.parentElement
        ? Boolean(source.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING)
        : (single ? y > rect.top + rect.height / 2 : x > rect.left + rect.width / 2);
      marker = card;
      marker.dataset.drop = single ? (after ? "bottom" : "top") : (after ? "right" : "left");
      drop = {group, target:card.dataset.metric, after};
    }
    const toolbarBottom = workspaceTop();
    let direction = 0, edgeSince = 0;
    function scroll(now) {
      const delta = dragScrollDelta(y, innerHeight, toolbarBottom);
      if (direction !== Math.sign(delta)) {
        direction = Math.sign(delta);
        edgeSince = now;
      }
      if (delta && now - edgeSince >= 250) {
        window.scrollBy(0, delta);
        locate();
      }
      frame = requestAnimationFrame(scroll);
    }
    handle.addEventListener("pointermove", e => {
      if (e.pointerId !== start.pointerId) return;
      x = e.clientX;
      y = e.clientY;
      if (!label) {
        if (Math.hypot(x - start.clientX, resize ? 0 : y - start.clientY) < 5) return;
        label = el("div","move-label row",groupDrag ? key : panelName(key));
        if (!resize) label.prepend(icon("grip"));
        document.body.append(label);
        document.body.classList.add("sorting");
        if (resize) {
          document.body.classList.add("resizing");
          source.classList.add("sizing");
        } else {
          source.classList.add("moving");
          frame = requestAnimationFrame(scroll);
        }
      }
      if (resize) {
        const dx = x - start.clientX;
        const next = snappedWidth(width + dx, gridWidth, gap);
        if (next !== units) {
          units = next;
          showWidth(source, units);
          label.textContent = units + "/4";
        }
      } else locate();
      label.style.left = Math.max(4, Math.min(x + 12, innerWidth - label.offsetWidth - 6)) + "px";
      label.style.top = Math.min(y + 12, innerHeight - label.offsetHeight - 6) + "px";
    }, listen);
    function finish() {
      drag.abort();
      cancelAnimationFrame(frame);
      if (handle.hasPointerCapture(start.pointerId)) handle.releasePointerCapture(start.pointerId);
      document.body.classList.remove("sorting","resizing");
      source.classList.remove("moving","sizing");
      if (resize) showWidth(source, state.panelWidths.get(key));
      if (label && groupDrag) draggedHeading = handle;
      label?.remove();
      clearMarker();
      cancel = null;
    }
    cancel = finish;
    handle.addEventListener("pointerup", e => {
      if (e.pointerId !== start.pointerId) return;
      const destination = drop;
      if (resize && units) saveWidth(source, units);
      finish();
      if (destination) {
        if (groupDrag) applyGroupMove(keys, source, destination);
        else applyPanelMove(keys, source, destination);
      }
    }, listen);
    handle.addEventListener("pointercancel", finish, listen);
    handle.addEventListener("lostpointercapture", finish, listen);
    window.addEventListener("blur", finish, listen);
    window.addEventListener("keydown", e => { if (e.key === "Escape") finish(); }, listen);
  }, options);
}
