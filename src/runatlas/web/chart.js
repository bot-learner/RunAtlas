"use strict";

function numberText(value) {
  if (value === 0) return "0";
  if (Math.abs(value) < .001 || Math.abs(value) >= 1e6) {
    return value.toExponential(2).replace(/\.?0+e/, "e");
  }
  return Number(value.toPrecision(5)).toString();
}

// Fit whole labels in two rows. Only reserve space for +N if a third row is needed.
function legendLayout(widths, available, gap, more) {
  let row = 1, used = 0, withMore = 0, count = widths.length;
  for (const [index, width] of widths.entries()) {
    const item = Math.min(width, available);
    if (used && used + gap + item > available) {
      if (row === 2) {
        count = withMore;
        break;
      }
      row++;
      used = 0;
    }
    used += (used ? gap : 0) + item;
    if (row === 1 || used + gap + more <= available) withMore = index + 1;
  }
  if (row === 1) return {count, width:available};

  // Find the narrowest two-row arrangement in the original run order.
  // Centering that block keeps one short label from dangling on its own.
  const shown = widths.slice(0,count);
  if (count < widths.length) shown.push(more);
  let right = shown.reduce((sum,w) => sum + w + gap, 0) - gap;
  let left = 0, width = available;
  for (const item of shown) {
    left += (left ? gap : 0) + item;
    right -= item + gap;
    width = Math.min(width, Math.max(left,right));
    if (left >= right) break;
  }
  return {count, width};
}

function fitLegend(head, stats, items, open) {
  const more = button("", "legend-more", open);
  more.setAttribute("aria-haspopup","menu");
  more.setAttribute("aria-expanded","false");
  more.hidden = true;
  const reserved = 22 + 8 * String(items.length).length;
  more.style.width = reserved + "px";
  stats.append(more);
  stats.classList.add("measuring");
  // The header spans the same width without being resized by legend wrapping.
  // Compact labels don't include changing metric values, so measure them once.
  let widths, gap;
  const observer = new ResizeObserver(([entry]) => {
    const width = entry.contentRect.width;
    if (!width) return;
    if (!widths) {
      // Measure layout pixels, independent of the editor's opening scale animation.
      widths = items.map(item => Math.ceil(parseFloat(getComputedStyle(item).width)));
      gap = parseFloat(getComputedStyle(stats).columnGap);
      stats.classList.remove("measuring");
    }
    const layout = legendLayout(widths,width,gap,reserved);
    stats.style.maxWidth = layout.width + "px";
    const count = layout.count;
    const n = items.length - count;
    if (more.textContent === "+" + n) return;
    items.forEach((item,i) => { item.hidden = i >= count; });
    more.hidden = !n;
    more.textContent = "+" + n;
    more.title = tr("moreLines",{n});
    more.setAttribute("aria-label",more.title);
  });
  observer.observe(head);
  return observer;
}

function smooth(points, mode, strength, relative) {
  if (!points.length) return [];
  let avg = points[0][1], sum = 0;
  const offset = relative ? points[0][0] : 0;
  const span = points.at(-1)[0] - points[0][0] || 1;
  let weight = 0;
  return points.map(([step, value], index) => {
    if (mode === "ema") {
      avg = avg * strength / 100 + value * (1 - strength / 100);
    } else if (mode === "twema") {
      // Express the full x range in 1000 units so irregularly spaced steps decay differently.
      const delta = index ? (step - points[index-1][0]) * 1000 / span : 0;
      const decay = Math.min(.999, Math.sqrt(strength / 100)) ** delta;
      sum = value + sum * decay;
      weight = 1 + weight * decay;
      avg = sum / weight;
    } else if (mode === "gaussian") {
      // Steps are unique, sorted integers. Only visit neighbours within four sigmas.
      let total = value, mass = 1;
      for (const direction of [-1, 1]) {
        for (let j = index + direction; j >= 0 && j < points.length; j += direction) {
          const z = (points[j][0] - step) / strength;
          if (Math.abs(z) > 4) break;
          const w = Math.exp(-.5 * z * z);
          total += w * points[j][1];
          mass += w;
        }
      }
      avg = total / mass;
    } else if (mode === "mean") {
      sum += value;
      if (index >= strength) sum -= points[index - strength][1];
      avg = sum / Math.min(index + 1, strength);
    } else avg = value;
    return {x: step - offset, step, value, avg};
  });
}

