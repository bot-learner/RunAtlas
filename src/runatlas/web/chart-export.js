"use strict";

// Use the visible data and scale, independent of display DPI and the current
// hover/drag overlays. All formats share the same layout and clipped traces.
function chartFilename(title, format) {
  const safe = title.replace(/[\\/:*?"<>|\x00-\x1f]/g,"_").trim().replace(/^\.+|\.+$/g,"");
  return (Array.from(safe).slice(0,60).join("") || "chart") + "." + format;
}

function chartFigure(title, {domain,zoom,series,gaps}, axisLabel, paper = null) {
  const {xMin,xMax,yMin,yMax} = domain;
  const css = getComputedStyle(document.documentElement);
  const color = key => paper ? ({surface:"#ffffff",grid:"#d9dfe5",axis:"#27313a"}[key] ?? "#161616") : css.getPropertyValue("--" + key).trim();
  const font = paper ? '"Times New Roman", Times, serif' : "system-ui, sans-serif";
  const width = paper ? paper.mm * 144 / 25.4 : 960;
  const margin = paper ? 18 : 32, text = [], guides = [], traces = [];
  const palette = ["#0072B2","#D55E00","#009E73","#CC79A7","#000000","#E69F00","#56B4E9"];
  const ids = new Map();
  function ink(line) {
    if (!paper) return curveColor(line.color);
    const id = line.runId ?? line.id;
    if (!ids.has(id)) ids.set(id,palette[ids.size % palette.length]);
    return ids.get(id);
  }
  const sizePx = paper ? paper.pt * 2 : 14;
  const measure = document.createElement("canvas").getContext("2d");
  function label(value,x,y,size,ink,anchor="start",bold=false) {
    text.push({value,x,y,size:paper ? sizePx : size,ink,anchor,bold});
  }
  function wrap(value,limit) {
    const rows = [];
    let row = "";
    for (const char of value.replace(/[\x00-\x1f]/g," ")) {
      if (row && measure.measureText(row + char).width > limit) {
        rows.push(row);
        row = "";
      }
      row += char;
    }
    return rows.concat(row);
  }
  let y = paper ? 20 : 34;
  measure.font = "600 22px system-ui, sans-serif";
  for (const row of paper ? [] : wrap(title,width - 2*margin)) {
    label(row,width/2,y,22,color("ink"),"middle",true);
    y += 30;
  }
  if (zoom && !paper) {
    label(rangeText(zoom),width/2,y,14,color("teal"),"middle");
    y += 24;
  }
  // Keep the full names even when the on-screen card abbreviates its legend.
  measure.font = sizePx + "px " + font;
  const legendHeight = Math.max(24,sizePx+6);
  let x = margin;
  for (const line of paper?.legend === "none" ? [] : series) {
    const duplicate = series.some(other => other !== line && other.name === line.name);
    const name = line.name + (duplicate ? " · " + line.id : "") + (paper ? "" : " · " + line.label);
    const rows = wrap(name,width - 2*margin - 38);
    const length = Math.ceil(measure.measureText(rows[0]).width) + 38;
    if (x !== margin && x + length > width - margin) {y += legendHeight; x = margin;}
    guides.push({x,y,length:26,ink:ink(line),weight:paper ? 2*paper.weight : 4,dash:metricDashes[line.style]});
    rows.forEach((row,i) => label(row,x + 36,y + (paper ? legendHeight : 21)*i,14,color("subtle")));
    y += (paper ? legendHeight : 21)*(rows.length - 1);
    x += length + 24;
  }

  const below = paper?.legend === "bottom";
  const top = below || paper?.legend === "none" ? 20 : y + 34;
  const bottom = top + (paper ? width * .55 : 410);
  const height = bottom + 80 + (below ? y+12 : 0);
  if (below) for (const item of [...guides,...text]) item.y += bottom + 60;
  const yticks = zoomScale(yMin,yMax,5).map(v=>[v,tickText(v,yMin,yMax)]);
  const left = margin + 14 + Math.ceil(Math.max(0,...yticks.map(([,s])=>measure.measureText(s).width)));
  const right = width - margin;
  const axis = horizontalScale(xMin,xMax,left,right,gaps,56);
  const {px} = axis;
  const py = value => bottom - (bottom-top)*(value-yMin)/(yMax-yMin);
  const spine = {ink:color("axis"),weight:1.5};
  for (const [value,s] of yticks) {
    const y = py(value);
    if (!paper || y < bottom - 1) {
      guides.push({x:left,y,length:right-left,ink:color("grid"),weight:1,dash:paper ? [4,5] : []});
    }
    if (paper) guides.push({...spine,x:left-6,y,length:6});
    label(s,left-12,py(value),14,color("axis"),"end");
  }
  const spacing = Math.max(82, ...[xMin,xMax].map(n=>measure.measureText(tickText(n,xMin,xMax)).width+28));
  for (const marker of axis.markers) label("//",marker.x,bottom+22,17,color("teal"),"middle",true);
  let last = -Infinity;
  for (const v of axis.ticks(Math.max(2,Math.floor((right-left)/spacing)),!series.some(line=>line.continuousX))) {
    const s = tickText(v,xMin,xMax);
    const pad = measure.measureText(s).width/2 + 6;
    const x = axis.labelX(v,pad,width);
    if (x-pad < last || axis.markers.some(m=>Math.abs(m.x-x)<pad+10)) continue;
    if (paper) guides.push({...spine,x:px(v),y:bottom,length:0,dy:6});
    label(s,x,bottom+22,14,color("axis"),"middle");
    last = x+pad;
  }
  if (paper) {
    guides.push({...spine,x:left,y:top,length:0,dy:bottom-top});
    guides.push({...spine,x:left,y:bottom,length:right-left});
  }
  label(axisLabel ?? xTitle("step"),(left+right)/2,bottom+52,15,color("subtle"),"middle");

  const layers = traceOrder(series);
  for (const raw of [true,false]) {
    for (const line of layers) {
      if (raw && !line.original) continue;
      const range = traceWindow(line.data,xMin,xMax);
      if (!range) continue;
      const parts = [[]];
      for (let i=range.start;i<range.end;i++) {
        const p = line.data[i];
        if (i>range.start && axis.crosses(line.data[i-1].x,p.x)) parts.push([]);
        parts.at(-1).push([+px(p.x).toFixed(3), +py(raw ? p.value : p.avg).toFixed(3)]);
      }
      for (const points of parts) traces.push({points, ink:ink(line), dash:metricDashes[line.style], dots:!raw && points.length<40,
        ...traceStyle(line.id,"",raw,line.stroke), ...(paper && !raw ? {width:2*paper.weight} : {})});
    }
  }
  return {width,height,font,mm:paper?.mm,background:color("surface"),text,guides,traces,
    area:{x:left,y:top,width:right-left,height:bottom-top}};
}

function chartSVG(fig) {
  const ns = "http://www.w3.org/2000/svg";
  function node(parent,tag,attributes) {
    const n = document.createElementNS(ns,tag);
    for (const [key,value] of Object.entries(attributes)) n.setAttribute(key,value);
    parent?.append(n);
    return n;
  }
  const {width,height} = fig;
  const root = node(null,"svg",{width,height,viewBox:"0 0 "+width+" "+height,
    ...(fig.mm ? {width:fig.mm+"mm",height:height*fig.mm/width+"mm"} : {}), "font-family":fig.font});
  node(root,"rect",{width,height,fill:fig.background});
  node(node(root,"clipPath",{id:"plot"}),"rect",fig.area);
  for (const g of fig.guides) {
    node(root,"line",{x1:g.x,x2:g.x+g.length,y1:g.y,y2:g.y+(g.dy ?? 0),stroke:g.ink,"stroke-width":g.weight,
      "stroke-dasharray":g.dash?.join(" ") || "none"});
  }
  for (const t of fig.text) {
    const item = node(root,"text",{x:t.x,y:t.y,fill:t.ink,"font-size":t.size,
      "text-anchor":t.anchor,"dominant-baseline":"central","font-weight":t.bold ? 600 : 400});
    item.textContent = t.value;
  }
  const plot = node(root,"g",{"clip-path":"url(#plot)","stroke-linejoin":"round"});
  for (const line of fig.traces) {
    node(plot,"polyline",{points:line.points.join(" "),fill:"none",stroke:line.ink,
      "stroke-width":line.width,"stroke-opacity":line.alpha,"stroke-dasharray":line.dash?.join(" ") || "none"});
    if (line.dots) for (const [cx,cy] of line.points) node(plot,"circle",{cx,cy,r:3,fill:line.ink,"fill-opacity":line.alpha});
  }
  return new Blob([new XMLSerializer().serializeToString(root)],{type:"image/svg+xml;charset=utf-8"});
}

function chartCanvas(fig, includeTraces) {
  const canvas = document.createElement("canvas");
  const scale = Math.min(fig.mm ? 3 : 2, 16384/fig.height, Math.sqrt(16000000/(fig.width*fig.height)));
  canvas.width = Math.ceil(fig.width*scale);
  canvas.height = Math.ceil(fig.height*scale);
  const ctx = canvas.getContext("2d",{alpha:false});
  ctx.scale(canvas.width/fig.width,canvas.height/fig.height);
  ctx.fillStyle = fig.background;
  ctx.fillRect(0,0,fig.width,fig.height);
  for (const g of fig.guides) {
    if (g.dy || g.dash?.length) {
      ctx.strokeStyle = g.ink;
      ctx.lineWidth = g.weight;
      ctx.setLineDash(g.dash ?? []);
      ctx.beginPath();
      ctx.moveTo(g.x,g.y);
      ctx.lineTo(g.x+g.length,g.y+(g.dy ?? 0));
      ctx.stroke();
      ctx.setLineDash([]);
      continue;
    }
    ctx.fillStyle = g.ink;
    ctx.fillRect(g.x,g.y-g.weight/2,g.length,g.weight);
  }
  ctx.textBaseline = "middle";
  for (const t of fig.text) {
    ctx.font = (t.bold ? "600 " : "") + t.size + "px " + fig.font;
    ctx.textAlign = t.anchor === "middle" ? "center" : t.anchor;
    ctx.fillStyle = t.ink;
    ctx.fillText(t.value,t.x,t.y);
  }
  if (!includeTraces) return canvas;
  const a = fig.area;
  ctx.beginPath();
  ctx.rect(a.x,a.y,a.width,a.height);
  ctx.clip();
  ctx.lineJoin = "round";
  for (const line of fig.traces) {
    ctx.strokeStyle = ctx.fillStyle = line.ink;
    ctx.lineWidth = line.width;
    ctx.setLineDash(line.dash ?? []);
    ctx.globalAlpha = line.alpha;
    ctx.beginPath();
    for (const [x,y] of line.points) ctx.lineTo(x,y);
    ctx.stroke();
    if (line.dots) for (const [x,y] of line.points) {
      ctx.beginPath();
      ctx.arc(x,y,3,0,2*Math.PI);
      ctx.fill();
    }
  }
  return canvas;
}

// PDF uses the browser's fonts for the label layer (including CJK names).
// Curves remain vector paths. No remote font or conversion service is needed.
async function pdfStream(attrs, blob) {
  if (globalThis.CompressionStream) {
    blob = await new Response(blob.stream().pipeThrough(new CompressionStream("deflate"))).blob();
    attrs += " /Filter /FlateDecode";
  }
  return new Blob(["<< " + attrs + " /Length " + blob.size + " >>\nstream\n",blob,"\nendstream"]);
}

function pdfDocument(objects) {
  const parts = ["%PDF-1.4\n%âãÏÓ\n"];
  let offset = new Blob(parts).size;
  const entries = ["0000000000 65535 f \n"];
  objects.forEach((object,i) => {
    const item = new Blob([(i+1)+" 0 obj\n",object,"\nendobj\n"]);
    entries.push(String(offset).padStart(10,"0")+" 00000 n \n");
    parts.push(item);
    offset += item.size;
  });
  parts.push("xref\n0 "+entries.length+"\n",...entries,
    "trailer\n<< /Size "+entries.length+" /Root 1 0 R >>\nstartxref\n"+offset+"\n%%EOF\n");
  return new Blob(parts,{type:"application/pdf"});
}

// Standard PDF fonts cover Latin paper labels. Keep the browser-rendered
// label layer for scripts that need a local font, including CJK run names.
function paperLabels(fig) {
  const measure = document.createElement("canvas").getContext("2d");
  const commands = [];
  for (const g of fig.guides) {
    const rgb = g.ink.match(/[a-f0-9]{2}/gi).map(c=>(parseInt(c,16)/255).toFixed(5)).join(" ");
    commands.push("q "+rgb+" RG "+g.weight+" w ["+(g.dash??[]).join(" ")+"] 0 d "+
      g.x+" "+g.y+" m "+(g.x+g.length)+" "+(g.y+(g.dy ?? 0))+" l S Q");
  }
  for (const t of fig.text) {
    measure.font = t.size+"px "+fig.font;
    const x = t.x - measure.measureText(t.value).width*(t.anchor==="end" ? 1 : t.anchor==="middle" ? .5 : 0);
    const label = String(t.value).replace(/[\\()]/g,"\\$&");
    commands.push("BT /Label "+t.size+" Tf 1 0 0 -1 "+x+" "+(t.y+t.size*.32)+" Tm ("+label+") Tj ET");
  }
  return commands.join("\n");
}

async function labelImage(fig) {
  const canvas = chartCanvas(fig,false);
  const {width:w,height:h} = canvas;
  const pixels = canvas.getContext("2d").getImageData(0,0,w,h).data;
  const rgb = new Uint8Array(w*h*3);
  for (let i=0,j=0;i<pixels.length;i+=4) {
    rgb[j++] = pixels[i];
    rgb[j++] = pixels[i+1];
    rgb[j++] = pixels[i+2];
  }
  return pdfStream("/Type /XObject /Subtype /Image /ColorSpace /DeviceRGB "+
    "/BitsPerComponent 8 /Width "+w+" /Height "+h,new Blob([rgb]));
}

async function chartPDF(fig) {
  const vector = fig.mm && fig.text.every(t=>/^[ -~]*$/.test(t.value));
  const resource = vector ? "<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>" : await labelImage(fig);
  const {width,height,area} = fig;
  const scale = fig.mm ? .5 : .75;
  const alphas = new Map();
  const commands = [
    scale+" 0 0 "+scale+" 0 0 cm",
    vector ? "" : "q "+width+" 0 0 "+height+" 0 0 cm /Labels Do Q",
    "1 0 0 -1 0 "+height+" cm",
    vector ? paperLabels(fig) : "",
    [area.x,area.y,area.width,area.height,"re W n 1 j"].join(" ")
  ];
  for (const line of fig.traces) {
    const color = line.ink.match(/[a-f0-9]{2}/gi).map(c=>(parseInt(c,16)/255).toFixed(5)).join(" ");
    commands.push("q "+color+" RG "+line.width+" w");
    if (line.dash?.length) commands.push("["+line.dash.join(" ")+"] 0 d");
    if (line.alpha < 1) {
      if (!alphas.has(line.alpha)) alphas.set(line.alpha,"/A"+alphas.size);
      commands.push(alphas.get(line.alpha)+" gs");
    }
    line.points.forEach(([x,y],i)=>commands.push(x+" "+y+(i ? " l" : " m")));
    commands.push("S");
    if (line.dots) {
      commands.push("[] 0 d 6 w 1 J");
      for (const [x,y] of line.points) commands.push(x+" "+y+" m "+x+" "+y+" l S");
    }
    commands.push("Q");
  }
  const states = Array.from(alphas,([alpha,name])=>name+" << /CA "+alpha+" >>").join(" ");
  return pdfDocument([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 "+width*scale+" "+height*scale+"] "+
      "/Resources << "+(vector ? "/Font << /Label" : "/XObject << /Labels")+" 4 0 R >> /ExtGState << "+states+
      " >> >> /Contents 5 0 R >>",
    resource,
    await pdfStream("",new Blob([commands.join("\n")]))
  ]);
}

async function chartBlob(fig,format) {
  if (format === "svg") return chartSVG(fig);
  if (format === "pdf") return chartPDF(fig);
  const type = format === "png" ? "image/png" : "image/jpeg";
  return new Promise((resolve,reject) => chartCanvas(fig,true).toBlob(
    blob => blob ? resolve(blob) : reject(new Error("Canvas encoding failed")), type,.96));
}

function chartExportButton(chart, title, disabled=false, axisLabel) {
  const anchor = button(tr("exportChart"),"icon export-chart",open,"download");
  anchor.setAttribute("aria-haspopup","menu");
  anchor.setAttribute("aria-expanded","false");
  anchor.disabled = disabled;
  function open() {
    const menu = el("div","popup chart-menu");
    menu.popover = "auto";
    menu.setAttribute("role","menu");
    menu.setAttribute("aria-label",tr("exportChart"));
    const settings = el("div","paper-options");
    settings.hidden = true;
    function choice(key,choices) {
      const row = el("label","",tr(key)), select = el("select");
      for (const [value,title] of choices) select.add(new Option(title,value));
      row.append(select);
      settings.append(row);
      return select;
    }
    const size = choice("paperSize",[[85,tr("onePaper")],[180,tr("twoPaper")]]);
    const fontSize = choice("paperFont",[8,9,10,11,12].map(n=>[n,n+" pt"]));
    const weight = choice("lineWidth",[1,.5,.75,1.5,2].map(n=>[n,n+" pt"]));
    const legend = choice("paperLegend",[["top",tr("legendTop")],["bottom",tr("legendBottom")],["none",tr("legendNone")]]);
    const hint = el("div","paper-hint",tr("publicationHelp"));
    hint.popover = "manual";
    hint.setAttribute("role","tooltip");
    function hideHint() {
      if (hint.matches(":popover-open")) hint.hidePopover();
    }
    const toggle = button(tr("publication"),"paper-toggle",()=>{
      hideHint();
      settings.hidden = !settings.hidden;
      toggle.setAttribute("aria-checked",String(!settings.hidden));
      positionChartMenu(anchor,menu);
    });
    toggle.setAttribute("role","switch");
    toggle.setAttribute("aria-checked","false");
    toggle.append(el("i"));
    toggle.removeAttribute("title");
    toggle.setAttribute("aria-description",tr("publicationHelp"));
    toggle.onpointerenter = toggle.onfocus = () => {
      if (!menu.matches(":popover-open")) return;
      hint.showPopover();
      const r = toggle.getBoundingClientRect(), w = hint.offsetWidth, h = hint.offsetHeight;
      const side = r.left > w+24 || innerWidth-r.right > w+24;
      const x = r.left > w+24 ? r.left-w-16 : r.right+16;
      const y = side ? r.top : r.top>h+12 ? r.top-h-8 : r.bottom+8;
      hint.style.left = (side ? x : (innerWidth-w)/2)+"px";
      hint.style.top = Math.max(8,Math.min(y,innerHeight-h-8))+"px";
    };
    toggle.onpointerleave = toggle.onblur = hideHint;
    menu.onbeforetoggle = e=>{ if (e.newState==="closed") hideHint(); };
    const items = ["png","svg","pdf","jpg"].map(format=>{
      const item = button(format.toUpperCase(),"",async ()=>{
        menu.hidePopover();
        anchor.focus({preventScroll:true});
        anchor.disabled = true;
        try {
          const paper = settings.hidden ? null : {mm:Number(size.value),pt:Number(fontSize.value),
            weight:Number(weight.value),legend:legend.value};
          const figure = chartFigure(title,chart.snapshot(),axisLabel,paper);
          const blob = await chartBlob(figure,format);
          downloadExport(blob,chartFilename(title,format));
        } catch (error) {
          console.error(error);
          message(tr("chartExportError"));
        } finally {
          anchor.disabled = false;
        }
      },"download");
      item.setAttribute("role","menuitem");
      return item;
    });
    menu.classList.add("chart-download");
    const formats = el("div","paper-formats");
    formats.append(...items);
    menu.append(el("div","menu-heading",tr("exportChart")),toggle,hint,settings,formats);
    showChartMenu(anchor,menu,[...items,toggle]);
  }
  return anchor;
}
