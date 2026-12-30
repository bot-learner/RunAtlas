import {examples as gallery, seedStudy} from "./datasets.js";
import {simulateRun, metricsFor, deviceHistory, logRows, runRecords} from "./simulation.js";
import {csv, zip} from "./downloads.js";

const json = value => new Response(JSON.stringify(value), {headers:{"Content-Type":"application/json"}});
const textSize = text => new TextEncoder().encode(text).length;
const format = obj => JSON.stringify(obj, null, 2) + "\n";

function summary(run) {
  const {series} = metricsFor(run);
  return Object.fromEntries(Object.entries(series).filter(([,s]) => s.length)
    .map(([metric,s]) => [metric, s.at(-1)[1]]));
}

function sampleFiles(run) {
  const details = ["RunAtlas · simulated training", run.name, run.config.model,
    "Seed " + run.config.seed, run.notes].join("\n");
  return [
    {id:"run", path:"run.txt", text:details + "\n"},
    {id:"schedule", path:"settings/training.json", text:format(run.config)}
  ].map(file => ({...file, size:textSize(file.text), uploaded:run.created}));
}

function runFile(run, path, query) {
  const rows = () => logRows(run);
  if (path === "files") {
    return json({lines:rows().length, max_bytes:0, files:sampleFiles(run).map(({text,...info}) => info)});
  }
  let text;
  if (path === "config.json") text = format(run.config);
  else if (path === "summary.json") text = format(summary(run));
  else if (path === "output.log") text = rows().map(r => r.message + "\n").join("");
  else text = sampleFiles(run).find(f => "files/" + f.id === path)?.text;
  if (text === undefined) throw new Error("Unknown demo file");
  if (query.has("preview")) {
    const start = Math.max(0, Number(query.get("offset")) || 0);
    const end = start + 32768;
    return json({text:text.slice(start,end), next:end < text.length ? end : null});
  }
  return new Response(text, {headers:{"Content-Type":path.endsWith(".json") ? "application/json" : "text/plain"}});
}

function storageReport(runs) {
  const sizes = runs.map(run => {
    const files = sampleFiles(run);
    return {id:run.id, name:run.name, versions:files.length,
      metrics:textSize(JSON.stringify(metricsFor(run).series)),
      logs:textSize(logRows(run).map(r => r.message + "\n").join("")),
      files:files.reduce((sum,f) => sum + f.size,0), meta:textSize(JSON.stringify(run))};
  });
  const sum = key => sizes.reduce((total,row) => total + row[key],0);
  return {runs:sizes.filter((_,i) => !runs[i].deleted_at), trash_count:runs.filter(r => r.deleted_at).length,
    files:sum("files"), versions:sum("versions"), metrics:sum("metrics"),
    logs:sum("logs"), database:sum("metrics") + sum("logs") + sum("meta")};
}