function scale(low, high, count, integer = false) {
  if (low === high) {
    const gap = integer ? 1 : Math.abs(low) * .1 || 1;
    low -= gap;
    high += gap;
  }
  const raw = (high - low) / count;
  const base = 10 ** Math.floor(Math.log10(raw));
  let delta = [1, 2, 2.5, 5, 10].find(n => n * base >= raw) * base || raw;
  if (integer) delta = Math.max(1, Math.ceil(delta));
  const start = Math.floor(low / delta) * delta;
  const end = Math.ceil(high / delta) * delta;
  const ticks = [];
  for (let i = 0; i <= 12 && start + delta * i <= end + delta * .01; i++) {
    const value = start + delta * i;
    ticks.push(Math.abs(value / delta) < .00001 ? 0 : value);
  }
  return {start, end, ticks};
}

function nearest(data, x) {
  let a = 0, b = data.length - 1;
  while (a < b) {
    const mid = Math.floor((a + b) / 2);
    if (data[mid].x < x) a = mid + 1;
    else b = mid;
  }
  if (a && Math.abs(data[a - 1].x - x) < Math.abs(data[a].x - x)) a--;
  return data[a];
}

// Keep the selected bounds exact. Only the tick spacing is rounded to a nice value.
function zoomScale(low, high, count, integer = false) {
  return scale(low, high, count, integer && high - low >= 1).ticks.filter(t => t >= low && t <= high);
}

// A single fixed bound can be outside the data, including after changing the run selection.
function axisLimits(scale, min, max) {
  const low = min ?? scale.start, high = max ?? scale.end;
  if (low < high) return [low, high];
  const span = scale.end - scale.start;
  return min !== undefined ? [min, min + Math.max(span, Math.abs(min) * .01)]
    : [max - Math.max(span, Math.abs(max) * .01), max];
}

// Deep zoom on a nearly constant value (e.g. learning rate) needs extra significant digits.
function tickText(value, low, high) {
  const digits = Math.ceil(Math.log10(Math.abs(value) / (high - low))) + 2;
  const scientific = Math.abs(value) < .001 || Math.abs(value) >= 1e6;
  if (digits <= (scientific ? 3 : 5)) return numberText(value);
  return scientific ? value.toExponential(Math.min(16, digits - 1))
    : Number(value.toPrecision(Math.min(17, digits))).toString();
}

function zoomRect(frame, start, end) {
  const horizontal = Math.abs(start.x - end.x) >= 6;
  const vertical = Math.abs(start.y - end.y) >= 6;
  if (!horizontal && !vertical) return null;
  const left = horizontal ? Math.min(start.x, end.x) : frame.left;
  const right = horizontal ? Math.max(start.x, end.x) : frame.right;
  const top = vertical ? Math.min(start.y, end.y) : frame.top;
  const bottom = vertical ? Math.max(start.y, end.y) : frame.bottom;
  // Steps are integers. Include both edge steps even for a very narrow selection.
  const xMin = Math.max(frame.view.xMin, Math.floor(frame.fromX(left)));
  const xMax = Math.min(frame.view.xMax, Math.ceil(frame.fromX(right)));
  const yMin = bottom === frame.bottom ? frame.view.yMin : frame.fromY(bottom);
  const yMax = top === frame.top ? frame.view.yMax : frame.fromY(top);
  if (!(xMax > xMin && yMax > yMin)) return null;
  return {left, right, top, bottom, range:{xMin, xMax, yMin, yMax, runId:start.runId}};
}

function rangeText({xMin, xMax, yMin, yMax}) {
  // A narrow selection around a large value can need more digits than a normal label.
  const digits = Math.min(17, Math.max(4, 3 + Math.ceil(
    Math.log10(Math.max(Math.abs(yMin), Math.abs(yMax)) / (yMax - yMin)))));
  const y = v => Number(v.toPrecision(digits));
  return "X " + xMin + " – " + xMax + "   ·   Y " + y(yMin) + " – " + y(yMax);
}

