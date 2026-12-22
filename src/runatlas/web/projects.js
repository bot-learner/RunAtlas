"use strict";

// Use the saved training-machine URL. A browser may be on a different forwarded port.
function projectSnippet(id, framework = "python") {
  const start = 'with runatlas.init(project=' + JSON.stringify(id) + ', name="baseline", console=True)';
  if (framework === "torch") return `import torch
import runatlas

model = torch.nn.Linear(1, 1)
optimizer = torch.optim.SGD(model.parameters(), lr=0.1)
x = torch.linspace(-1, 1, 32)[:, None]

${start} as run:
    for step in range(30):
        loss = (model(x) - 2 * x).square().mean()
        optimizer.zero_grad()
        loss.backward()
        optimizer.step()
        run.log({"train/loss": loss.item()}, step=step)
    print(run.url)`;
  if (framework === "keras") return `import keras
import numpy as np
import runatlas

x = np.linspace(-1, 1, 32).reshape(-1, 1)
model = keras.Sequential([keras.Input(shape=(1,)), keras.layers.Dense(1)])
model.compile(optimizer="sgd", loss="mse")

${start} as run:
    callback = keras.callbacks.LambdaCallback(
        on_epoch_end=lambda epoch, logs: run.log(
            {"train/loss": float(logs["loss"])}, step=epoch))
    model.fit(x, 2 * x, epochs=10, callbacks=[callback])
    print(run.url)`;
  if (framework === "trainer") return `from transformers import TrainerCallback
import runatlas

class TrackMetrics(TrainerCallback):
    def on_log(self, args, state, control, logs=None, **kwargs):
        if state.is_world_process_zero and logs:
            values = {k: v for k, v in logs.items() if type(v) in (float, int)}
            if values:
                runatlas.log(values, step=state.global_step)

# Use your existing Trainer. Replace its trainer.train() call with this block.
from contextlib import nullcontext
tracking = runatlas.init(project=${JSON.stringify(id)}, name="baseline", console=True) if trainer.is_world_process_zero() else nullcontext()
with tracking:
    trainer.add_callback(TrackMetrics())
    trainer.train()`;
  return `import runatlas

${start} as run:
    for step, loss in enumerate([1.2, 0.9, 0.6]):
        print(f"Step {step} · loss {loss}")
        runatlas.log({"train/loss": loss}, step=step)
    print(run.url)
    # runatlas.save("config.yaml")`;
}

function guideCopy(code) {
  const copy = button(tr("copyCode"),"icon",async () => {
    try {
      await navigator.clipboard.writeText(code.textContent);
      copy.replaceChildren(icon("check"));
      setTimeout(() => copy.replaceChildren(icon("copy")),1500);
    } catch {
      const range = document.createRange();
      range.selectNodeContents(code);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
      copy.title = tr("copyFailed");
    }
  },"copy");
  return copy;
}

function codeBlock(text) {
  const block = el("div","guide-code");
  const code = el("pre","",text);
  block.append(code,guideCopy(code));
  return block;
}

function frameworkPicker(id,code) {
  const tabs = el("div","row guide-frameworks");
  tabs.setAttribute("role","group");
  tabs.setAttribute("aria-label",tr("chooseFramework"));
  for (const [key,name] of [["python","Python"],["torch","PyTorch"],["keras","Keras"],["trainer","HF Trainer"]]) {
    const tab = button(name,"",() => {
      for (const b of tabs.children) b.setAttribute("aria-pressed",String(b === tab));
      code.textContent = projectSnippet(id,key);
    });
    tab.setAttribute("aria-pressed",String(key === "python"));
    tabs.append(tab);
  }
  return tabs;
}

function installCommand(origin) {
  const {hostname} = new URL(origin);
  const local = ["localhost","127.0.0.1","[::1]"].includes(hostname);
  const prefix = local ? "no_proxy=" + hostname.replace(/[\[\]]/g,"") + " " : "";
  return prefix + "python -m pip install --upgrade --no-index --find-links " + origin + "/sdk/ runatlas";
}

