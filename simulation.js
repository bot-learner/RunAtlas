import {examples} from "./datasets.js?v=eeb902739da3";

// Derive every sample from its step so reloads, exports and log lines agree.
function sampleNoise(step, seed) {
  let x = Math.imul(step + 1, 2654435761) ^ Math.imul(seed + 1, 1597334677);
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  return ((x ^ (x >>> 16)) >>> 0) / 2147483648 - 1;
}

const panelNotes = {
  "train/loss": "Training loss measures prediction error on training batches. Lower is better.",
  "train/grad_norm": "The size of the gradient across model parameters. Sudden spikes can signal unstable updates.",
  "train/learning_rate": "The learning rate used by the optimizer at each training step.",
  "train/accuracy": "Fraction of training images classified correctly, from 0 to 1.",
  "validation/accuracy": "Fraction of held-out images classified correctly. Higher is better.",
  "validation/loss": "Prediction error on held-out images. If it rises while training loss falls, the model may be overfitting.",
  "train/tokens_per_second": "Number of training tokens processed per second. Higher means faster training.",
  "eval/loss": "Prediction error on held-out text. Lower means the model predicts unseen tokens more accurately."
};

export function simulateRun(project, trial, index, start, now) {
  const [id, name, notes, lr, status, steps] = trial;
  const live = status === "running";
  const elapsed = live ? Math.min(1800, Math.max(0, now - start)) : 0;
  const last = steps + elapsed;
  const updated = live ? start + elapsed : start - 1500 * (index + 1);
  const created = updated - last;
  const running = live && elapsed < 1800;
  const config = {model:project.model, learning_rate:lr, batch_size:project.batch,
    seed:index + 42, synthetic:true, ...trial[7]};
  if (project.id === "llm-finetuning") config.lora_rank = Number(id.split("-")[1]);
  return {id, name, notes, status:running ? "running" : live ? "finished" : status,
    created, updated, revision:last, last_step:last, config, tags:["demo",id], pinned_at:null,
    metadata:{panel_notes:panelNotes, ...trial[7], author:["Avery","Morgan","Kai"][index % 3], hostname:"demo-node-" + (index + 1),
      started_at:created, ended_at:running ? null : updated,
      active_since:running ? created : null, tracked_seconds:running ? 0 : last,
      program:"train.py", os:"Linux", python_version:"3.12", gpu_count:project.devices,
      gpu_type:project.gpu, cpu_count:32, cpu_type:"Virtual CPU", memory_bytes:128 * 2**30}};
}

function readings(run, step) {
  const {seed, learning_rate:lr, lora_rank:rank} = run.config;
  if (run.config.first_step) {
    const i = step - run.config.first_step;
    const loss = [.50,.39,.26][seed-42] * Math.exp(-i*.52) + .025 + .012*sampleNoise(i,seed);
    return {"critic/1. Full step":loss,"critic/2. Auto break":loss,"critic/3. Relative step":loss};
  }
  if (run.config.group) {
    const swap = run.config.group === "Random Feature Swapping";
    const t = step / 600, bias = seed === 7 ? -1 : seed === 42 ? 0 : 1;
    const decay = Math.exp(-t * (swap ? 5.4 : 4.2));
    const noise = .009 * sampleNoise(step,seed) + .013 * Math.sin(.084*step + seed);
    const loss = .98*decay + (swap ? .116 : .281) + bias*(.026+.02*decay) + noise;
    return {"train/loss":loss,"val/loss":loss+.044+.016*Math.cos(step/16),
      "val/finger_error_mm":3.5+loss*12,"val/penetration_mm":.45+loss*3.7,
      "val/success_pct":94-52*loss+1.2*Math.cos(step/21+seed),
      "epoch":step/30,"frames":step*run.config.batch_size};
  }
  const project = examples.find(p => p.model === run.config.model);
  const [, , , , , initialSteps, quality] = project.trials[seed - 42];
  const t = step / 600, n = sampleNoise(step,seed), v = sampleNoise(step,seed + 17);
  const decay = Math.exp(-t * 4.4 * quality), noise = (0.7 + decay) * n;
  const rate = lr * Math.min(step / 30,1) * (0.53 + 0.47 * Math.cos(Math.PI * Math.min(1,t)));
  if (rank) return {
    // Separate X ranges let short and long runs use the same panel width.
    ["density/Loss · " + initialSteps + " steps"]:1.95 - .7*quality + 2.2*decay + .09*noise,
    "train/loss":1.95 - .7*quality + 2.2*decay + .09*noise,
    "train/grad_norm":.55 + 2.8*decay + .19*v + (step % 73 ? 0 : 1.2),
    "train/learning_rate":rank === 8 ? lr * Math.max(0,1-step/4000) : rate,
    "train/tokens_per_second":11240 - 57*rank - 1500*decay + 350*n,
    "eval/loss":2.1 - .66*quality + 1.9*decay + .04*v
  };
  if (project.id === "reinforcement-learning") return {
    "episode/reward":(1 - decay) * quality * 430 + 28*noise + 11*Math.sin(step/14) - 50,
    "episode/length":105 + 270*quality*(1-decay) + 15*v,
    "loss/actor":.76*decay - .48*quality + .09*noise,
    "loss/critic":.26/quality + 1.8*decay + .17*noise,
    "policy/entropy":.8*decay + .21 + .05*v
  };
  const spike = run.status === "failed" ? Math.max(0, (step - 130) / 38) : 0;
  const accuracy = .16 + (.47 + .29*quality)*(1-decay) + .018*noise - .22*spike;
  const loss = .55 - .36*quality + 1.55*decay + .056*noise + 1.5*spike;
  let learningRate = rate;
  if (run.id === "step") learningRate = lr * (step < 180 ? 1 : step < 360 ? .3 : .1);
  if (run.id === "one-cycle") learningRate = lr * Math.max(.04,Math.min(step/150,(600-step)/450));
  if (["baseline","high-lr"].includes(run.id)) learningRate = lr;
  return {"train/accuracy":accuracy, "train/loss":loss,
    "train/grad_norm":.43 + 1.4*decay + .18*v + 4*spike, "train/learning_rate":learningRate,
    "validation/accuracy":accuracy - .053 + .015*v, "validation/loss":loss + .11 + .03*v};
}

