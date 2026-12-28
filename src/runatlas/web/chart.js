"use strict";

// One ordered vocabulary for plots, legends, tooltips and downloaded figures.
const metricDashes = [[], [10,5], [2,4], [10,4,2,4], [4,3], [12,3,2,3,2,3]];
function styleLineSample(node, style) {
  if (node.dataset.stroke === String(style)) return;
  node.dataset.stroke = style;
  node.style.width = "34px";
  const dash = metricDashes[style];
  let offset = 0;
  const stops = dash.map((length,i) => {
    const start = offset;
    offset += length;
    return (i % 2 ? "transparent" : "black") + " " + start + "px " + offset + "px";
  });
  node.style.maskImage = dash.length ? "repeating-linear-gradient(90deg," + stops.join(",") + ")" : "";
}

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

// Read dimensions for the whole grid before hiding any labels. Alternating
// layout reads and writes for each card forces a reflow per metric.
const legends = new WeakMap();
let legendObserver;
function fitLegend(head, stats, items, open) {
  legendObserver ??= new ResizeObserver(entries => {
    const layouts = [];
    for (const {target,contentRect} of entries) {
      const measure = legends.get(target);
      if (measure && contentRect.width) layouts.push(measure(contentRect.width));
    }
    for (const apply of layouts) apply();
  });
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
  legends.set(head, width => {
    if (!widths) {
      // Measure layout pixels, independent of the editor's opening scale animation.
      widths = items.map(item => Math.ceil(parseFloat(getComputedStyle(item).width)));
      gap = parseFloat(getComputedStyle(stats).columnGap);
    }
    const layout = legendLayout(widths,width,gap,reserved);
    return () => apply(layout);
  });
  function apply(layout) {
    stats.classList.remove("measuring");
    stats.style.maxWidth = layout.width + "px";
    const count = layout.count;
    const n = items.length - count;
    if (more.textContent === "+" + n) return;
    items.forEach((item,i) => { item.hidden = i >= count; });
    more.hidden = !n;
    more.textContent = "+" + n;
    more.title = tr("moreLines",{n});
    more.setAttribute("aria-label",more.title);
  }
  legendObserver.observe(head);
  return {disconnect() {
    legendObserver.unobserve(head);
    legends.delete(head);
  }};
}

// Sample adjacent differences, not distant pairs: downsampling first would
// make high-frequency jitter look like a smooth trend. Bound work per curve.
function adaptiveEMA(points, relative, bounds = {}, previous) {
  const offset = relative ? points[0][0] : 0;
  const low = bounds.xMin ?? -Infinity, high = bounds.xMax ?? Infinity;
  const start = traceBound(points,low+offset,false,0);
  const end = traceBound(points,high+offset,true,0);
  const count = Math.max(0,end-start);
  const info = {low,high,count,relative,noise:null,weight:0,strength:0,jump:0};
  if (count < 20) return info;

  const changes = [];
  const samples = Math.min(count-2,512);
  let reversals = 0;
  for (let i=0;i<samples;i++) {
    const j = start + 1 + Math.floor(i*(count-2)/samples);
    const a = points[j][1] - points[j-1][1];
    const b = points[j+1][1] - points[j][1];
    changes.push(Math.abs(a));
    if ((a>0 && b<0) || (a<0 && b>0)) reversals++;
  }
  changes.sort((a,b)=>a-b);
  // Sustained reversals indicate noise. Isolated reversals, plateaus and
  // monotone schedules should stay sharp, even over very long histories.
  const typical = changes[Math.floor(samples*.75)];
  const noise = typical ? Math.min(1, Math.max(0,(reversals/samples-.08)/.55)) : 0;
  info.noise = noise;
  info.jump = 5*typical;
  if (!noise) return info;

  // Interpolate between reference densities to avoid hard threshold jumps.
  const anchors = [[19,0],[50,.45],[100,.62],[500,.85],[2000,.95],[10000,.98],[30000,.99]];
  let target = .99;
  for (let i=1;i<anchors.length;i++) {
    const [n,w] = anchors[i], [prev,v] = anchors[i-1];
    if (count<=n) {
      target = v+(w-v)*(count-prev)/(n-prev);
      break;
    }
  }
  target *= Math.sqrt(noise);
  // Ease updates only for growing live data in the same window. A deliberate
  // zoom or axis change should immediately use the newly visible samples.
  if (previous && previous.low===low && previous.high===high && previous.relative===relative &&
      previous.count>=20 && previous.count<count && count<previous.count*1.25) {
    target = previous.weight + .25*(target-previous.weight);
  }
  info.weight = target;
  info.strength = Math.round(target*100);
  return info;
}

// A raw series is replaced on refresh, except GPU readings which append in
// place. Keep only the latest transform per source array, and compute it on
// demand so that a below-the-fold raw chart doesn't duplicate every point.
const transforms = new WeakMap();
function traceData(points, mode, strength, relative, jump = 0) {
  const old = transforms.get(points);
  if (old && old.length === points.length && old.mode === mode &&
      old.strength === strength && old.jump === jump && old.relative === relative) return old;
  let data;
  const result = {length:points.length,mode,strength,relative,jump,
    get ready() { return mode === "raw" || Boolean(data); },
    get data() { return data ??= smooth(points,mode,strength,relative,jump); },
    *prepare() {
      if (!data) data = yield* smoothChunks(points,mode,strength,relative,jump);
    }};
  transforms.set(points,result);
  return result;
}