function openGuide(step = 0) {
  if (globalThis.runatlasDemo) return runatlasDemo.guide();
  const dialog = $("guide");
  dialog.dataset.project = state.project;
  const id = state.project || "my-first-project";
  const body = $("guide-body");
  const tabs = $("guide-steps");
  tabs.replaceChildren();
  const nav = $("guide-next");
  const show = n => {
    for (const [idx,tab] of [...tabs.children].entries()) {
      tab.setAttribute("aria-pressed",String(idx === n));
    }
    body.replaceChildren();
    const section = (title,hint) => body.append(el("h3","",tr(title)),el("p","caption",tr(hint)));
    if (n === 0) {
      section("installSdk","installHint");
      body.append(codeBlock(installCommand(location.origin)));
      section("loginCheck",identity ? "guideKey" : sessionStorage.getItem("token") ? "guideToken" : "guideNoAuth");
      body.append(codeBlock("runatlas login --url " + location.origin + " && runatlas status"));
      const links = el("div","guide-links");
      const download = el("a","",tr("downloadSdk"));
      download.href = "/sdk/download";
      download.target = "_blank";
      download.rel = "noopener";
      links.append(download,el("span","caption",tr("guideRemote")));
      body.append(links);
    } else if (n === 1) {
      section("sampleRun","demoHint");
      body.append(codeBlock("runatlas demo"));
      const notice = el("p","guide-result");
      notice.setAttribute("role","status");
      const open = button(tr("checkDemo"),"soft",async () => {
        open.disabled = true;
        try {
          const projects = await api("/api/projects");
          const runs = projects.some(p => p.id === "runatlas-demo") ?
            await api("/api/projects/runatlas-demo/runs") : [];
          const demo = runs.find(r => r.config?.synthetic && r.last_step > 0);
          if (!demo) return notice.textContent = tr("demoMissing");
          if (!open.isConnected || !dialog.open) return;
          dialog.close();
          const hash = "#/runatlas-demo/runs/" + demo.id + "/charts";
          if (location.hash === hash) refresh(true);
          else location.hash = hash;
        } catch (e) { notice.textContent = e.message; }
        finally { open.disabled = false; }
      },"chart");
      body.append(open,notice);
    } else {
      const code = el("pre","",projectSnippet(id)), box = el("div","guide-code");
      box.append(code,guideCopy(code));
      section("python","frameworkHint");
      body.append(frameworkPicker(id,code),box,el("p","caption",tr("distributed")));
      const more = el("details");
      more.append(el("summary","",tr("moreOptions")),el("h3","",tr("importLogs")),
        el("p","caption",tr("importHelp")),
        codeBlock("runatlas import --project " + id + " results/iql-ds-*/metrics.jsonl"),
        el("h3","",tr("viewLogs")),el("p","caption",tr("viewHelp")),
        codeBlock("runatlas run --project " + id + " --run-id trial -- python -u train.py\n" +
                  "runatlas upload --project " + id + " --run-id trial config.yaml"));
      body.append(more);
    }
    nav.textContent = tr(["tryDemo","connectTraining","close"][n]);
    nav.onclick = () => n === 2 ? dialog.close() : show(n+1);
    body.scrollTop = 0;
  };
  ["setupClient","tryDemo","connectTraining"].forEach((key,i) => {
    const item = button(tr(key),"",() => show(i));
    item.prepend(el("b","",i+1));
    tabs.append(item);
  });
  show(step);
  dialog.showModal();
}

function projectList(projects, scope, search, sort) {
  const query = search.trim().toLowerCase();
  const matches = projects.filter(p => (scope === "all" || p[scope]) &&
    [p.id, p.name, p.description].some(text => text.toLowerCase().includes(query)));
  const last = p => p.updated ?? p.created ?? 0;
  const compare = {
    active:(a,b) => last(b) - last(a), name:(a,b) => a.name.localeCompare(b.name),
    created:(a,b) => b.created - a.created, count:(a,b) => b.count - a.count
  };
  return matches.sort((a,b) => compare[sort](a,b) || a.id.localeCompare(b.id));
}

