<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../skills/runatlas/assets/runatlas-dark.png">
    <img src="../skills/runatlas/assets/runatlas.png" width="260" alt="RunAtlas">
  </picture><br>
  <strong><a href="https://bot-learner.github.io/RunAtlas/" target="_blank" rel="noopener noreferrer">Open the live demo ↗</a></strong> · 4 projects · 18 simulated runs · <a href="README.zh-CN.md">中文</a>
</p>

## Preview locally

From the RunAtlas repository root, run one command with Python 3.10 or later. No installation, account or GPU is required.

```bash
python demo/build.py --serve --port 5094
```

<p align="center">
  <a href="http://127.0.0.1:5094/" target="_blank" rel="noopener noreferrer"><img src="../skills/runatlas/assets/demo-button.png" width="320" alt="Open the local RunAtlas demo"></a><br>
  <sub>On a remote machine, forward port 5094 first. Press Ctrl+C in the terminal to stop the preview.</sub>
</p>

[Open the multi-seed Statistics demo](http://127.0.0.1:5094/?example=statistics) to compare two methods with seeds 7, 42 and 103. Click **Add analysis** to select runs, one metric, the X axis and shading. Create another analysis to compare settings or export a LaTeX table for each one. The curves are synthetic.

## Things to try

| Open a project | Runs | What to try |
| --- | ---: | --- |
| [Image classification ↗](http://127.0.0.1:5094/#/image-classification/workspace) | 6 | Hover over a run, drag across a chart to zoom, then double-click to reset. |
| [LLM fine-tuning ↗](http://127.0.0.1:5094/#/llm-finetuning/workspace) | 4 | Compare LoRA ranks. Open a run to inspect GPU metrics, logs and sample files. |
| [Reinforcement learning ↗](http://127.0.0.1:5094/#/reinforcement-learning/workspace) | 5 | Pin a policy, adjust smoothing and export a chart or a set of runs. |

Four runs advance by one step per second for up to 30 minutes. The dashboard refreshes every five seconds by default.

Click **Interactive demo** in the header for shortcuts. **Reset demo** restarts the simulations and clears demo edits in this tab. Edits survive reloads when session storage is available. Closing the tab ends the session. The interface starts in English and remembers your language across visits when browser storage is available. Downloads stay on your computer.

All metrics, files, logs and machine details are simulated in the browser. Sign-in, SDK ingestion and uploads are disabled. The demo never reads a RunAtlas database. For real experiments, follow the [SDK quick start](../README.md#quick-start).

## Build or host

```bash
python demo/build.py
```

Serve only the generated `dist/demo/` directory over HTTP. Its relative asset URLs and hash routes support a site root or a project subdirectory such as `/RunAtlas/`. Rebuild after changing the dashboard or demo sources.

The live demo is published from the root of the `gh-pages` branch. To update it, publish the contents of `dist/demo/` alongside `.nojekyll` on that branch. Changes to `main` alone leave the live demo unchanged.

If you choose GitHub Actions as the Pages source, the repository also includes a manual **RunAtlas interactive demo** workflow in `.github/workflows/demo.yml`. See [GitHub's custom Pages workflow guide](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages).

## Checks

Run `node --test demo/demo.test.mjs` with Node.js 20+ and Python 3 to test the simulated API and exported archives. Set `PYTHON` if your Python executable has a different name. Node.js is only used by the tests.
