import {examples} from "./datasets.js?v=498997f02ad5";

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
  const duration = last - (trial[7]?.first_step ?? 1) + 1;
  const created = updated - duration;
  const prefix = "/opt/conda/envs/" + project.id;
  const server = project.devices > 1;
  const running = live && elapsed < 1800;
  const config = {model:project.model, learning_rate:lr, batch_size:project.batch,
    seed:index + 42, synthetic:true, ...trial[7]};
  if (project.id === "llm-finetuning") {
    config.lora_rank = Number(id.split("-")[1]);
    config.context_length = config.lora_rank === 64 ? 8192 : 4096;
    config.precision = "bf16";
  }
  const interval = config.first_step ? 10 : 100;
  config.checkpoint_interval = interval;
  return {id, name, notes, status:running ? "running" : live ? "finished" : status,
    record_id:1 + Math.floor(duration/interval), created, updated, revision:last, last_step:last, config, tags:["demo",id], pinned_at:null,
    metadata:{panel_notes:panelNotes, ...trial[7], author:["Avery","Morgan","Kai"][index % 3], hostname:project.id + "-node-0" + (index + 1),
      started_at:created, ended_at:running ? null : updated,
      active_since:running ? created : null, tracked_seconds:running ? 0 : duration,
      program:project.id + "/train.py", os:"Ubuntu 24.04 LTS · x86_64", python_version:"3.12.9",
      driver_version:"570.124.06", python_executable:prefix + "/bin/python", gpu_count:project.devices,
      gpu_type:project.gpu, cpu_count:server ? 128 : 32,
      cpu_type:server ? "AMD EPYC 7763 64-Core Processor" : "AMD Ryzen 9 7950X 16-Core Processor",
      memory_bytes:(server ? 512 : 64) * 2**30}};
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

// A resumed run can start at a nonzero step. All demo clocks use one second per update.
function stepTime(run, step) {
  return run.updated - (run.last_step - step);
}

function savedAt(run, step) {
  return (step - (run.config.first_step ?? 1) + 1) % run.config.checkpoint_interval === 0;
}

export function runRecords(run) {
  const {metadata:m, config:c} = run;
  const entry = m.gpu_count > 1 ? "torchrun --nproc_per_node=" + m.gpu_count : "python";
  const records = [{kind:"launch",time:run.created,data:{
    branch:"demo/main",commit:"ad1bc3f1026d9eae3c42fd0911c8ae4708d3b67d",dirty:false,
    python:m.python_version,executable:m.python_executable,prefix:m.python_executable.slice(0,-"/bin/python".length),
    command:entry + " " + m.program + " --config configs/" + run.id + ".json --seed " + c.seed,
    python_packages:["numpy==2.2.3","runatlas==0.9.2","torch==2.6.0+cu124",
      ...(c.lora_rank ? ["peft==0.14.0","transformers==4.49.0"] :
        c.model === "ResNet-50" ? ["torchvision==0.21.0+cu124"] : []),
      "tqdm==4.67.1"],
    conda_packages:["openssl=3.4.1","pip=25.0.1","python="+m.python_version,"zlib=1.3.1"]
  }}];
  for (let step=(c.first_step ?? 1)-1+c.checkpoint_interval; step<=run.last_step; step+=c.checkpoint_interval) {
    records.push({kind:"checkpoint",time:stepTime(run,step),data:{step,
      path:"/mnt/demo/"+run.id+"/checkpoints/step-"+step+".pt"}});
  }
  return records.reverse();
}

// Illustrative device envelopes, independent of how many cards a run uses.
const cards = {
  "NVIDIA A100-SXM4-80GB": {mib:81920, watts:400, clock:1410, idle:49},
  "NVIDIA H100 80GB HBM3": {mib:81920, watts:700, clock:1980, idle:68},
  "NVIDIA GeForce RTX 4090": {mib:24576, watts:450, clock:2520, idle:24, fan:true}
};

export function deviceHistory(run, query) {
  const {started_at,gpu_count,gpu_type} = run.metadata;
  const card = cards[gpu_type], c = run.config;
  const start = Math.max(1, Math.floor(Number(query.get("after")) - started_at) + 1);
  const exclude = new Set((query.get("exclude") || "").split(","));
  const samples = [];
  const rl = c.model.startsWith("Walker");
  const [busy, allocation, bandwidth] = c.lora_rank ?
    [95, 16384 + c.context_length*3 + c.lora_rank*32, 0.68] :
    c.model === "ResNet-50" ? [86, 8448, 0.54] :
    rl ? [44, 2048, 0.38] : [59, 3584, 0.45];
  for (let i = start; i <= run.updated-started_at; i++) {
    const devices = {}, step = i + (c.first_step ?? 1) - 1;
    const warm = Math.min(1,i/7);
    const phase = savedAt(run,step) ? 0.22 : rl && i%16 < 6 ? 0.32 : step%10 === 0 ? 0.78 : 1;
    const common = busy + 3*Math.sin(i/31) + (rl ? 13 : 4)*sampleNoise(i,c.seed);
    for (let d = 0; d < gpu_count; d++) {
      const n = sampleNoise(i,c.seed+31+d);
      const load = Math.round(Math.min(100, (common + 3*n)*warm*phase));
      const used = Math.round(allocation*(.74+.26*warm)+128*Math.sin(i/41)+32*n+96*d);
      const heat = (1-Math.exp(-i/55))*busy/100;
      const fields = {utilization_pct:load,
        temperature_c:Math.round(33+36*heat+1.4*Math.sin(i/48)+d+.5*n),
        memory_used_pct:Math.round(1000*used/card.mib)/10,memory_used_mib:used,
        memory_io_pct:Math.round(load*(bandwidth+.05*n)),
        power_w:Math.round(card.idle+(card.watts-card.idle)*load/100*(.88+.05*n)),
        clock_mhz:15*Math.round(card.clock*(.58+.39*Math.min(1,load/55)+.02*n)/15)};
      // SXM modules are cooled by the host. No per-card fan reading is reported.
      if (card.fan) fields.fan_pct = Math.round(25+36*heat+2*Math.sin(i/48));
      devices[d] = Object.fromEntries(Object.entries(fields).filter(([key]) => !exclude.has(key)));
    }
    samples.push([started_at+i,devices]);
  }
  return {started_at,samples};
}

export function logRows(run) {
  const rows = [];
  function line(step,message,stream="stdout") {
    rows.push({line:rows.length+1, timestamp:step ? stepTime(run,step) : run.created, stream, message});
  }
  line(0,"[simulation] " + run.config.model + " · seed " + run.config.seed);
  for (let i = run.config.first_step ?? 1; i <= run.last_step; i++) {
    const data = Object.entries(readings(run,i)).slice(0,3)
      .map(([key,v])=>key+"="+v.toFixed(4)).join("  ");
    line(i,"Step " + i + "  " + data);
    if (savedAt(run,i)) line(i,"Saved checkpoint at step " + i);
  }
  if (run.status !== "running") line(run.last_step,"Run " + run.status,run.status==="failed"?"stderr":"stdout");
  return rows;
}