function recentProjectRuns(projects) {
  return projects.flatMap(p => p.recent.map(run => ({...run,project:p})))
    .sort((a,b) => b.updated - a.updated).slice(0,5);
}

function projectStats(runs, now) {
  const counts = {running:0,finished:0,failed:0,stopped:0};
  const authors = new Set();
  let measured = 0, seconds = 0;
  for (const run of runs) {
    counts[run.status]++;
    if (run.metadata.author) authors.add(run.metadata.author);
    const {tracked} = clockValues(run,now);
    if (tracked != null) {
      measured++;
      seconds += tracked;
    }
  }
  return {counts,authors:[...authors],measured,seconds};
}

function projectLink(p, text, target = "overview", cls = "") {
  const link = el("a",cls,text);
  link.href = "#/" + p.id + "/" + target;
  link.title = text + (p.id === text ? "" : " · " + p.id);
  return link;
}

function projectMark(p) {
  const mark = el("span","project-mark");
  const hash = [...p.id].reduce((h,ch) => (31 * h + ch.charCodeAt(0)) >>> 0, 0);
  setCurveColor(mark, palette[hash % palette.length]);
  mark.append(icon("cube"));
  return mark;
}

function projectTime(seconds) {
  const span = el("time","project-time","—");
  if (seconds == null) return span;
  span.dateTime = new Date(seconds * 1000).toISOString();
  span.title = dateLabel(seconds);
  span.textContent = relativeActivity(seconds);
  return span;
}

const activityFormats = new Map();
function relativeActivity(seconds) {
  const delta = Math.round(seconds - Date.now()/1000);
  const [unit,scale] = [["day",86400],["hour",3600],["minute",60],["second",1]]
    .find(([,scale]) => Math.abs(delta) >= scale) || ["second",1];
  if (Math.abs(delta) >= 30 * 86400) return new Date(seconds*1000).toLocaleDateString(locale);
  if (!activityFormats.has(locale)) activityFormats.set(locale,new Intl.RelativeTimeFormat(locale,{numeric:"auto"}));
  return activityFormats.get(locale).format(Math.trunc(delta/scale),unit);
}

function refreshProjectTimes() {
  for (const node of document.querySelectorAll("#project-hub:not([hidden]) time[datetime], .project-summary time[datetime]")) {
    node.textContent = relativeActivity(Date.parse(node.dateTime) / 1000);
  }
}

function projectStar(p) {
  const star = button(tr(p.starred ? "unstarProject" : "starProject"),"icon project-star",async () => {
    star.disabled = true;
    try {
      await api("/api/projects/" + p.id,{starred:!p.starred});
      await refresh(true);
    } catch (err) {
      message(err.message);
    } finally {
      star.disabled = false;
    }
  },"star");
  star.setAttribute("aria-pressed",String(p.starred));
  return star;
}

function projectTable(columns) {
  const table = el("table","project-table");
  const header = table.createTHead().insertRow();
  for (const key of columns) {
    const cell = el("th","col-" + key,key ? tr(key) : "");
    cell.scope = "col";
    header.append(cell);
  }
  table.createTBody();
  return table;
}

function projectRows(rows) {
  const table = projectTable(["project","runs","contributors","lastActive",""]);
  appendRows(table.tBodies[0],rows,p => {
    const row = el("tr");
    const name = el("div","row project-label"), labels = el("div","project-labels");
    const link = projectLink(p,p.name);
    labels.append(link);
    const subtitle = [p.name !== p.id ? p.id : "",p.description].filter(Boolean).join(" · ");
    if (subtitle) labels.append(el("div","caption",subtitle));
    name.append(projectStar(p),projectMark(p),labels);
    row.insertCell().append(name);
    const runs = row.insertCell();
    runs.append(projectLink(p,String(p.count),"table"));
    if (p.running) runs.append(el("span","status running",p.running + " " + tr("running")));
    row.insertCell().textContent = p.contributors || "—";
    row.insertCell().append(projectTime(p.updated));
    const actions = el("div","row project-actions");
    const workspace = projectLink(p,tr("workspace"),"workspace","workspace-shortcut");
    workspace.append(icon("arrow"));
    actions.append(workspace,button(tr("editProject"),"icon",() => editProject(p),"edit"));
    row.insertCell().append(actions);
    return row;
  },40);
  return table;
}