// A saved workspace can open with smoothing enabled on every panel. All
// cards share a time slice, so adding cards doesn't multiply the frame cost.
const pendingTraces = new Set();
let traceTimer;
function needsPreparation(lines) {
  // Gaussian work grows with the neighbourhood width. Other smoothing
  // modes visit each point once. Small edits can finish in the same paint.
  let cost = 0;
  for (const {samples} of lines) {
    if (!samples.ready) cost += samples.length * (samples.mode === "gaussian" ? samples.strength : 1);
  }
  return cost >= 50000;
}

function* prepareTraces(lines) {
  for (const {samples} of lines) {
    if (samples.ready) continue;
    yield* samples.prepare();
    yield;
  }
}

function advanceTraces(chunks) {
  const start = performance.now();
  do {
    if (chunks.next().done) return true;
  } while (performance.now() - start < 7);
  return false;
}

function queueTraces(lines, complete) {
  const job = {chunks:prepareTraces(lines),complete};
  pendingTraces.add(job);
  if (traceTimer == null) traceTimer = setTimeout(pumpTraces,0);
  return () => pendingTraces.delete(job);
}

function pumpTraces() {
  const job = pendingTraces.values().next().value;
  try {
    if (job && advanceTraces(job.chunks)) {
      pendingTraces.delete(job);
      job.complete();
    }
  } catch (error) {
    pendingTraces.delete(job);
    throw error;
  } finally {
    traceTimer = pendingTraces.size ? setTimeout(pumpTraces,0) : null;
  }
}

// Use a single kernel per pass for integer steps. Wall-clock samples may be
// fractional or irregular, so retain the actual distance for those readings.
function* gaussianAverage(points, sigma) {
  const n = points.length, radius = 4 * sigma;
  const values = new Float64Array(n), steps = new Float64Array(n);
  let uniform = true, integer = true;
  for (let i = 0; i < n; i++) {
    steps[i] = points[i][0];
    values[i] = points[i][1];
    if (steps[i] !== steps[0] + i) uniform = false;
    if (!Number.isInteger(steps[i])) integer = false;
  }
  const weight = d => Math.exp(-.5 * (d / sigma) ** 2);
  const limit = Math.floor(radius);
  const kernel = Float64Array.from({length:limit+1},(_,i) => weight(i));
  const averages = new Float64Array(n);
  if (uniform) {
    const mass = new Float64Array(limit+1);
    for (let i = 1; i <= limit; i++) mass[i] = mass[i-1] + kernel[i];
    for (let i = 0; i < n; i++) {
      if (i && i % 2048 === 0) yield;
      const left = Math.min(i,limit), right = Math.min(n-1-i,limit);
      let total = values[i], j = 1;
      const both = Math.min(left,right);
      for (; j <= both; j++) total += (values[i-j] + values[i+j]) * kernel[j];
      for (; j <= left; j++) total += values[i-j] * kernel[j];
      for (; j <= right; j++) total += values[i+j] * kernel[j];
      averages[i] = total / (1 + mass[left] + mass[right]);
    }
  } else {
    let start = 0;
    for (let i = 0; i < n; i++) {
      if (i && i % 256 === 0) yield;
      while (steps[i] - steps[start] > radius) start++;
      let total = 0, mass = 0;
      for (let j = start; j < n && steps[j] - steps[i] <= radius; j++) {
        const d = Math.abs(steps[j] - steps[i]);
        const w = integer ? kernel[d] : weight(d);
        total += values[j] * w;
        mass += w;
      }
      averages[i] = total / mass;
    }
  }
  return averages;
}

// Normal chart draws need synchronous data. The editor can pause the same
// computation between chunks without publishing a partially smoothed curve.
function smooth(points, mode, strength, relative, jump = 0) {
  const chunks = smoothChunks(points,mode,strength,relative,jump);
  let step;
  do step = chunks.next(); while (!step.done);
  return step.value;
}

function* smoothChunks(points, mode, strength, relative, jump = 0) {
  if (!points.length) return [];
  let avg = points[0][1], sum = 0;
  const offset = relative ? points[0][0] : 0;
  const span = points.at(-1)[0] - points[0][0] || 1;
  const gaussian = mode === "gaussian" && (yield* gaussianAverage(points,strength));
  const decayBase = Math.min(.999, Math.sqrt(strength / 100));
  let weight = 0;
  const result = new Array(points.length);
  for (let index = 0; index < points.length; index++) {
    if (index && index % 16384 === 0) yield;
    const step = points[index][0], value = points[index][1];
    if (mode === "ema") {
      // Auto follows the jump and its return immediately. Fixed EMA never
      // receives a jump threshold and keeps the usual recurrence.
      const sudden = jump && index && Math.abs(value-points[index-1][1])>jump;
      avg = sudden ? value : avg * strength / 100 + value * (1 - strength / 100);
    } else if (mode === "twema") {
      // Express the full x range in 1000 units so irregularly spaced steps decay differently.
      const delta = index ? (step - points[index-1][0]) * 1000 / span : 0;
      const decay = decayBase ** delta;
      sum = value + sum * decay;
      weight = 1 + weight * decay;
      avg = sum / weight;
    } else if (gaussian) {
      avg = gaussian[index];
    } else if (mode === "mean") {
      sum += value;
      if (index >= strength) sum -= points[index - strength][1];
      avg = sum / Math.min(index + 1, strength);
    } else avg = value;
    result[index] = {x:step - offset,step,value,avg};
  }
  return result;
}