// Paint older runs first without reordering legends. Imported runs may have
// started long before their creation here. Untimed GPU lines keep device order.
function traceOrder(series) {
  const start = line => line.startedAt ?? line.created ?? 0;
  return [...series].sort((a,b) => start(a) - start(b) || (a.created ?? 0) - (b.created ?? 0));
}

// Hit-test the visible main stroke, including the space between sparse samples.
// Faint raw traces are intentionally ignored so noise cannot steal a comparison drag.
function lineAt(series, frame, point) {
  let id = null, best = 6 ** 2;
  for (const line of series) {
    let ax, ay;
    for (const p of line.data) {
      const bx = frame.px(p.x), by = frame.py(p.avg);
      if (ax === undefined) { ax = bx; ay = by; }
      if (ax > point.x + 6) break;
      if (bx >= point.x - 6) {
        const dx = bx - ax, dy = by - ay;
        const t = ((point.x - ax) * dx + (point.y - ay) * dy) / (dx * dx + dy * dy || 1);
        const k = Math.min(1, Math.max(0, t));
        const x = ax + k * dx, y = ay + k * dy;
        const d = (point.x - x) ** 2 + (point.y - y) ** 2;
        if (d <= best && x >= frame.left && x <= frame.right && y >= frame.top && y <= frame.bottom) {
          id = line.id;
          best = d;
        }
      }
      ax = bx; ay = by;
    }
  }
  return id;
}

function traceStyle(id, hover, original) {
  if (hover && id !== hover) return {alpha:original ? .035 : .15, width:original ? 1 : 1.5};
  if (hover) return {alpha:original ? .28 : 1, width:original ? 1 : 3};
  return {alpha:original ? .18 : 1, width:original ? 1 : 1.9};
}

// Include the neighbouring samples so lines crossing a zoom boundary stay intact.
function traceWindow(points, x0, x1) {
  let start = 0, end = points.length;
  while (start + 1 < end && points[start + 1].x < x0) start++;
  while (end > start + 1 && points[end - 2].x > x1) end--;
  if (!end || points[start].x > x1 || points[end - 1].x < x0) return null;
  return {start,end};
}

function showComparison(tooltip, box, point, rows, active) {
  const items = rows.map(item => {
    const row = el("div", item === active ? "tip-row active" : "tip-row");
    row.style.color = curveColor(item.line.color);
    row.append(el("i"), el("span", "tip-value", item.p.x + ": " + numberText(item.value)),
      el("span", "tip-name", item.line.name));
    return row;
  });
  tooltip.replaceChildren(...items);
  tooltip.hidden = false;
  const rect = box.getBoundingClientRect();
  const dialog = box.closest("dialog")?.getBoundingClientRect();
  const x0 = (dialog?.left ?? 0) + 8 - rect.left;
  const x1 = (dialog?.right ?? innerWidth) - 8 - rect.left;
  const y0 = (dialog?.top ?? 0) + 8 - rect.top;
  const y1 = (dialog?.bottom ?? innerHeight) - 8 - rect.top;
  tooltip.style.maxWidth = Math.min(500, x1 - x0) + "px";
  const width = tooltip.offsetWidth, height = tooltip.offsetHeight;
  const left = point.x + 14 + width <= x1 ? point.x + 14 : point.x - width - 14;
  tooltip.style.left = Math.max(x0, Math.min(left, x1 - width)) + "px";
  tooltip.style.top = Math.max(y0, Math.min(point.y - height/2, y1 - height)) + "px";
  if (tooltip.scrollHeight > height) {
    const row = items[rows.indexOf(active)];
    tooltip.scrollTop = row.offsetTop - height / 2 + row.offsetHeight / 2;
  }
}

// Reserve up to 24 MiB of RGBA pixels across the visible plots. A cache miss
// only costs a normal redraw. Never keep hidden charts alive for a theme switch.
const themePixelBudget = 6 * 1024 * 1024;
let cachedThemePixels = 0;

