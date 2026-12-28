<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="skills/runatlas/assets/runatlas-dark.png">
    <img src="skills/runatlas/assets/runatlas.png" width="390" alt="RunAtlas">
  </picture>
</p>

<p align="center">
  <strong>Track and compare ML runs locally.</strong><br>
  Log metrics, terminal output, and files in Python. Explore them on your own machine or server.
</p>

<p align="center">
  <a href="https://bot-learner.github.io/RunAtlas/?from=github" target="_blank" rel="noopener noreferrer"><img src="skills/runatlas/assets/demo-button.png" width="320" alt="Try the interactive demo online"></a><br>
  <sub>4 projects &nbsp;·&nbsp; 18 simulated runs &nbsp;·&nbsp; <a href="demo/README.md">Run locally</a><br>Ctrl+click or ⌘+click opens a new tab directly. You can also move the demo to a new tab after it opens.</sub>
</p>

<p align="center">
  <a href="#quick-start"><strong>Quick start</strong></a> ·
  <a href="skills/runatlas/references/usage.md" title="Documentation">Docs</a> ·
  <a href="skills/runatlas/references/python-api.md" title="Python API">API</a> ·
  <a href="#install-the-ai-skill-optional">AI skill</a> ·
  <a href="README.zh-CN.md">中文</a>
</p>

[![RunAtlas workspace showing synchronized cursors, run pinning, panel resizing, box zoom, experiment comparison and dark mode](https://github.com/bot-learner/RunAtlas/releases/download/assets/vision-demo-0.9.2.gif)](https://github.com/bot-learner/RunAtlas/releases/download/assets/vision-demo-0.9.2.gif)

<p align="center">
  <em>Expand a chart in the demo and click a legend label to focus on one run.</em><br>
  <sub><a href="https://github.com/bot-learner/RunAtlas/releases/download/assets/workspace-0.9.2.png">Workspace PNG</a> · <a href="https://github.com/bot-learner/RunAtlas/releases/download/assets/panel-editor-0.9.2.png">Panel editor PNG</a></sub>
</p>

## Quick start

RunAtlas supports multi-seed statistics, interactive offline HTML reports and adaptive smoothing. Each chart has its own X axis and gap controls.

**Python 3.10+ · Zero third-party runtime dependencies · [MIT license](LICENSE)**

Both the Python SDK and the dashboard server use only the standard library. Install [RunAtlas from PyPI](https://pypi.org/project/runatlas/) without changing your training dependencies. No Docker or cloud account required.

```bash
python -m pip install --upgrade runatlas
runatlas serve --background
```

Open [your dashboard](http://127.0.0.1:5093/). To see your first curves, run `runatlas demo --steps 20` or [log your own metrics](#example). Data stays in `./runatlas_data/` by default, even after you stop the server with `runatlas stop`.

> **Using Codex?** [Install the RunAtlas skill](#install-the-ai-skill-optional) and describe what you want to track. Codex can choose the API calls and edit your training loop for you.
>
> “Use `$runatlas` to log training loss every 10 steps and validation accuracy after each epoch.”

## Inside the workspace

Use [Compare](skills/runatlas/references/usage.md#对比实验) to spot differences in settings and results. Turn on **Sync** to inspect the same step across charts, customize line styles and export figures in **Publication mode**.

| Goal | What to try |
| --- | --- |
| **Inspect one curve** | Select a curve from the legend, adjust its smoothing and line style, and add a note below the chart. |
| **Compare runs** | Hover over a run to highlight its curves across panels. Drag to zoom, then double-click to reset. |
| **Investigate a loss spike** | Check the terminal output and GPU charts for the same run. Track utilization, memory, temperature, and power with `nvidia-smi`. |
| **Build a custom view** | Combine metrics with formulas. Resize or hide panels, switch themes, and set smoothing and axis bounds per chart. |
| **Keep a record** | Save hyperparameters, notes, logs, and files together. Cache updates offline and sync them when the connection returns. |
| **Share results** | Export selected runs as CSV or ZIP. Download a chart as PNG, SVG, PDF, or JPG. Check storage usage by data type. |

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

RunAtlas 0.9.2 includes the Codex skill. Install it offline from your project directory.

```bash
# Run from the project or subfolder where you want the skill available.
runatlas skill install

# Or make the skill available in all projects for the current user.
runatlas skill install --global
```

Use `--project-dir PATH` to install into a specific existing directory. The installer prints the destination under `.agents/skills/runatlas/` and preserves an existing copy unless you pass `--force`. It works offline.

Start a new Codex session and mention `$runatlas` in your request.

## How RunAtlas relates to W&B

The [Weights & Biases workspace](https://docs.coreweave.com/products/wandb/track/workspaces) inspired the RunAtlas interface. RunAtlas is an independent project that covers the core workflow of logging, comparing, and exporting runs. Compared with hosted W&B, it gives you more control over deployment. You choose the server, the port, and a storage directory for each project.

## Acknowledgments

Thanks to [OpenAI Codex](https://openai.com/codex/) for helping develop, test, and document RunAtlas.

## License

RunAtlas is released under the [MIT License](LICENSE).

## Upgrade to the latest stable release

For a pip installation with a background dashboard, run these commands in the same Python environment and directory you used to start RunAtlas. Check the installed version with `runatlas --version`.

```bash
runatlas stop
python -m pip install --upgrade runatlas
runatlas --version
runatlas serve --background
```

If you use a custom port, pass the same `--port` to both `stop` and `serve`. Reuse your original `--data-dir` when starting the dashboard to keep your existing projects in view.

## Latest three stable releases

| Version | Highlights |
| --- | --- |
| [0.9.2](https://pypi.org/project/runatlas/0.9.2/) | Select a curve from the legend, adjust its smoothing and line style, and add a note below the chart. |
| [0.9.1](https://pypi.org/project/runatlas/0.9.1/) | Load metrics faster, open logs at the newest lines, and recalculate formulas when input smoothing changes. Install the bundled Codex skill offline. |
| [0.9.0](https://pypi.org/project/runatlas/0.9.0/) | Compare runs, aggregate results across seeds, and export interactive offline HTML reports. Charts gain adaptive smoothing, independent X axes, and axis breaks. |

[View the full changelog →](CHANGELOG.md#english)