export function metricsFor(run, exclude = []) {
  const initialSteps = examples.find(p => p.model === run.config.model)?.trials[run.config.seed - 42]?.[5];
  const series = {}, omitted = [];
  for (const key of Object.keys(readings(run,run.config.first_step ?? 1))) {
    if (exclude.includes(key)) omitted.push(key);
    else series[key] = [];
  }
  const keys = Object.keys(series);
  for (let i = run.config.first_step ?? 1; i <= run.last_step; i++) {
    const data = readings(run,i);
    for (const key of keys) {
      if (key.startsWith("density/") && i > initialSteps) continue;
      if (key === "train/tokens_per_second" && i % 4) continue;
      if (key.startsWith("val/") && i % 10) continue;
      if ((key.startsWith("validation/") || key.startsWith("eval/")) && i % 10) continue;
      series[key].push([i, Number(data[key].toPrecision(6))]);
    }
  }
  return {series, omitted};
}

export function deviceHistory(run, query) {
  const {started_at,gpu_count} = run.metadata;
  const start = Math.max(1, Math.floor(Number(query.get("after")) - started_at) + 1);
  const exclude = new Set((query.get("exclude") || "").split(","));
  const samples = [];
  for (let i = start; i <= run.last_step; i++) {
    const devices = {};
    for (let d = 0; d < gpu_count; d++) {
      const n = sampleNoise(i,run.config.seed + d), wave = Math.sin(i/24 + d);
      const load = 88 + 5*wave + 5*n - (i % 61 < 3 ? 27 : 0);
      const memory = 68 + 3*d + 4*wave + n;
      const total = ({1:24,2:80,4:80})[gpu_count] * 1024;
      const fields = {utilization_pct:load,temperature_c:58 + 3*wave + n + d,
        memory_used_pct:memory,memory_used_mib:memory * total / 100,
        memory_io_pct:load*.72 + n, power_w:100 + load*2.4,clock_mhz:1720 + 55*wave + n*26,fan_pct:46 + 5*wave};
      devices[d] = Object.fromEntries(Object.entries(fields).filter(([k]) => !exclude.has(k))
        .map(([k,v])=>[k,Math.round(v)]));
    }
    samples.push([started_at+i,devices]);
  }
  return {started_at,samples};
}

export function logRows(run) {
  const rows = [];
  function line(step,message,stream="stdout") {
    rows.push({line:rows.length+1, timestamp:run.created + step, stream, message});
  }
  line(0,"[simulation] " + run.config.model + " · seed " + run.config.seed);
  for (let i = run.config.first_step ?? 1; i <= run.last_step; i++) {
    const data = Object.entries(readings(run,i)).slice(0,3)
      .map(([key,v])=>key+"="+v.toFixed(4)).join("  ");
    line(i,"Step " + i + "  " + data);
    if (i % 100 === 0) line(i,"Saved checkpoint at step " + i);
  }
  if (run.status !== "running") line(run.last_step,"Run " + run.status,run.status==="failed"?"stderr":"stdout");
  return rows;
}