function drawChart(box, series, initialZoom, onZoom, axes = {}, preview = false) {
  let layers;
  const [base, cursor] = box.querySelectorAll("canvas");
  const tooltip = box.querySelector(".tip"), badge = box.querySelector(".zoom-range");
  let frame, pointer, drag = null, zoom = initialZoom, animation = 0;
  let hover = "", onScreen = false;
  let xMin = Infinity, xMax = -Infinity, yMin = Infinity, yMax = -Infinity;
  function measure() {
    layers = traceOrder(series);
    xMin = yMin = Infinity;
    xMax = yMax = -Infinity;
    for (const line of series) {
      for (const p of line.data) {
        xMin = Math.min(xMin, p.x);
        xMax = Math.max(xMax, p.x);
        yMin = Math.min(yMin, p.avg, line.original ? p.value : p.avg);
        yMax = Math.max(yMax, p.avg, line.original ? p.value : p.avg);
      }
    }
  }
  measure();
  const visible = line => !zoom?.runId || zoom.runId === line.id;
  function label(range) {
    badge.hidden = !range;
    if (!range) return;
    badge.querySelector("span").textContent = rangeText(range);
    const target = series.find(line => line.id === range.runId);
    badge.style.setProperty("--scope", curveColor(target?.color) || "var(--teal)");
  }
  label(zoom);
  function prepare(canvas, width, height) {
    const ratio = window.devicePixelRatio || 1;
    const w = Math.round(width * ratio), h = Math.round(height * ratio);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(w / width, 0, 0, h / height, 0, 0);
    ctx.clearRect(0, 0, width, height);
    return ctx;
  }
  const tickCount = () => Math.max(2, Math.floor((box.clientWidth - 72) / 66));
  function layout() {
    // Keep narrow panels from rounding the data range out to a few very large intervals.
    const xs = scale(xMin, xMax, Math.max(6, tickCount()), true), ys = scale(yMin, yMax, 5);
    const [x0,x1] = axisLimits(xs, axes.xMin, axes.xMax);
    const [y0,y1] = axisLimits(ys, axes.yMin, axes.yMax);
    const domain = zoom || {xMin:x0, xMax:x1, yMin:y0, yMax:y1};
    const ctx = base.getContext("2d");
    ctx.font = "11px system-ui, sans-serif";
    const ticks = zoomScale(domain.yMin, domain.yMax, 5);
    const left = Math.max(10, ...ticks.map(v => ctx.measureText(tickText(v,domain.yMin,domain.yMax)).width)) + 12;
    return {xMin:domain.xMin,xMax:domain.xMax,yMin:domain.yMin,yMax:domain.yMax,
      left, top:10 + (zoom ? badge.offsetHeight + 3 : 0)};
  }
  let cache, idle, deferred;
  function discardCache() {
    if (deferred) {
      window.removeEventListener("themeend", deferred);
      deferred = null;
    }
    if (idle != null) {
      window.cancelIdleCallback(idle);
      idle = null;
    }
    if (cache) {
      cachedThemePixels -= cache.pixels;
      cache = null;
    }
  }
  function changeTheme() {
    const theme = document.documentElement.dataset.theme;
    if (!cache || drag || animation || base.width !== cache[theme].width ||
        base.height !== cache[theme].height) return redraw();
    frame.clear();
    if (zoom) label(zoom);
    const ctx = base.getContext("2d");
    ctx.save();
    ctx.resetTransform();
    ctx.globalCompositeOperation = "copy";
    ctx.drawImage(cache[theme], 0, 0);
    ctx.restore();
  }
  function paint(view) {
    discardCache();
    const w = box.clientWidth, h = box.clientHeight;
    if (!w || !h || xMin === Infinity) return;
    const ctx = prepare(base, w, h);
    const overlay = prepare(cursor, w, h);
    const {left, top, xMin:x0, xMax:x1, yMin:y0, yMax:y1} = view;
    const right = w - 19, bottom = h - 27;
    if (left >= right || top >= bottom) { frame = null; return; }
    const px = x => left + (right - left) * (x - x0) / (x1 - x0);
    const py = y => bottom - (bottom - top) * (y - y0) / (y1 - y0);
    const fromX = x => x0 + (x1 - x0) * (x - left) / (right - left);
    const fromY = y => y0 + (y1 - y0) * (bottom - y) / (bottom - top);
    const clear = () => { overlay.clearRect(0, 0, w, h); tooltip.hidden = true; };
    frame = {view, left, right, top, bottom, px, py, fromX, fromY, overlay, clear};
    function draw(ctx, theme) {
      ctx.font = "11px system-ui, sans-serif";
      const styles = getComputedStyle(box);
      ctx.strokeStyle = styles.getPropertyValue("--grid-" + theme);
      ctx.fillStyle = styles.getPropertyValue("--axis-" + theme);
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      for (const value of zoomScale(y0, y1, 5)) {
        const y = Math.round(py(value)) + .5;
        ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(right, y); ctx.stroke();
        ctx.fillText(tickText(value,y0,y1), left - 9, y);
      }
      ctx.textAlign = "center";
      for (const value of zoomScale(x0, x1, tickCount(), true)) {
        const x = Math.round(px(value)) + .5;
        const label = tickText(value,x0,x1);
        const pad = ctx.measureText(label).width / 2 + 1;
        ctx.fillText(label, Math.max(pad, Math.min(x, w - pad)), bottom + 18);
      }
      // Clip segments at the border instead of dropping out-of-range Y samples.
      ctx.save();
      ctx.beginPath(); ctx.rect(left, top, right - left, bottom - top); ctx.clip();
      let hasTrace = !zoom && !Object.keys(axes).length;
      function plot(line, key, faded) {
        ctx.strokeStyle = ctx.fillStyle = curveColor(line.color, theme);
        const style = traceStyle(line.id,hover,faded);
        ctx.globalAlpha = style.alpha;
        ctx.lineWidth = style.width;
        ctx.lineJoin = "round";
        ctx.beginPath();
        const points = line.data;
        const range = traceWindow(points,x0,x1);
        if (!range) return;
        const {start,end} = range;
        // Keep both boundary segments, even when the box falls between two samples.
        if (!hasTrace) {
          let low = Infinity, high = -Infinity;
          for (let i = start; i < end; i++) {
            const p = points[i];
            let v = p[key];
            if (p.x < x0 || p.x > x1) {
              const q = points[i + (p.x < x0 ? 1 : -1)];
              v += (q[key] - v) * ((p.x < x0 ? x0 : x1) - p.x) / (q.x - p.x);
            }
            low = Math.min(low, v);
            high = Math.max(high, v);
          }
          hasTrace = low <= y1 && high >= y0;
        }
        for (let i = start; i < end; i++) ctx.lineTo(px(points[i].x), py(points[i][key]));
        ctx.stroke();
        if (end - start < 40 && !faded) {
          for (let i = start; i < end; i++) {
            ctx.beginPath(); ctx.arc(px(points[i].x), py(points[i][key]), 3, 0, 2 * Math.PI); ctx.fill();
          }
        }
      }
      for (const line of layers) if (visible(line) && line.original) plot(line, "value", true);
      // Draw the highlighted line last, even when traces overlap exactly.
      for (const line of layers) if (visible(line) && line.id !== hover) plot(line, "avg", false);
      if (hover) {
        const topLine = series.find(line => line.id === hover);
        if (topLine && visible(topLine)) plot(topLine, "avg", false);
      }
      ctx.restore();
      if (!hasTrace && !animation) {
        ctx.fillText(tr("noLine"), (left + right) / 2, (top + bottom) / 2);
      }
    }
    const theme = document.documentElement.dataset.theme;
    draw(ctx, theme);
    if (preview || animation || hover || !onScreen || !window.requestIdleCallback) return;
    function warmCache() {
      idle = null;
      if (document.documentElement.classList.contains("revealing")) {
        deferred = () => { idle = requestIdleCallback(warmCache); deferred = null; };
        window.addEventListener("themeend", deferred, {once:true});
        return;
      }
      const pixels = base.width * base.height * 2;
      if (!pixels || cachedThemePixels + pixels > themePixelBudget || !box.isConnected ||
          base.width !== Math.round(w * devicePixelRatio) || base.height !== Math.round(h * devicePixelRatio)) return;
      const other = theme === "dark" ? "light" : "dark";
      const copy = document.createElement("canvas"), alternate = document.createElement("canvas");
      prepare(copy,w,h).drawImage(base,0,0,w,h);
      draw(prepare(alternate,w,h), other);
      cache = {pixels,[theme]:copy,[other]:alternate};
      cachedThemePixels += pixels;
    }
    idle = requestIdleCallback(warmCache);
  }
  function cancelDrag() {
    if (!drag) return;
    const {pointerId} = drag;
    drag = null;
    window.removeEventListener("keydown", escape);
    if (base.hasPointerCapture(pointerId)) base.releasePointerCapture(pointerId);
    frame?.clear();
    label(zoom);
  }
  function setZoom(range, animate = true) {
    cancelDrag();
    cancelAnimationFrame(animation);
    animation = 0;
    frame?.clear();
    zoom = range;
    label(range);
    if (!box.clientWidth || xMin === Infinity) return;
    const goal = layout(), start = frame?.view;
    if (!animate || !start || reducedMotion() ||
        Object.keys(goal).every(k => goal[k] === start[k])) return paint(goal);
    const begin = performance.now(), duration = motionDuration(130);
    function tick(now) {
      const t = Math.max(0, (now - begin) / duration);
      if (t >= 1) { animation = 0; paint(goal); return; }
      const view = {};
      for (const k of Object.keys(goal)) view[k] = goal[k] + (start[k] - goal[k]) * (1 - t) ** 3;
      paint(view);
      animation = requestAnimationFrame(tick);
    }
    animation = requestAnimationFrame(tick);
  }
  const redraw = () => setZoom(zoom, false);
  // ResizeObserver runs before paint. On a new grid, draw nearby cards in
  // that first frame rather than waiting for the first intersection event.
  const observer = new ResizeObserver(() => {
    if (!onScreen) {
      const rect = box.getBoundingClientRect();
      if (rect.bottom < -250 || rect.top > innerHeight + 250) return;
    }
    redraw();
  });
  observer.observe(box);
  const visibility = new IntersectionObserver(([entry]) => {
    onScreen = entry.isIntersecting;
    if (entry.isIntersecting) {
      observer.observe(box);
      window.addEventListener("themechange", changeTheme);
    } else {
      discardCache();
      observer.unobserve(box);
      window.removeEventListener("themechange", changeTheme);
    }
  }, {rootMargin:"250px"});
  visibility.observe(box);
  function local(e) {
    const rect = base.getBoundingClientRect();
    const x = (e.clientX - rect.left) * box.clientWidth / rect.width;
    const y = (e.clientY - rect.top) * box.clientHeight / rect.height;
    return {
      inside:x >= frame.left && x <= frame.right && y >= frame.top && y <= frame.bottom,
      x:Math.min(frame.right, Math.max(frame.left, x)),
      y:Math.min(frame.bottom, Math.max(frame.top, y))
    };
  }
  base.onpointerdown = e => {
    if (!onZoom || !frame || drag || e.button !== 0 || !e.isPrimary) return;
    pointer = null;
    if (animation) setZoom(zoom, false);
    const point = local(e);
    const runId = zoom?.runId || (point.inside && series.length > 1 ? lineAt(layers, frame, point) : null);
    drag = {...point, pointerId:e.pointerId, runId};
    base.setPointerCapture(e.pointerId);
    window.addEventListener("keydown", escape);
    frame.clear();
  };
  // A fast touch drag can otherwise leave the browser consuming the next tap to stop a fling.
  if (onZoom) base.addEventListener("touchmove", e => {
    if (drag && e.cancelable) e.preventDefault();
  }, {passive:false});
  base.onpointermove = e => {
    if (!frame || animation || !e.isPrimary || (drag && drag.pointerId !== e.pointerId)) return;
    const {overlay, top, bottom, px, py, fromX, clear} = frame;
    clear();
    const point = local(e), x = point.x;
    if (drag) {
      const rect = zoomRect(frame, drag, point);
      label(rect?.range || zoom);
      if (!rect) return;
      const {left, top, right, bottom} = rect;
      const color = curveColor(series.find(line => line.id === drag.runId)?.color) || getComputedStyle(box).getPropertyValue("--teal");
      overlay.save();
      overlay.fillStyle = overlay.strokeStyle = color;
      overlay.globalAlpha = .13;
      overlay.fillRect(left, top, right - left, bottom - top);
      overlay.globalAlpha = 1;
      overlay.strokeRect(left, top, right - left, bottom - top);
      for (const x of [left,right]) for (const y of [top,bottom]) overlay.fillRect(x - 2, y - 2, 4, 4);
      overlay.restore();
      return;
    }
    if (!point.inside || document.body.classList.contains("sorting")) return;
    pointer = e;
    const pos = fromX(x);
    overlay.strokeStyle = getComputedStyle(box).getPropertyValue("--axis");
    overlay.setLineDash([4, 3]);
    overlay.beginPath(); overlay.moveTo(x, top); overlay.lineTo(x, bottom); overlay.stroke();
    overlay.setLineDash([]);
    const rows = new Map();
    let active;
    for (const line of layers) {
      if (!visible(line)) continue;
      const p = nearest(line.data, pos);
      if (px(p.x) < frame.left || px(p.x) > frame.right) continue;
      // Sparse curves still have a meaningful nearest sample between their endpoints.
      if ((pos < line.data[0].x || pos > line.data.at(-1).x) && Math.abs(px(p.x) - x) > 35) continue;
      const value = e.altKey ? p.value : p.avg;
      const y = py(value);
      if (y < top || y > bottom) continue;
      overlay.fillStyle = curveColor(line.color);
      overlay.beginPath(); overlay.arc(px(p.x), y, 4, 0, 2 * Math.PI); overlay.fill();
      const row = {line, p, value, distance:Math.hypot(px(p.x) - x, y - point.y)};
      rows.set(line, row);
      if (!active || row.distance <= active.distance) active = row;
    }
    if (!active) return;
    // At equal distance pick the top stroke, but list rows in legend order.
    showComparison(tooltip, box, point, series.map(line => rows.get(line)).filter(Boolean), active);
  };
  base.onpointerup = e => {
    if (drag?.pointerId !== e.pointerId) return;
    const rect = zoomRect(frame, drag, local(e));
    drag = null;
    window.removeEventListener("keydown", escape);
    frame.clear();
    if (rect) onZoom(rect.range);
    else redraw();
  };
  base.onpointercancel = base.onlostpointercapture = e => {
    if (drag?.pointerId === e.pointerId) redraw();
  };
  base.onpointerleave = () => {
    pointer = null;
    if (!drag) frame?.clear();
  };
  base.ondblclick = () => { if (zoom) onZoom?.(null); };
  function escape(e) {
    if (drag && e.key === "Escape") {
      e.preventDefault();
      redraw();
    }
  }
  function highlight(id) {
    if (hover === id) return;
    hover = id;
    if (onScreen && frame && !animation && !drag) paint(frame.view);
  }
  function snapshot() {
    return {domain:layout(), zoom, series:series.filter(visible)};
  }
  function replaceSeries(next, bounds = {}, range) {
    series = next;
    axes = bounds;
    measure();
    // A request started before pointerdown can finish mid-drag. Finish the
    // selection in the original coordinates, then paint the latest samples.
    if (drag) return;
    if (!preview && !onScreen) {
      zoom = range;
      discardCache();
      return;
    }
    const compare = pointer && !tooltip.hidden;
    setZoom(range, false);
    if (compare) base.onpointermove(pointer);
  }
  return {setZoom, highlight, snapshot, replaceSeries, dispose() {
    window.removeEventListener("keydown", escape);
    cancelAnimationFrame(animation);
    window.removeEventListener("themechange", changeTheme);
    discardCache();
    visibility.disconnect();
    observer.disconnect();
  }};
}