// Store only the visitor's edits. Derive metrics, logs and files from one clock
// per dashboard refresh, even if requests straddle a wall-clock second.
export function createDemoAPI(store, clock = () => Math.floor(Date.now()/1000)) {
  const examples = store.statistics ? [seedStudy] : gallery;
  let now = clock();
  const saved = JSON.parse(store.getItem("examples") || "null") || {start:now,projects:[]};
  // Existing demo tabs keep edits when a new example joins the catalog.
  for (const p of examples) {
    if (!saved.projects.some(project=>project.id===p.id)) {
      saved.projects.push({id:p.id,name:p.name,description:p.description,
        created:now-14400,starred:false,edits:{}});
    }
  }
  function persist() { store.setItem("examples", JSON.stringify(saved)); }
  persist();

  function runsOf(project) {
    const template = examples.find(p => p.id === project.id);
    if (!template) return [];
    return template.trials.map((trial,i) => {
      const edits = project.edits[trial[0]];
      const run = simulateRun(template, trial, i, saved.start, edits?.deleted_at ?? now);
      if (store.inactivity && template.id === "image-classification" && trial[4] === "running"
          && !store.getItem("resumed")) {
        const since = saved.start - (i ? 2460 : 1440);
        const frozen = simulateRun(template,trial,i,since,since);
        return {...frozen,...edits,inactivity:{since,threshold_seconds:1200,minutes:Math.floor((now-since)/60)}};
      }
      return {...run,...edits};
    }).sort((a,b) => b.updated - a.updated);
  }
  function catalog(project, recent) {
    const {edits,...details} = project;
    const all = runsOf(project);
    const runs = all.filter(r => !r.deleted_at);
    return {...details, count:runs.length, running:runs.filter(r => r.status === "running").length,
      trash_count:all.length - runs.length, updated:runs[0]?.updated ?? project.created,
      contributors:new Set(runs.map(r => r.metadata.author)).size,
      recent:recent ? runs.slice(0,5).map(r => ({id:r.id, name:r.name, status:r.status,
        author:r.metadata.author, last_step:r.last_step, updated:r.updated})) : []};
  }

  return async function request(path, body, method = "GET", signal) {
    signal?.throwIfAborted();
    const {pathname, searchParams:query} = new URL(path, "https://demo.invalid");
    const [,prefix,resource,key,action,id,...suffix] = pathname.split("/");
    if (prefix !== "api" || resource !== "projects") throw new Error("Unsupported demo request");
    if (!key) {
      now = clock();
      if (method === "POST") {
        if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/.test(body.id)) throw new Error("Invalid project ID");
        if (saved.projects.some(p => p.id === body.id)) throw new Error("Project ID already exists");
        saved.projects.push({id:body.id, name:body.name, description:body.description, created:now,
          starred:false, edits:{}});
        persist();
      }
      const projects = saved.projects.map(p => catalog(p, query.has("recent")));
      return new Response(JSON.stringify(projects), {headers:{"Content-Type":"application/json",
        "X-RunAtlas-Activity":String(now)}});
    }
    const project = saved.projects.find(p => p.id === key);
    if (!project) throw new Error("Unknown demo project");
    if (!action && method === "PATCH") {
      for (const field of ["name","description","starred"]) {
        if (Object.hasOwn(body,field)) project[field] = body[field];
      }
      persist();
      return json({ok:true});
    }
    const all = runsOf(project);
    const runs = all.filter(run => !run.deleted_at);
    if (action === "metric-keys") {
      return json(Object.fromEntries(runs.map(run=>[run.id,Object.keys(metricsFor(run).series)])));
    }
    if (action === "storage") return json({...storageReport(all),
      database_path:`/demo/runatlas_data/${key}/runatlas.sqlite3`});
    if (action === "trash" && method === "GET") return json({runs:all.filter(r => r.deleted_at)});
    if (method === "POST" && ["trash","restore"].includes(action)) {
      for (const run of all.filter(r => body.runs.includes(r.id))) {
        const edits = project.edits[run.id] ??= {};
        if (action === "trash") {
          edits.deleted_at = now;
          edits.expires_at = now + 30 * 86400;
        } else {
          delete edits.deleted_at;
          delete edits.expires_at;
        }
      }
      persist();
      return json({ok:true});
    }
    if (action === "export" && method === "POST") {
      const chosen = runs.filter(r => body.runs.includes(r.id)).map(r => ({...r,...metricsFor(r)}));
      if (!chosen.length) throw new Error("Select a run to export");
      if (body.report) {
        const template = "__OFFLINE_TEMPLATE__";
        const snapshot = JSON.stringify({project:key,language:body.language,created:now,
          runs:chosen.map(({id,name,series})=>({id,name,series}))}).replaceAll("<","\\u003c");
        return new Response(zip(chosen, template.replace("{{snapshot}}",()=>snapshot),body.format==="csv"));
      }
      return body.format === "zip" ? new Response(zip(chosen))
        : new Response(csv(chosen), {headers:{"Content-Type":"text/csv"}});
    }
    if (action !== "runs") throw new Error("Unknown demo resource");
    if (!id) return json(runs);
    const run = runs.find(r => r.id === id);
    if (!run) throw new Error("Unknown demo run");
    const tail = suffix.join("/");
    if (!tail && method === "PATCH") {
      const edits = project.edits[id] ??= {};
      if ("pinned" in body) edits.pinned_at = body.pinned ? Date.now()/1000 : null;
      if ("name" in body) edits.name = body.name;
      if ("notes" in body) edits.notes = body.notes;
      persist();
      return json({ok:true});
    }
    if (tail === "series" && method === "POST") return json({...run, ...metricsFor(run,body?.exclude)});
    if (method !== "GET") throw new Error("Unsupported demo request");
    if (!tail) return json({...run, ...metricsFor(run)});
    if (tail === "records") return json({records:runRecords(run)});
    if (tail === "gpu") return json(deviceHistory(run,query));
    if (tail === "logs") {
      const q = (query.get("q") || "").toLowerCase(), stream = query.get("stream");
      const before = Number(query.get("before")) || Infinity;
      const rows = logRows(run).filter(r => r.line < before && (!stream || r.stream === stream)
        && r.message.toLowerCase().includes(q));
      const limit = Number(query.get("limit") ?? 400);
      if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new Error("Invalid page size");
      return json({rows:rows.slice(-limit),older:rows.length > limit});
    }
    if (tail === "metrics.csv") {
      return new Response(csv([metricsFor(run)],false), {headers:{"Content-Type":"text/csv"}});
    }
    return runFile(run, tail, query);
  };
}
