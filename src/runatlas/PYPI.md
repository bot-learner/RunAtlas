# RunAtlas

[View RunAtlas on GitHub](https://github.com/bot-learner/RunAtlas)

Track machine learning experiments on your own computer or server. Compare runs
in a browser, inspect the logs behind a sudden loss spike, and export a chart
for your next report.

**Python 3.10+ · Zero third-party runtime dependencies · MIT license**

The Python SDK and dashboard server both use the standard library. You can run
them locally without Docker or a cloud account.

## Try the dashboard

```bash
python -m pip install runatlas
runatlas serve --background
runatlas demo --steps 20
```

Open [the local dashboard](http://127.0.0.1:5093) to explore the simulated run.
By default, RunAtlas stores your experiments in `./runatlas_data/` where you
started the server. Use `runatlas serve --help` to choose a port or data directory.

## Track a training run

With the dashboard running, try this example in Python. Replace the sample
values with metrics from your training loop.

The SDK records Python output and system details by default. Pass `console=False` if output may contain secrets. Use `capture_environment=False` to disable system details and automatic GPU monitoring independently.

```python
import runatlas

with runatlas.init(project="vision-demo", name="Baseline") as run:
    print(run.url)
    for step, loss in enumerate([0.82, 0.57, 0.32], start=1):
        run.log({"train/loss": loss}, step=step)
        print(f"Step {step} · loss {loss:.2f}")
```

Open the printed URL to see the loss curve in **Charts** and the printed
messages in **Logs**. The context manager finishes the run when the block exits.

## Explore your experiments

- **Compare runs.** Pin a baseline, highlight a run across charts, and drag a panel edge to make room for a closer look.
- **Overlay metrics.** Pass `panels={"Loss": ["train/loss", "val/loss"]}` to `runatlas.init()` to share a Y axis. Colors identify runs and stroke patterns distinguish metrics. [See the Python example](https://github.com/bot-learner/RunAtlas/blob/v0.8.4/examples/multi_metric.py).
- **Inspect curves.** Zoom into a range and adjust smoothing or axis limits for each panel.
- **Monitor GPUs.** Track NVIDIA utilization, memory, temperature, and power when `nvidia-smi` is available.
- **Keep results together.** Save files alongside metrics and logs. The SDK can cache updates offline and sync them when the connection returns.
- **Export results.** Download selected runs as CSV or ZIP and charts as PNG, SVG, PDF, or JPG.

Run `runatlas status` to check the local service. Use `runatlas stop` to stop
it and keep your experiment data.
