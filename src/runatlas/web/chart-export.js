"use strict";

// Use the visible data and scale, independent of display DPI and the current
// hover/drag overlays. All formats share the same layout and clipped traces.
function chartFilename(title, format) {
  const safe = title.replace(/[\\/:*?"<>|\x00-\x1f]/g,"_").trim().replace(/^\.+|\.+$/g,"");
  return (Array.from(safe).slice(0,60).join("") || "chart") + "." + format;
}

function chartFigure(title, {domain,zoom,series}, axisLabel) {
  const {xMin,xMax,yMin,yMax} = domain;
  const css = getComputedStyle(document.documentElement);
  const color = key => css.getPropertyValue("--" + key).trim();
  const width = 960, margin = 32, text = [], guides = [], traces = [];
  const measure = document.createElement("canvas").getContext("2d");
  function label(value,x,y,size,ink,anchor="start",bold=false) {
    text.push({value,x,y,size,ink,anchor,bold});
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
  let y = 34;
  measure.font = "600 22px system-ui, sans-serif";
  for (const row of wrap(title,width - 2*margin)) {
    label(row,width/2,y,22,color("ink"),"middle",true);
    y += 30;
  }
  if (zoom) {
    label(rangeText(zoom),width/2,y,14,color("teal"),"middle");
    y += 24;
  }
  // Keep the full names even when the on-screen card abbreviates its legend.
  measure.font = "14px system-ui, sans-serif";
  let x = margin;
  for (const line of series) {
    const duplicate = series.some(other => other !== line && other.name === line.name);
    const name = line.name + (duplicate ? " · " + line.id : "") + " · " + line.label;
    const rows = wrap(name,width - 2*margin - 38);
    const length = Math.ceil(measure.measureText(rows[0]).width) + 38;
    if (x !== margin && x + length > width - margin) {y += 24; x = margin;}
    guides.push({x,y,length:26,ink:curveColor(line.color),weight:4});
    rows.forEach((row,i) => label(row,x + 36,y + 21*i,14,color("subtle")));
    y += 21*(rows.length - 1);
    x += length + 24;
  }

  const top = y + 34, bottom = top + 410, height = bottom + 80;
  const yticks = zoomScale(yMin,yMax,5).map(v=>[v,tickText(v,yMin,yMax)]);
  const left = margin + 14 + Math.ceil(Math.max(0,...yticks.map(([,s])=>measure.measureText(s).width)));
  const right = width - margin;
  const px = value => left + (right-left)*(value-xMin)/(xMax-xMin);
  const py = value => bottom - (bottom-top)*(value-yMin)/(yMax-yMin);
  for (const [value,s] of yticks) {
    guides.push({x:left,y:py(value),length:right-left,ink:color("grid"),weight:1});
    label(s,left-12,py(value),14,color("axis"),"end");
  }
  const spacing = Math.max(82, ...[xMin,xMax].map(n=>measure.measureText(tickText(n,xMin,xMax)).width+28));
  for (const v of zoomScale(xMin,xMax,Math.max(2,Math.floor((right-left)/spacing)),true)) {
    const s = tickText(v,xMin,xMax);
    const pad = measure.measureText(s).width/2 + 6;
    label(s,Math.min(width-pad,Math.max(pad,px(v))),bottom+22,14,color("axis"),"middle");
  }
  label(axisLabel ?? tr($("axis").value),(left+right)/2,bottom+52,15,color("subtle"),"middle");

  const layers = traceOrder(series);
  for (const raw of [true,false]) {
    for (const line of layers) {
      if (raw && !line.original) continue;
      const range = traceWindow(line.data,xMin,xMax);
      if (!range) continue;
      const points = [];
      for (let i=range.start;i<range.end;i++) {
        const p = line.data[i];
        points.push([+px(p.x).toFixed(3), +py(raw ? p.value : p.avg).toFixed(3)]);
      }
      traces.push({points, ink:curveColor(line.color), dots:!raw && points.length<40,
        ...traceStyle(line.id,"",raw)});
    }
  }
  return {width,height,background:color("surface"),text,guides,traces,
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
    "font-family":"system-ui, sans-serif"});
  node(root,"rect",{width,height,fill:fig.background});
  node(node(root,"clipPath",{id:"plot"}),"rect",fig.area);
  for (const g of fig.guides) {
    node(root,"line",{x1:g.x,x2:g.x+g.length,y1:g.y,y2:g.y,stroke:g.ink,"stroke-width":g.weight});
  }
  for (const t of fig.text) {
    const item = node(root,"text",{x:t.x,y:t.y,fill:t.ink,"font-size":t.size,
      "text-anchor":t.anchor,"dominant-baseline":"central","font-weight":t.bold ? 600 : 400});
    item.textContent = t.value;
  }
  const plot = node(root,"g",{"clip-path":"url(#plot)","stroke-linejoin":"round"});
  for (const line of fig.traces) {
    node(plot,"polyline",{points:line.points.join(" "),fill:"none",stroke:line.ink,
      "stroke-width":line.width,"stroke-opacity":line.alpha});
    if (line.dots) for (const [cx,cy] of line.points) node(plot,"circle",{cx,cy,r:3,fill:line.ink});
  }
  return new Blob([new XMLSerializer().serializeToString(root)],{type:"image/svg+xml;charset=utf-8"});
}

function chartCanvas(fig, includeTraces) {
  const canvas = document.createElement("canvas");
  const scale = Math.min(2, 16384/fig.height, Math.sqrt(16000000/(fig.width*fig.height)));
  canvas.width = Math.ceil(fig.width*scale);
  canvas.height = Math.ceil(fig.height*scale);
  const ctx = canvas.getContext("2d",{alpha:false});
  ctx.scale(canvas.width/fig.width,canvas.height/fig.height);
  ctx.fillStyle = fig.background;
  ctx.fillRect(0,0,fig.width,fig.height);
  for (const g of fig.guides) {
    ctx.fillStyle = g.ink;
    ctx.fillRect(g.x,g.y-g.weight/2,g.length,g.weight);
  }
  ctx.textBaseline = "middle";
  for (const t of fig.text) {
    ctx.font = (t.bold ? "600 " : "") + t.size + "px system-ui, sans-serif";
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

async function chartPDF(fig) {
  const canvas = chartCanvas(fig,false);
  const {width:w,height:h} = canvas;
  const pixels = canvas.getContext("2d").getImageData(0,0,w,h).data;
  const rgb = new Uint8Array(w*h*3);
  for (let i=0,j=0;i<pixels.length;i+=4) {
    rgb[j++] = pixels[i];
    rgb[j++] = pixels[i+1];
    rgb[j++] = pixels[i+2];
  }
  const image = await pdfStream("/Type /XObject /Subtype /Image /ColorSpace /DeviceRGB "+
    "/BitsPerComponent 8 /Width "+w+" /Height "+h,new Blob([rgb]));
  const {width,height,area} = fig;
  const commands = [
    "0.75 0 0 0.75 0 0 cm",
    "q "+width+" 0 0 "+height+" 0 0 cm /Labels Do Q",
    "1 0 0 -1 0 "+height+" cm",
    [area.x,area.y,area.width,area.height,"re W n 1 j"].join(" ")
  ];
  for (const line of fig.traces) {
    const color = line.ink.match(/[a-f0-9]{2}/gi).map(c=>(parseInt(c,16)/255).toFixed(5)).join(" ");
    commands.push("q "+color+" RG "+line.width+" w");
    if (line.alpha < 1) commands.push("/Raw gs");
    line.points.forEach(([x,y],i)=>commands.push(x+" "+y+(i ? " l" : " m")));
    commands.push("S");
    if (line.dots) {
      commands.push("6 w 1 J");
      for (const [x,y] of line.points) commands.push(x+" "+y+" m "+x+" "+y+" l S");
    }
    commands.push("Q");
  }
  const rawAlpha = traceStyle("run","",true).alpha;
  return pdfDocument([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 "+width*.75+" "+height*.75+"] "+
      "/Resources << /XObject << /Labels 4 0 R >> /ExtGState << /Raw << /CA "+rawAlpha+
      " >> >> >> /Contents 5 0 R >>",
    image,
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
    const items = ["png","svg","pdf","jpg"].map(format=>{
      const item = button(format.toUpperCase(),"",async ()=>{
        menu.hidePopover();
        anchor.focus({preventScroll:true});
        anchor.disabled = true;
        try {
          const figure = chartFigure(title,chart.snapshot(),axisLabel);
          const blob = await chartBlob(figure,format);
          downloadBlob(blob,chartFilename(title,format));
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
    menu.append(el("div","menu-heading",tr("exportChart")),...items);
    // Keep the popover inside its owning dialog when exporting an editor preview.
    anchor.after(menu);
    bindMenuKeys(menu,items,anchor);
    const close = () => menu.hidePopover();
    menu.ontoggle = e => {
      if (e.newState !== "closed") return;
      document.removeEventListener("scroll",close,true);
      window.removeEventListener("resize",close);
      anchor.setAttribute("aria-expanded","false");
      menu.remove();
    };
    menu.showPopover({source:anchor});
    anchor.setAttribute("aria-expanded","true");
    const rect = anchor.getBoundingClientRect();
    const left = Math.min(rect.right-menu.offsetWidth,innerWidth-menu.offsetWidth-8);
    const top = rect.bottom + menu.offsetHeight + 12 > innerHeight
      ? rect.top-menu.offsetHeight-5 : rect.bottom+5;
    menu.style.left = Math.max(8,left)+"px";
    menu.style.top = Math.max(8,top)+"px";
    items[0].focus({preventScroll:true});
    document.addEventListener("scroll",close,true);
    window.addEventListener("resize",close);
  }
  return anchor;
}