function projectActivity(rows, scoped = false) {
  const section = el("section","project-activity");
  const bar = el("div","row project-subhead");
  bar.append(el("h2","",tr("recentRuns")),el("span","spacer"));
  if (scoped) bar.append(button(tr("allRunsLink"),"link",() => navigate("table"),"arrow"));
  const table = projectTable(["name",...(scoped ? [] : ["project"]),"state","author","step","updated"]);
  table.classList.add("recent-table");
  for (const run of rows) {
    const row = table.tBodies[0].insertRow();
    const link = projectLink(run.project,run.name,"runs/" + run.id + "/charts","recent-name");
    link.onclick = openRecentRun;
    link.prepend(icon("chart"));
    row.insertCell().append(link);
    if (!scoped) row.insertCell().append(projectLink(run.project,run.project.name));
    row.insertCell().append(status(run));
    row.insertCell().textContent = run.author || "—";
    row.insertCell().textContent = run.last_step >= 0 ? run.last_step.toLocaleString(locale) : "—";
    row.insertCell().append(projectTime(run.updated));
  }
  section.append(bar,table);
  return section;
}

function renderProjectHub() {
  const projects = state.projects;
  for (const item of $("project-scopes").children) {
    const {scope} = item.dataset;
    item.setAttribute("aria-pressed",String(scope === state.scope));
    item.querySelector("b").textContent = projects.filter(p => scope === "all" || p[scope]).length;
  }
  const shortcuts = $("project-shortcuts");
  shortcuts.replaceChildren();
  if (projects.length) {
    shortcuts.append(el("h3","",tr("recentProjects")));
    for (const p of projects.filter(p => p.updated != null).slice(0,6)) {
      const link = projectLink(p,p.name);
      link.replaceChildren(projectMark(p),el("span","",p.name));
      shortcuts.append(link);
    }
    if (shortcuts.childElementCount === 1) shortcuts.replaceChildren();
  }
  const rows = projectList(projects,state.scope,$("find-project").value,$("sort-projects").value);
  $("project-count").textContent = rows.length;
  const result = $("project-results");
  result.replaceChildren();
  if (!rows.length) {
    const blank = el("div","catalog-empty");
    blank.append(icon("projects"),el("h2","",tr(projects.length ? "noProjectResults" : "noProjects")));
    if (!projects.length) blank.append(el("p","",tr("emptyProjects")),
      button(tr("guide"),"soft",() => openGuide(),"terminal"));
    result.append(blank);
    return;
  }
  result.append(projectRows(rows));
  const recent = recentProjectRuns(rows);
  if (recent.length) result.append(projectActivity(recent));
}

function projectBreakdown(stats,total) {
  const block = el("div","project-breakdown"), strip = el("div","state-strip");
  block.append(el("h3","",tr("stateSummary")),strip);
  for (const [key,n] of Object.entries(stats.counts)) {
    if (n) {
      const segment = el("span",key);
      segment.style.flex = String(n);
      segment.title = tr(key) + " · " + n;
      strip.append(segment);
    }
    const row = el("div","row");
    row.append(el("i",key),el("span","",tr(key)),el("span","spacer"),el("strong","",n),
      el("span","caption",total ? Math.round(n / total * 100) + "%" : "—"));
    block.append(row);
  }
  return block;
}

