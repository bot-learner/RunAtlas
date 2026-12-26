# RunAtlas 0.9.1

[View RunAtlas on GitHub](https://github.com/bot-learner/RunAtlas)

Track machine learning experiments on your own computer or server. Compare runs
in a browser, inspect the logs behind a sudden loss spike, and export a chart
for your next report.

**Python 3.10+ · Zero third-party runtime dependencies · MIT license**

The Python SDK and dashboard server both use the standard library. You can run
them locally without Docker or a cloud account.

Compare runs side by side, synchronize chart cursors and export publication figures or interactive offline HTML reports. In **Export data**, select **Include offline report (ZIP)**, unzip the download and open `report.html` in a browser. Each chart also supports adaptive smoothing and its own X axis with automatic breaks. Panel edits save automatically.

**New in 0.9.1** · Metrics load faster on repeat visits. Logs open at the latest 100 lines. Calculated panels now use smoothed inputs and update when you adjust smoothing. Turn off smoothing on each input to calculate from raw values.

## Try the dashboard

Install RunAtlas on the dashboard server and the training machine.

```bash
python -m pip install --upgrade runatlas
runatlas serve --background
runatlas demo --steps 20
```

Open [the local dashboard](http://127.0.0.1:5093) to explore the simulated run.
By default, RunAtlas stores your experiments in `./runatlas_data/` where you
started the server. Use `runatlas serve --help` to choose a port or data directory.

## Install the Codex skill

Run `runatlas skill install` from your project directory, or add `--global`
to install it for all your projects. Open a new Codex session and mention
`$runatlas` to use the experiment management instructions and Python API reference.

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

- **Compare seeds.** Set `group` and `seed` in `runatlas.init()`. In Statistics, compare means, standard deviations and 95% confidence intervals, then export a LaTeX table.
- **Change the X axis.** Plot by step, epoch or a logged metric such as frames processed.
- **Review media.** Use `run.log_image()` and `run.log_video()` to browse model outputs by step.
- **Inspect run history.** Review the Git revision, launch command and Python environment. Use `run.log_checkpoint()` to record a local path without uploading the weights.
- **Compare runs.** Pin a baseline, highlight a run across charts, and drag a panel edge to make room for a closer look.
- **Overlay metrics.** Pass `panels={"Loss": ["train/loss", "val/loss"]}` to `runatlas.init()` to share a Y axis. Colors identify runs and stroke patterns distinguish metrics. [See the Python example](https://github.com/bot-learner/RunAtlas/blob/v0.9.1/examples/multi_metric.py).
- **Inspect curves.** Zoom into a range and adjust smoothing or axis limits for each panel.
- **Monitor GPUs.** Track NVIDIA utilization, memory, temperature, and power when `nvidia-smi` is available.
- **Keep results together.** Save files alongside metrics and logs. The SDK can cache updates offline and sync them when the connection returns.
- **Export results.** Download selected runs as CSV or ZIP and charts as PNG, SVG, PDF, or JPG.

Run `runatlas status` to check the local service. Use `runatlas stop` to stop
it and keep your experiment data.
