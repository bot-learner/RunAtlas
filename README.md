# <img src="src/runatlas/web/mark.svg" width="36" height="36" align="absmiddle" alt=""> RunAtlas: Track and compare ML runs locally

[简体中文](README.zh-CN.md) · [Documentation](skills/runatlas/references/usage.md) · [Python API](skills/runatlas/references/python-api.md) · [AI skill](skills/runatlas/SKILL.md) · [License](LICENSE)

Log metrics, terminal output, and files from Python. Explore them in your browser while your data stays on your own machine or server.

**Built for AI coding assistants.** [Install the RunAtlas skill](#install-the-ai-skill-optional) and tell Codex what you want to track. It can choose the right API calls and edit your training script for you. No need to learn the API first. Try asking “Use `$runatlas` to log training loss every 10 steps and validation accuracy after each epoch.”

**Python 3.10+ · Zero third-party runtime dependencies.** The SDK and dashboard server use only the Python standard library. You can add RunAtlas to a training environment without changing the versions of your existing libraries.

## Workspace preview

[![RunAtlas demo showing the project overview, pinning a run, resizing a panel, box zoom, scrolling, and downloading a chart as SVG in dark mode](skills/runatlas/assets/vision-demo.gif)](skills/runatlas/assets/vision-demo.gif)

*Pin the Baseline run, drag the accuracy panel to full width, and zoom in to compare three learning rate schedules. Click the animation to view it at full size.*

## Features

- **Track experiments.** Log metrics, hyperparameters, terminal output, and files. Cache updates offline and sync them later.
- **Compare runs.** Hover over a run to highlight it across charts. Inspect individual points, zoom into a range, or set smoothing and axis limits per panel.
- **Customize the workspace.** Drag, resize, or hide panels, build new charts from formulas, and switch between light and dark themes.
- **Monitor hardware.** Track NVIDIA GPU utilization, memory, temperature, and power when `nvidia-smi` is available.
- **Manage storage and export results.** See how much space metrics, logs, and files use. Export selected runs as CSV or ZIP and save charts as PNG, SVG, PDF, or JPG.

### How RunAtlas relates to W&B

The [Weights & Biases workspace](https://docs.coreweave.com/products/wandb/track/workspaces) inspired the RunAtlas interface. RunAtlas is an independent project that covers the core workflow of logging, comparing, and exporting runs. Compared with hosted W&B, it gives you more control over deployment. You choose the server, the port, and a storage directory for each project.

## Quick start

Install [RunAtlas from PyPI](https://pypi.org/project/runatlas/) in your Python environment and start the dashboard from any directory. You can use it without Docker or a cloud account.

```bash
python -m pip install runatlas
runatlas serve --background
```

Open [the dashboard](http://127.0.0.1:5093). By default, RunAtlas saves data in `./runatlas_data/` where you started the server. Use `runatlas stop` to stop it without deleting your data.

## Install the AI skill (optional)

The skill is included in the source repository and deployment ZIP. If you installed RunAtlas with pip, get the skill files first.

```bash
git clone https://github.com/bot-learner/RunAtlas.git
cd RunAtlas
```

From the repository root or the extracted deployment folder, choose one [Codex skill location](https://developers.openai.com/codex/skills/).

### Global installation

Make the skill available in all projects for your user account.

```bash
mkdir -p "$HOME/.agents/skills"
cp -R skills/runatlas "$HOME/.agents/skills/"
```

### Folder-local installation

Set `target` to a repository or a specific subfolder. Codex can use the skill when working in that folder or its descendants.

```bash
target="$HOME/projects/my-training-project"
mkdir -p "$target/.agents/skills"
cp -R skills/runatlas "$target/.agents/skills/"
```

Start a new Codex session and mention `$runatlas` in your request.

## Example

Save this as `example.py` and run `python example.py` to record three steps of sample training and validation loss.

```python
import runatlas

with runatlas.init(project="vision-demo", name="Baseline", console=True) as run:
    print(run.url)
    for step, (train, val) in enumerate([(1.2, 1.3), (0.8, 0.9), (0.5, 0.7)], start=1):
        run.log({"train/loss": train, "val/loss": val}, step=step)
        print(f"step={step} train={train} val={val}")
```

Open the printed URL. **Charts** shows both loss curves, and **Logs** shows the output from each step.

## Acknowledgments

Thanks to [OpenAI Codex](https://openai.com/codex/) for helping develop, test, and document RunAtlas.

## License

RunAtlas is released under the [MIT License](LICENSE).