function renderProjectOverview(content) {
  const p = state.projects.find(item => item.id === state.project);
  if (!p) return;
  const page = el("div","project-summary"), head = el("div","row project-heading");
  const title = el("h1","",p.name);
  title.title = p.id;
  head.append(projectMark(p),title,projectStar(p),el("span","spacer"),
    button(tr("editProject"),"soft",() => editProject(p),"edit"),
    button(tr("openWorkspace"),"action",() => navigate("workspace"),"arrow"));
  const description = p.description ? el("p","project-description",p.description) :
    button(tr("addDescription"),"link project-description",() => editProject(p),"plus");
  const details = el("div","row project-subhead");
  details.append(el("h2","",tr("projectDetails")),el("span","spacer"),
    button(tr("storage"),"soft",() => openStorage(),"storage"),
    button(tr("trash") + (state.trashCount ? " (" + state.trashCount + ")" : ""),"soft",() => openTrash(true),"trash"));
  const stats = projectStats(state.runs);
  const fields = el("dl","project-fields");
  const hourLabel = seconds => (seconds / 3600).toLocaleString(locale,{maximumFractionDigits:2}) + " h";
  const hours = el("span","",hourLabel(stats.seconds));
  if (state.runs.some(r => r.metadata.active_since != null)) {
    const timer = setInterval(() => { hours.textContent = hourLabel(projectStats(state.runs).seconds); },15000);
    disposers.push(() => clearInterval(timer));
  }
  for (const [key,value] of [["projectId",p.id],["created",dateLabel(p.created)],["lastActive",dateLabel(p.updated)],
      ["contributors",stats.authors.join(", ")],["totalRuns",state.runs.length],
      ["tracked",stats.measured ? hours : null]]) {
    const field = el("dd");
    field.append(value == null || value === "" ? "—" : value);
    if (key === "tracked") {
      field.title = tr("trackInfo");
      if (stats.measured < state.runs.length) field.append(el("span","caption",
        tr("partialHours",{n:stats.measured,total:state.runs.length})));
    }
    fields.append(el("dt","",tr(key)),field);
  }
  const summary = el("div","project-facts");
  summary.append(fields,projectBreakdown(stats,state.runs.length));
  page.append(head,description,details,summary);
  const recent = [...state.runs].sort((a,b) => b.updated - a.updated).slice(0,5);
  if (recent.length) page.append(projectActivity(recent.map(r => ({...r,author:r.metadata.author,project:p})),true));
  const code = el("pre","",projectSnippet(p.id));
  const copy = guideCopy(code);
  const guide = el("section","project-guide"), bar = el("div","row project-subhead");
  bar.append(el("h2","",tr("logToProject")),el("span","spacer"),
    button(tr("guide"),"link",() => openGuide()),copy);
  guide.append(bar,frameworkPicker(p.id,code),code);
  page.append(guide);
  content.append(page);
}

function editProject(p = null) {
  const dialog = $("project-editor");
  $("project-editor-title").textContent = tr(p ? "editProject" : "newProject");
  $("project-save").textContent = tr(p ? "save" : "createProject");
  $("project-id").value = p?.id || "";
  $("project-id").readOnly = !!p;
  $("project-name").value = p?.name || "";
  $("project-desc").value = p?.description || "";
  $("project-error").textContent = "";
  dialog.showModal();
  $(p ? "project-name" : "project-id").focus();
}

function bindProjectControls() {
  $("new-project").onclick = () => editProject();
  $("find-project").oninput = $("sort-projects").onchange = renderProjectHub;
  for (const item of $("project-scopes").children) item.onclick = () => {
    state.scope = item.dataset.scope;
    renderProjectHub();
  };
  $("project-cancel").onclick = () => $("project-editor").close();
  $("project-form").onsubmit = async event => {
    event.preventDefault();
    const dialog = $("project-editor"), error = $("project-error"), save = $("project-save");
    const id = $("project-id").value.trim(), editing = $("project-id").readOnly;
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/.test(id)) {
      error.textContent = tr("badProjectId");
      $("project-id").focus();
      return;
    }
    const body = {name:$("project-name").value.trim() || id,description:$("project-desc").value.trim()};
    save.disabled = true;
    try {
      if (editing) await api("/api/projects/" + id,body);
      else await apiResponse("/api/projects",{id,...body},"POST");
      if (!dialog.open) return;
      dialog.close();
      if (editing) await refresh(true);
      else {
        state.scope = "all";
        $("find-project").value = "";
        location.hash = "#/" + id + "/overview";
      }
    } catch (err) {
      error.textContent = err.message === "Project ID already exists" ? tr("duplicateProject") : err.message;
    } finally {
      save.disabled = false;
    }
  };
}
