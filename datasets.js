// The sample catalog is independent of the SDK, databases and local experiments.
export const examples = [
  {
    id: "image-classification", name: "Image Classification",
    description: "Compare optimizers and learning rate schedules on a simulated image classifier.",
    model: "ResNet-50", batch: 128, gpu: "NVIDIA A100-SXM4-80GB", devices: 2,
    // Stable ID, display name, note, learning rate, status, initial steps, convergence.
    trials: [
      ["cosine", "Cosine decay", "AdamW · 5% warmup", 0.003, "running", 445, 1.07],
      ["one-cycle", "One cycle", "SGD · momentum 0.9", 0.014, "finished", 600, 0.96],
      ["baseline", "Baseline", "SGD · fixed rate", 0.01, "finished", 600, 0.67],
      ["step", "Step decay", "Adam · two reductions", 0.002, "finished", 600, 0.83],
      ["mixup", "Mixup", "AdamW · α = 0.2", 0.0025, "running", 383, 1.01],
      ["high-lr", "High learning rate", "Stopped after loss spike", 0.15, "failed", 168, 0.42]
    ]
  },
  {
    id: "llm-finetuning", name: "LLM Fine-tuning",
    description: "Compare LoRA ranks, loss, gradient norms and training throughput.",
    model: "Demo LM 7B", batch: 16, gpu: "NVIDIA H100 80GB HBM3", devices: 4,
    trials: [
      ["rank-32", "LoRA r32", "Cosine · 4K context", 0.0002, "running", 1200, 1],
      ["rank-16", "LoRA r16", "Cosine · 4K context", 0.0001, "finished", 8000, 0.81],
      ["rank-8", "LoRA r8", "Linear · 4K context", 0.0001, "finished", 4000, 0.63],
      ["rank-64", "LoRA r64", "Early stop · 8K context", 0.0003, "stopped", 300, 1.08]
    ]
  },
  {
    id: "reinforcement-learning", name: "Reinforcement Learning",
    description: "Explore simulated policy learning, episode returns and actor–critic losses.",
    model: "Walker · continuous control", batch: 256, gpu: "NVIDIA GeForce RTX 4090", devices: 1,
    trials: [
      ["sac", "SAC", "Automatic entropy tuning", 0.0003, "running", 530, 1.08],
      ["ppo", "PPO", "Clip ratio 0.2", 0.0002, "finished", 700, 0.77],
      ["td3", "TD3", "Delayed policy update", 0.0003, "finished", 700, 0.92],
      ["a2c", "A2C", "Shared encoder", 0.0007, "finished", 700, 0.62],
      ["ppo-short", "PPO · short rollout", "128 transitions", 0.0001, "stopped", 248, 0.55]
    ]
  },
  {
    id:"axis-break", name:"X-axis break · Critic loss",
    description:"Compare the same synthetic loss on a full, broken and relative step axis.",
    model:"Offline critic", batch:64, gpu:"NVIDIA GeForce RTX 4090", devices:1,
    trials:[
      ["early-a","Early A","Steps 1717–1726",0.001,"finished",1726,1,{first_step:1717}],
      ["early-b","Early B","Steps 1717–1726",0.001,"finished",1726,1,{first_step:1717}],
      ["late","Late","Steps 3665–3674",0.001,"finished",3674,1,{first_step:3665}]
    ]
  }
];

// Separate gallery entry for comparing repeated trials of the same method.
export const seedStudy = {
  id:"glove2dex", name:"Glove2Dex · Seed study",
  description:"Synthetic dexterous hand retargeting curves for the Statistics demo.",
  model:"Hand retargeting", batch:32, gpu:"NVIDIA GeForce RTX 4090", devices:1,
  trials:["Human Only","Random Feature Swapping"].flatMap((group,method) =>
    [7,42,103].map(seed => [
      (method ? "swap-" : "human-")+seed,
      (method ? "RFS" : "Human Only")+" · Seed "+seed,
      group+" · simulated data",0.0003,"finished",600,1,{group,seed}
    ]))
};
