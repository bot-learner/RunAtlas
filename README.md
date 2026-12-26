<p align="center">
  <img src="skills/runatlas/assets/runatlas.svg" width="390" alt="RunAtlas">
</p>

<p align="center">
  <strong>Track and compare ML runs locally.</strong><br>
  Log metrics, terminal output, and files in Python. Explore them on your own machine or server.
</p>

<p align="center">
  <a href="https://bot-learner.github.io/RunAtlas/?from=github" target="_blank" rel="noopener noreferrer"><img src="skills/runatlas/assets/demo-button.svg" width="320" alt="Try the interactive demo online"></a><br>
  <sub>4 projects &nbsp;·&nbsp; 18 simulated runs &nbsp;·&nbsp; <a href="demo/README.md">Run locally</a><br>Ctrl+click or ⌘+click opens a new tab directly. You can also move the demo to a new tab after it opens.</sub>
</p>

<p align="center">
  <a href="#quick-start"><strong>Quick start</strong></a> ·
  <a href="skills/runatlas/references/usage.md" title="Documentation">Docs</a> ·
  <a href="skills/runatlas/references/python-api.md" title="Python API">API</a> ·
  <a href="#install-the-ai-skill-optional">AI skill</a> ·
  <a href="README.zh-CN.md">中文</a>
</p>

[![RunAtlas workspace showing synchronized cursors, run pinning, panel resizing, box zoom, experiment comparison and dark mode](skills/runatlas/assets/vision-demo.gif)](skills/runatlas/assets/vision-demo.gif)

<p align="center">
  <em>Which learning rate schedule wins? Sync the charts, pin the baseline and compare the results.</em>
</p>

## Quick start

RunAtlas supports multi-seed statistics, interactive offline HTML reports and adaptive smoothing. Each chart has its own X axis and gap controls.

**Python 3.10+ · Zero third-party runtime dependencies · [MIT license](LICENSE)**

Both the Python SDK and the dashboard server use only the standard library. Install [RunAtlas from PyPI](https://pypi.org/project/runatlas/) without changing your training dependencies. No Docker or cloud account required.

```bash
python -m pip install --upgrade runatlas
runatlas serve --background
```

> **Try the development build** · Check out `dev` locally, run `python -m pip install -e .` from the repository root, then start the dashboard. The [development updates](#development-updates) below cover changes since v0.9.0.

Open [your dashboard](http://127.0.0.1:5093/). To see your first curves, run `runatlas demo --steps 20` or [log your own metrics](#example). Data stays in `./runatlas_data/` by default, even after you stop the server with `runatlas stop`.

> **Using Codex?** [Install the RunAtlas skill](#install-the-ai-skill-optional) and describe what you want to track. Codex can choose the API calls and edit your training loop for you.
>
> “Use `$runatlas` to log training loss every 10 steps and validation accuracy after each epoch.”

## Inside the workspace

Use [Compare](skills/runatlas/references/usage.md#对比实验) to spot differences in settings and results. Turn on **Sync** to inspect the same step across charts, customize line styles and export figures in **Publication mode**.

| Goal | What to try |
| --- | --- |
| **Compare runs** | Hover over a run to highlight its curves across panels. Drag to zoom, then double-click to reset. |
| **Investigate a loss spike** | Check the terminal output and GPU charts for the same run. Track utilization, memory, temperature, and power with `nvidia-smi`. |
| **Build a custom view** | Combine metrics with formulas. Resize or hide panels, switch themes, and set smoothing and axis bounds per chart. |
| **Keep a record** | Save hyperparameters, notes, logs, and files together. Cache updates offline and sync them when the connection returns. |
| **Share results** | Export selected runs as CSV or ZIP. Download a chart as PNG, SVG, PDF, or JPG. Check storage usage by data type. |

## Development updates

### Calculate metrics from smoothed curves

In **Add panel**, assign `val/loss` to A and `train/loss` to B. Enter `A - B` to plot the loss gap at each validation step. RunAtlas smooths each input with its own settings, then matches original steps within each run. It skips missing values and division by zero.

- In **Edit panel → Apply to**, use the color dots to pick a run or adjust the whole panel. **Auto** smoothing strength ranges from 1 to 100 and defaults to 50.
- Changing an input’s smoothing updates the preview, saved results, and downstream formulas. The result defaults to no additional smoothing. Choose **Raw** on the inputs to calculate directly from recorded values.
- **Line style → Reset all** restores the default width and both opacity settings for every curve in the panel, including individual run overrides.

### Inspect runs and export charts

| Control | What to try |
| --- | --- |
| **Open run** | Pick a run by color and name. IDs distinguish runs with identical names. Manage hidden panels in the project workspace. |
| **Logs** | Start at the last line with the latest 100 lines loaded. Scrolling up pauses live following and loads another 100 lines near the top. Choose **Latest** to resume. |
| **Storage** | View and copy the absolute server path to the project’s SQLite database. All runs in the project share this file for metrics, console logs, and GPU samples. |
| **Publication mode** | Export figures with left and bottom axes, outward ticks, and light dashed gridlines. Choose a single or double column width, font size, and legend position. |

### Loading and storage

The server queues uncached metric reads per project, reuses recent responses, and reads fresh data when a run’s revision changes. The response cache holds up to 64 MiB and supports gzip transfers. RunAtlas compresses new GPU samples when that saves space and can still read older records.

<details>
<summary>One local measurement and its scope</summary>

Six concurrent clients fetched 282,092 metric points across 13 runs on the same server. The full batch took 8.17 seconds with a cold cache before the change and 1.07 seconds afterward. The decompressed responses had identical checksums. With a warm cache the updated server took 0.027 seconds. These timings cover local HTTP requests only. Remote page loads also depend on bandwidth, latency, and browser rendering.

</details>

## Example

Save this as `example.py` and run `python example.py` to record three steps of sample training and validation loss.

The SDK records Python output and system details by default. Pass `console=False` if output may contain secrets. Use `capture_environment=False` to disable system details and automatic GPU monitoring independently.

```python
import runatlas

with runatlas.init(project="vision-demo", name="Baseline") as run:
    print(run.url)
    for step, (train, val) in enumerate([(1.2, 1.3), (0.8, 0.9), (0.5, 0.7)], start=1):
        run.log({"train/loss": train, "val/loss": val}, step=step)
        print(f"step={step} train={train} val={val}")
```

Open the printed URL. **Charts** shows both loss curves, and **Logs** shows the output from each step.

## Install the AI skill (optional)

The Python package includes the Skill instructions, reference docs and helper scripts.

```bash
# Run from the project or subfolder where you want the skill available.
runatlas skill install

# Or make the skill available in all projects for the current user.
runatlas skill install --global
```

Use `--project-dir PATH` to install into a specific existing directory. The installer prints the destination under `.agents/skills/runatlas/` and preserves an existing copy unless you pass `--force`. It works offline.

If your installed version lacks `runatlas skill`, install a newer build or copy `skills/runatlas` from the matching source or deployment ZIP into the desired `.agents/skills/` directory.

Start a new Codex session and mention `$runatlas` in your request.

## How RunAtlas relates to W&B

The [Weights & Biases workspace](https://docs.coreweave.com/products/wandb/track/workspaces) inspired the RunAtlas interface. RunAtlas is an independent project that covers the core workflow of logging, comparing, and exporting runs. Compared with hosted W&B, it gives you more control over deployment. You choose the server, the port, and a storage directory for each project.

## Acknowledgments

Thanks to [OpenAI Codex](https://openai.com/codex/) for helping develop, test, and document RunAtlas.

## License

RunAtlas is released under the [MIT License](LICENSE).