const traceExtents = new WeakMap();
// Draw raw histories directly from [step,value] pairs. Smoothed traces
// retain both avg and value for comparisons with the original series.
function traceSource(line) {
  if (line.mode === "raw" && line.points) {
    return {points:line.points,field:0,offset:line.relative ? line.points[0][0] : 0};
  }
  return {points:line.data,field:"x",offset:0};
}

function traceExtent(line) {
  const {points,field,offset} = traceSource(line);
  const source = line.samples || points;
  let extent = traceExtents.get(source);
  if (!extent && points.length) {
    let low = Infinity, high = -Infinity, rawLow = Infinity, rawHigh = -Infinity;
    if (field === 0) {
      for (let i = 0; i < points.length; i++) {
        low = Math.min(low,points[i][1]);
        high = Math.max(high,points[i][1]);
      }
      rawLow = low;
      rawHigh = high;
    } else {
      for (const p of points) {
        low = Math.min(low,p.avg);
        high = Math.max(high,p.avg);
        rawLow = Math.min(rawLow,p.value);
        rawHigh = Math.max(rawHigh,p.value);
      }
    }
    extent = {low,high,rawLow,rawHigh,first:points[0][field]-offset,last:points.at(-1)[field]-offset};
    traceExtents.set(source,extent);
  }
  return extent;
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

// Series are sorted by X. Find the first item at or after the boundary,
// or strictly after it when computing the right edge of a zoom window.
function traceBound(data, x, upper = false, field = "x") {
  let a = 0, b = data.length;
  while (a < b) {
    const mid = Math.floor((a + b) / 2);
    if (data[mid][field] < x || (upper && data[mid][field] === x)) a = mid + 1;
    else b = mid;
  }
  return a;
}

function nearest(data, x, field = "x") {
  let a = Math.min(traceBound(data,x,false,field),data.length-1);
  if (a && Math.abs(data[a - 1][field] - x) < Math.abs(data[a][field] - x)) a--;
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

// Use the union of X coordinates, so a sparse run never hides a denser one.
// Reject dense spans before allocating and sorting a merged set of samples.
function axisGaps(lines, axes, low, high) {
  if (axes.breakMode === "off" || !(low < high)) return [];
  const manual = axes.breakMode === "manual";
  const threshold = (high-low)*.30;
  const sources = lines.map(line => line.points
    ? {points:line.points,field:0,offset:line.relative && line.points.length ? line.points[0][0] : 0}
    : traceSource(line));
  const xs = new Set();
  for (const {points,field,offset} of sources) {
    let previous = low, largest = 0;
    const start = traceBound(points,low+offset,false,field);
    const end = traceBound(points,high+offset,true,field);
    if (!manual) {
      for (let i=start;i<end;i++) {
        const x = points[i][field]-offset;
        largest = Math.max(largest,x-previous);
        previous = x;
      }
      if (Math.max(largest,high-previous) <= threshold) return [];
    }
    for (let i=start;i<end;i++) xs.add(points[i][field]-offset);
  }
  const x = [...xs].sort((a,b)=>a-b);
  if (manual) {
    const {gapStart:a,gapEnd:b} = axes;
    return a < b && x[0] < a && b < x.at(-1) && !x.some(v=>v>a && v<b) ? [[a,b]] : [];
  }
  if (x.length < 10) return [];
  const candidates = [];
  for (let i=5;i<=x.length-5;i++) {
    if (x[i]-x[i-1] > threshold) candidates.push(i);
  }
  if (!candidates.length) return [];
  const intervals = x.slice(1).map((v,i)=>v-x[i]).sort((a,b)=>a-b);
  const mid = Math.floor(intervals.length/2);
  const median = (intervals[mid]+intervals[intervals.length-1-mid])/2;
  const span = i => x[i]-x[i-1];
  const chosen = [];
  for (const i of candidates.sort((a,b)=>span(b)-span(a))) {
    if (span(i) > 20*median && chosen.every(j=>Math.abs(i-j)>=5)) chosen.push(i);
    if (chosen.length === 2) break;
  }
  return chosen.sort((a,b)=>a-b).map(i=>[x[i-1],x[i]]);
}

// The same mapping drives the canvas, pointer hit tests, box zoom and exports.
function horizontalScale(low,high,left,right,gaps=[],space=32) {
  const cuts = gaps.filter(([a,b])=>low<a && b<high);
  const size = Math.min(space,(right-left)/6);
  const segments = [];
  const markers = [];
  const remaining = high-low-cuts.reduce((n,[a,b])=>n+b-a,0);
  const width = right-left-cuts.length*size;
  const minimum = cuts.length ? Math.min(65,width/(cuts.length+1)*.7) : 0;
  let start = low, pixel = left;
  for (const [a,b] of [...cuts,[high,high]]) {
    const length = minimum+(width-minimum*(cuts.length+1))*(a-start)/remaining;
    const end = a===high ? right : pixel+length;
    segments.push({start,end:a,left:pixel,right:end});
    if (a!==high) markers.push({a,b,x:end+size/2});
    start = b;
    pixel = end+size;
  }
  function px(x) {
    if (!cuts.length) return left+(x-low)/(high-low)*(right-left);
    const part = segments.find(s=>x<=s.end) ?? segments.at(-1);
    return part.left+(x-part.start)/(part.end-part.start)*(part.right-part.left);
  }
  function fromX(x) {
    for (const s of segments) {
      if (x <= s.right) return s.start+Math.max(0,x-s.left)/(s.right-s.left)*(s.end-s.start);
      if (x <= s.right+size/2) return s.end;
    }
    return high;
  }
  const crosses = (a,b) => markers.length > 0 && markers.some(m=>a<=m.a && b>=m.b);
  function ticks(count,integer) {
    if (!markers.length) return zoomScale(low,high,count,integer);
    return segments.flatMap(s=>{
      const n = Math.max(1,Math.floor(count*(s.right-s.left)/width));
      if (n<=2) return [s.start,s.end];
      return zoomScale(s.start,s.end,n,integer);
    });
  }
  function labelX(value,pad,width) {
    let center = Math.max(pad, Math.min(px(value),width-pad));
    for (const m of markers) {
      const margin = pad + 14;
      if (value<=m.a) center = Math.min(center,m.x-margin);
      if (value>=m.b) center = Math.max(center,m.x+margin);
    }
    return center;
  }
  return {px,fromX,crosses,markers,segments,ticks,labelX};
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
  const xMin = Math.max(frame.view.xMin, frame.continuousX ? frame.fromX(left) : Math.floor(frame.fromX(left)));
  const xMax = Math.min(frame.view.xMax, frame.continuousX ? frame.fromX(right) : Math.ceil(frame.fromX(right)));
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
function traceOrder(series, focusId = "") {
  const start = line => line.startedAt ?? line.created ?? 0;
  return [...series].sort((a,b) => Number(a.id === focusId) - Number(b.id === focusId)
    || start(a) - start(b) || (a.created ?? 0) - (b.created ?? 0));
}

// Hit-test the visible main stroke, including the space between sparse samples.
// Faint raw traces are intentionally ignored so noise cannot steal a comparison drag.
function lineAt(series, frame, point) {
  let id = null, best = 6 ** 2;
  for (const line of series) {
    const {points,field,offset} = traceSource(line);
    const range = traceWindow(points,frame.fromX(point.x-6)+offset,frame.fromX(point.x+6)+offset,field);
    if (!range) continue;
    let ax, ay;
    for (let i = range.start; i < range.end; i++) {
      const p = points[i];
      const bx = frame.px(p[field]-offset), by = frame.py(field === 0 ? p[1] : p.avg);
      if (ax === undefined || frame.crosses?.(points[i-1][field]-offset,p[field]-offset)) { ax = bx; ay = by; }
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

const mutedTraceAlpha = .15;
function traceStyle(id, hover, original, stroke = {}) {
  const alpha = (original ? stroke.rawOpacity ?? 20 : stroke.opacity ?? 100) / 100;
  const width = original ? 1 : stroke.width ?? 2;
  if (hover && id !== hover) return {alpha:alpha * mutedTraceAlpha, width:original ? 1 : width * .75};
  return {alpha, width:hover && !original ? width + 1 : width};
}

// Include the neighbouring samples so lines crossing a zoom boundary stay intact.
function traceWindow(points, x0, x1, field = "x") {
  const n = points.length;
  if (!n || points[0][field] > x1 || points[n-1][field] < x0) return null;
  const start = points[0][field] < x0 ? traceBound(points,x0,false,field) - 1 : 0;
  const end = points[n-1][field] > x1 ? traceBound(points,x1,true,field) + 1 : n;
  return {start,end};
}

// Only reduce geometry for the current canvas resolution. Keep both ends and
// both extrema of each device-pixel column in time order, including spikes.
// Tooltips, zoom selection and exports still read the full series.
function columnSamples(points, key, start, end, x0, x1, columns, field = "x", pixel) {
  const scale = columns / (x1 - x0);
  const column = pixel ? i => Math.floor(pixel(points[i][field])) : i => Math.floor((points[i][field] - x0) * scale);
  const samples = [];
  for (let i = start; i < end;) {
    const first = i, x = column(i);
    let lo = i, hi = i;
    while (++i < end && column(i) === x) {
      if (points[i][key] < points[lo][key]) lo = i;
      if (points[i][key] > points[hi][key]) hi = i;
    }
    const last = i - 1;
    samples.push(points[first]);
    if (lo > hi) [lo,hi] = [hi,lo];
    if (lo > first && lo < last) samples.push(points[lo]);
    if (hi > lo && hi < last) samples.push(points[hi]);
    if (last > first) samples.push(points[last]);
  }
  return samples;
}

// Cache one viewport per transform. The same traces can survive a refresh,
// a new Run selection or a panel reordering without rescanning their history.
const projections = new WeakMap();
function projectedTrace(line,key,x0,x1,columns,axis) {
  const broken = axis?.markers.length ? axis : null;
  const {points,field,offset} = traceSource(line);
  const source = line.samples || points;
  let view = projections.get(source);
  if (!view || view.x0 !== x0 || view.x1 !== x1 || view.columns !== columns || view.broken !== broken) {
    view = {x0,x1,columns,broken};
    projections.set(source,view);
  }
  if (view[key]) return view[key];
  const range = traceWindow(points,x0+offset,x1+offset,field);
  if (!range) return null;
  const {start,end} = range;
  const samples = end - start > columns * 4
    ? columnSamples(points,field === 0 ? 1 : key,start,end,x0+offset,x1+offset,columns,field,
        broken ? x => broken.px(x-offset) : null)
    : (start === 0 && end === points.length ? points : points.slice(start,end));
  return view[key] = {samples,count:end-start,field,offset};
}

function showComparison(tooltip, box, point, rows, active) {
  const rect = box.getBoundingClientRect();
  const dialog = box.closest("dialog")?.getBoundingClientRect();
  // The same rows typically stay under the pointer for many frames.
  const items = tooltip.children;
  while (items.length > rows.length) tooltip.lastChild.remove();
  rows.forEach((item,i) => {
    let row = items[i];
    if (!row) {
      row = el("div","tip-row");
      row.append(el("i"),el("span","tip-value"),el("span","tip-name"));
      tooltip.append(row);
    }
    row.classList.toggle("active",item === active);
    row.style.color = curveColor(item.line.color);
    if (item.line.style != null) styleLineSample(row.firstChild,item.line.style);
    const value = item.p.x + ": " + numberText(item.value);
    if (row.children[1].textContent !== value) row.children[1].textContent = value;
    if (row.lastChild.textContent !== item.line.name) row.lastChild.textContent = item.line.name;
  });
  if (tooltip.hidden) tooltip.hidden = false;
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

// Broadcast data coordinates once per frame. Only mounted, visible charts participate.
const cursorLink = {
  enabled:false, targets:new Set(), source:null, frame:0,
  send(source,axis,x,raw) {
    if (!this.enabled) return;
    this.source = source;
    this.position = {axis,x,raw};
    if (!this.frame) this.frame = requestAnimationFrame(()=>{
      this.frame = 0;
      for (const target of this.targets) if (target !== this.source) target(this.position);
    });
  },
  clear(source) {
    if (!this.source || (source && source !== this.source)) return;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.source = null;
    for (const target of this.targets) target(null);
  }
};

function drawChart(box, series, initialZoom, onZoom, axes = {}, preview = false, linked = false, selectedCurve) {
  let layers, focusId;
  const [base, cursor] = box.querySelectorAll("canvas");
  const tooltip = box.querySelector(".tip"), badge = box.querySelector(".zoom-range");
  let frame, pointer, drag = null, zoom = initialZoom, animation = 0;
  let hover = "", onScreen = false;
  let xMin = Infinity, xMax = -Infinity, yMin = Infinity, yMax = -Infinity;
  let measured = false, continuousX = false, gaps = [], expanded = false;
  const gapButtons = [];
  function measure() {
    if (measured) return;
    continuousX = series.some(line => line.continuousX);
    focusId = selectedCurve?.();
    if (!series.some(line => line.id === focusId)) focusId = "";
    // Clicking a hovered legend can select it before pointerleave fires.
    if (focusId) hover = "";
    layers = traceOrder(series,focusId);
    xMin = yMin = Infinity;
    xMax = yMax = -Infinity;
    for (const line of series) {
      const extent = traceExtent(line);
      if (!extent) continue;
      const {low,high,rawLow,rawHigh,first,last} = extent;
      xMin = Math.min(xMin,first);
      xMax = Math.max(xMax,last);
      if (line.band) for (const [,lo,hi] of line.band) {
        yMin = Math.min(yMin,lo);
        yMax = Math.max(yMax,hi);
      }
      yMin = Math.min(yMin,low,line.original ? rawLow : low);
      yMax = Math.max(yMax,high,line.original ? rawHigh : high);
    }
    gaps = series.some(line=>line.band) ? [] : axisGaps(series.filter(visible),axes,
      Math.max(xMin,axes.xMin ?? -Infinity), Math.min(xMax,axes.xMax ?? Infinity));
    measured = true;
  }
  const visible = line => !line.hidden && (!zoom?.runId || zoom.runId === line.id);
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
    measure();
    // Keep narrow panels from rounding the data range out to a few very large intervals.
    const xs = scale(xMin, xMax, Math.max(6, tickCount()), !continuousX), ys = scale(yMin, yMax, 5);
    const [x0,x1] = axisLimits(gaps.length ? {start:xMin,end:xMax} : xs, axes.xMin, axes.xMax);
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
    frame.focus();
  }
  function paint(view) {
    discardCache();
    const w = box.clientWidth, h = box.clientHeight;
    if (!w || !h || xMin === Infinity) return;
    const {left, top, xMin:x0, xMax:x1, yMin:y0, yMax:y1} = view;
    const right = w - 19, bottom = h - 27;
    if (left >= right || top >= bottom) { frame = null; return; }
    const ctx = prepare(base, w, h);
    const overlay = prepare(cursor, w, h);
    const axis = horizontalScale(x0,x1,left,right,expanded ? [] : gaps);
    const {px,fromX,crosses} = axis;
    const markers = expanded && gaps.length ? [{x:(left+right)/2}] : axis.markers;
    while (gapButtons.length > markers.length) gapButtons.pop().remove();
    markers.forEach(({x,a,b},i)=>{
      if (!gapButtons[i]) {
        const toggle = el("button","axis-break");
        toggle.type = "button";
        toggle.onclick = () => { expanded = !expanded; redraw(); };
        gapButtons.push(toggle);
        box.append(toggle);
      }
      const toggle = gapButtons[i];
      toggle.style.left = x+"px";
      toggle.classList.toggle("expanded",expanded);
      toggle.textContent = expanded ? tr("foldGap") : "//";
      toggle.title = expanded ? tr("foldGap") : tr("expandGap",{range:a+" – "+b,span:Number((b-a).toPrecision(8))});
      toggle.setAttribute("aria-label",toggle.title);
    });
    const py = y => bottom - (bottom - top) * (y - y0) / (y1 - y0);

    const fromY = y => y0 + (y1 - y0) * (bottom - y) / (bottom - top);
    const clear = (hide = true) => {
      overlay.clearRect(0, 0, w, h);
      if (hide && !tooltip.hidden) tooltip.hidden = true;
    };
    frame = {continuousX, crosses, view, left, right, top, bottom, px, py, fromX, fromY, overlay, clear, focus};
    const styles = getComputedStyle(box);
    const ticks = zoomScale(y0, y1, 5);
    const columns = Math.ceil((right - left) * base.width / w);
    const crowded = !zoom?.runId && series.length >= 6;
    let focusTheme = document.documentElement.dataset.theme;
    let tint = styles.getPropertyValue("--surface");
    let grid = styles.getPropertyValue("--grid-" + focusTheme);
    let hasTrace = !zoom && !Object.keys(axes).length;
    function plot(ctx, line, key, faded, theme, selected = "") {
      ctx.strokeStyle = ctx.fillStyle = curveColor(line.color, theme);
      const style = traceStyle(line.id,selected,faded,line.stroke);
      // Keep edit focus on the base canvas while the cursor layer shows tooltips.
      ctx.globalAlpha = focusId && line.id !== focusId ? style.alpha * mutedTraceAlpha : style.alpha;
      // A one-pixel stroke keeps dense, overlapping traces legible. Browsers
      // can draw it without tessellating a wide join for every turn.
      const trace = projectedTrace(line,key,x0,x1,columns,axis);
      if (!trace) return;
      const {samples:points,count,field,offset} = trace;
      const value = field === 0 ? 1 : key;
      ctx.lineWidth = !selected && crowded && line.stroke?.width == null && count > columns ? 1 : style.width;
      ctx.lineJoin = "round";
      ctx.beginPath();
      // Keep both boundary segments, even when the box falls between two samples.
      if (!hasTrace) {
        let low = Infinity, high = -Infinity;
        for (let i = 0; i < points.length; i++) {
          const p = points[i];
          const x = p[field] - offset;
          let v = p[value];
          if (x < x0 || x > x1) {
            const q = points[i + (x < x0 ? 1 : -1)];
            v += (q[value] - v) * ((x < x0 ? x0 : x1) - x) / (q[field] - p[field]);
          }
          low = Math.min(low, v);
          high = Math.max(high, v);
        }
        hasTrace = low <= y1 && high >= y0;
      }
      if (axis.markers.length) {
        let previous;
        for (const p of points) {
          const x = p[field]-offset, y = p[value];
          if (previous === undefined || crosses(previous,x)) ctx.moveTo(px(x),py(y));
          else ctx.lineTo(px(x),py(y));
          previous = x;
        }
      } else if (field === 0) {
        for (const p of points) ctx.lineTo(px(p[0] - offset),py(p[1]));
      } else {
        for (const p of points) ctx.lineTo(px(p.x),py(p[key]));
      }
      if (line.style != null) ctx.setLineDash(metricDashes[line.style]);
      ctx.stroke();
      if (line.style != null) ctx.setLineDash([]);
      if (count < 40 && !faded) {
        for (const p of points) {
          ctx.beginPath(); ctx.arc(px(p[field] - offset),py(p[value]),3,0,2*Math.PI); ctx.fill();
        }
      }
    }
    // The main canvas always holds the normal chart. Sidebar and legend hover
    // borrow the cursor layer, so a sweep never invalidates the theme cache.
    function focus() {
      if (drag || pointer) return;
      clear();
      if (!hover || !hasTrace) return;
      const theme = document.documentElement.dataset.theme;
      if (theme !== focusTheme) {
        focusTheme = theme;
        tint = styles.getPropertyValue("--surface");
        grid = styles.getPropertyValue("--grid-" + theme);
      }
      overlay.save();
      overlay.beginPath();
      overlay.rect(left,top,right-left,bottom-top);
      overlay.clip();
      overlay.globalAlpha = 1 - mutedTraceAlpha;
      overlay.fillStyle = tint;
      overlay.fillRect(left,top,right-left,bottom-top);
      overlay.strokeStyle = grid;
      overlay.lineWidth = 1;
      overlay.beginPath();
      for (const value of ticks) {
        const y = Math.round(py(value)) + .5;
        overlay.moveTo(left,y);
        overlay.lineTo(right,y);
      }
      overlay.stroke();
      for (const line of series) {
        if ((line.id !== hover && line.runId !== hover) || !visible(line)) continue;
        if (line.original) plot(overlay,line,"value",true,theme,line.id);
        plot(overlay,line,"avg",false,theme,line.id);
      }
      overlay.restore();
    }
    function draw(ctx, theme) {
      ctx.font = "11px system-ui, sans-serif";
      ctx.strokeStyle = styles.getPropertyValue("--grid-" + theme);
      ctx.fillStyle = styles.getPropertyValue("--axis-" + theme);
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      for (const value of ticks) {
        const y = Math.round(py(value)) + .5;
        ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(right, y); ctx.stroke();
        ctx.fillText(tickText(value,y0,y1), left - 9, y);
      }
      ctx.textAlign = "center";
      let lastLabel = -Infinity;
      for (const value of axis.ticks(tickCount(), !continuousX)) {
        const label = tickText(value,x0,x1);
        const pad = ctx.measureText(label).width / 2 + 1;
        const center = axis.labelX(value,pad,w);
        if (center-pad < lastLabel || axis.markers.some(m=>Math.abs(center-m.x)<pad+13)) continue;
        ctx.fillText(label, center, bottom + 18);
        lastLabel = center+pad+4;
      }
      // Clip segments at the border instead of dropping out-of-range Y samples.
      ctx.save();
      ctx.beginPath(); ctx.rect(left, top, right - left, bottom - top); ctx.clip();
      for (const line of layers) {
        if (!visible(line) || !line.band?.length) continue;
        ctx.save();
        ctx.globalAlpha = .17;
        ctx.fillStyle = curveColor(line.color,theme);
        ctx.beginPath();
        for (const [x,lo] of line.band) ctx.lineTo(px(x),py(lo));
        for (let i=line.band.length-1; i>=0; i--) {
          const [x,,hi] = line.band[i];
          ctx.lineTo(px(x),py(hi));
        }
        ctx.fill();
        ctx.restore();
      }
      for (const line of layers) if (visible(line) && line.original) plot(ctx,line,"value",true,theme);
      for (const line of layers) if (visible(line)) plot(ctx,line,"avg",false,theme);
      ctx.restore();
      if (!hasTrace && !animation) {
        ctx.fillText(tr("noLine"), (left + right) / 2, (top + bottom) / 2);
      }
    }
    const theme = document.documentElement.dataset.theme;
    draw(ctx, theme);
    if (hover) focus();
    if (preview || animation || !onScreen || !window.requestIdleCallback) return;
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
    if (zoom?.runId !== range?.runId) measured = false;
    zoom = range;
    label(range);
    measure();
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
  // A background tab can lose its canvas pixels without a resize or a data
  // revision. Repaint from the current series before the next browser paint,
  // even for paused and finished runs. Never fetch data just to restore a plot.
  function restorePlot() {
    if (document.hidden || !onScreen || !box.isConnected) return;
    pointer = null;
    tooltip.hidden = true;
    redraw();
  }
  function watchPlot(active) {
    if (onScreen === active) return;
    onScreen = active;
    if (linked) {
      if (active) cursorLink.targets.add(receive);
      else { cursorLink.targets.delete(receive); cursorLink.clear(receive); }
    }
    const method = active ? "addEventListener" : "removeEventListener";
    document[method]("visibilitychange", restorePlot);
    base[method]("contextrestored", restorePlot);
    cursor[method]("contextrestored", restorePlot);
    window[method]("themechange", changeTheme);
  }
  // ResizeObserver runs before paint. On a new grid, draw nearby cards in
  // that first frame rather than waiting for the first intersection event.
  const observer = new ResizeObserver(() => {
    if (!onScreen) {
      const rect = box.getBoundingClientRect();
      if (rect.bottom < -250 || rect.top > innerHeight + 250) return;
      watchPlot(true);
    }
    if (!document.hidden) redraw();
  });
  observer.observe(box);
  const visibility = new IntersectionObserver(entries => {
    if (!box.isConnected) return;
    watchPlot(entries.at(-1).isIntersecting);
    if (onScreen) {
      observer.observe(box);
    } else {
      discardCache();
      cancelDrag();
      cancelAnimationFrame(animation);
      animation = 0;
      pointer = null;
      frame = null;
      observer.unobserve(box);
    }
  }, {rootMargin:"250px"});
  visibility.observe(box);
  function receive(position) {
    if (!frame || !onScreen || drag || pointer || animation) return;
    frame.clear();
    if (!position || (axes.axis ?? "step") !== position.axis) return;
    const {x,raw} = position;
    const {overlay:ctx,view,px,py,top,bottom,left,right} = frame;
    if (x<view.xMin || x>view.xMax || (!expanded && gaps.some(([a,b])=>x>a && x<b))) return;
    const at = px(x);
    ctx.save();
    ctx.strokeStyle = getComputedStyle(box).getPropertyValue("--axis");
    ctx.setLineDash([4,3]);
    ctx.beginPath(); ctx.moveTo(at,top); ctx.lineTo(at,bottom); ctx.stroke();
    ctx.font = "11px system-ui";
    const surface = getComputedStyle(box).getPropertyValue("--surface");
    let y = top + 5;
    for (const line of layers) {
      if (!visible(line)) continue;
      const {points,field,offset} = traceSource(line);
      if (!points.length || x+offset<points[0][field] || x+offset>points.at(-1)[field]) continue;
      const sample = nearest(points,x+offset,field);
      const step = sample[field]-offset;
      if (step<view.xMin || step>view.xMax || frame.crosses(Math.min(x,step),Math.max(x,step))) continue;
      const value = field === 0 ? sample[1] : raw ? sample.value : sample.avg;
      const ink = curveColor(line.color);
      ctx.fillStyle = ink;
      if (py(value)>=top && py(value)<=bottom) {
        ctx.beginPath(); ctx.arc(px(step),py(value),3,0,2*Math.PI); ctx.fill();
      }
      if (y+17>bottom) break;
      const label = numberText(step)+" · "+numberText(value);
      const width = ctx.measureText(label).width+12;
      const start = Math.max(left,at+width+7<=right ? at+7 : at-width-7);
      ctx.fillStyle = surface;
      ctx.fillRect(start,y,width,17);
      ctx.fillStyle = ink;
      ctx.fillRect(start,y,2,17);
      ctx.fillText(label,start+6,y+12);
      y+=18;
    }
    ctx.restore();
  }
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
    if (linked) cursorLink.clear(receive);
    if (!onZoom || !frame || drag || e.button !== 0 || !e.isPrimary) return;
    pointer = null;
    if (animation) setZoom(zoom, false);
    const point = local(e);
    const runId = zoom?.runId || (point.inside && series.length > 1 ? lineAt(layers.filter(visible), frame, point) : null);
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
    const point = local(e), x = point.x;
    const compare = point.inside && !drag && !document.body.classList.contains("sorting");
    clear(!compare);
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
    if (!compare) { pointer = null; if (linked) cursorLink.clear(receive); return; }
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
      const {points,field,offset} = traceSource(line);
      const sample = nearest(points,pos+offset,field);
      const p = field === 0 ? {x:sample[0]-offset,avg:sample[1],value:sample[1]} : sample;
      if (frame.crosses(Math.min(pos,p.x),Math.max(pos,p.x))) continue;
      if (px(p.x) < frame.left || px(p.x) > frame.right) continue;
      // Sparse curves still have a meaningful nearest sample between their endpoints.
      if ((pos + offset < points[0][field] || pos + offset > points.at(-1)[field]) && Math.abs(px(p.x) - x) > 35) continue;
      const value = e.altKey ? p.value : p.avg;
      const y = py(value);
      if (y < top || y > bottom) continue;
      overlay.fillStyle = curveColor(line.color);
      overlay.beginPath(); overlay.arc(px(p.x), y, 4, 0, 2 * Math.PI); overlay.fill();
      const row = {line, p, value, distance:Math.hypot(px(p.x) - x, y - point.y)};
      rows.set(line, row);
      if (!active || row.distance <= active.distance) active = row;
    }
    if (linked) {
      if (active) cursorLink.send(receive,axes.axis ?? "step",active.p.x,e.altKey);
      else cursorLink.clear(receive);
    }
    if (!active) { tooltip.hidden = true; return; }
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
    if (linked) cursorLink.clear(receive);
    pointer = null;
    if (!drag) frame?.focus();
  };
  base.ondblclick = () => { if (zoom) onZoom?.(null); };
  function escape(e) {
    if (drag && e.key === "Escape") {
      e.preventDefault();
      redraw();
    }
  }
  function highlight(id) {
    // Apply to already emphasizes the selected curve on the base canvas.
    if (selectedCurve?.()) id = "";
    if (hover === id) return;
    hover = id;
    if (onScreen && frame && !animation && !drag) frame.focus();
  }
  function snapshot() {
    return {domain:layout(), zoom, series:series.filter(visible), gaps:expanded ? [] : gaps};
  }
  function replaceSeries(next, bounds = {}, range, animate = false) {
    series = next;
    if (axes.breakMode !== bounds.breakMode || axes.gapStart !== bounds.gapStart ||
        axes.gapEnd !== bounds.gapEnd || axes.axis !== bounds.axis) expanded = false;
    axes = bounds;
    measured = false;
    // A request started before pointerdown can finish mid-drag. Finish the
    // selection in the original coordinates, then paint the latest samples.
    if (drag) return;
    if (!preview && (!onScreen || document.hidden)) {
      zoom = range;
      discardCache();
      return;
    }
    const compare = pointer && !tooltip.hidden;
    setZoom(range, animate);
    if (compare) base.onpointermove(pointer);
  }
  return {setZoom, highlight, snapshot, replaceSeries, dispose() {
    window.removeEventListener("keydown", escape);
    cancelAnimationFrame(animation);
    watchPlot(false);
    discardCache();
    for (const toggle of gapButtons) toggle.remove();
    cursorLink.targets.delete(receive);
    if (linked) cursorLink.clear(receive);
    visibility.disconnect();
    observer.disconnect();
  }};
}
