# RunAtlas Changelog · 更新日志

[English](#english) · [中文](#中文)

## English

### Unreleased · dev

#### 2026-12-26 · Charts, run navigation, and loading performance

##### Calculate metrics from smoothed curves

In **Add panel**, assign `val/loss` to A and `train/loss` to B. Enter `A - B` to plot the loss gap at each validation step. RunAtlas smooths each input with its own settings, then matches original steps within each run. It skips missing values and division by zero.

- In **Edit panel → Apply to**, use the color dots to pick a run or adjust the whole panel. **Auto** smoothing strength ranges from 1 to 100 and defaults to 50.
- Changing an input’s smoothing updates the preview, saved results, and downstream formulas. The result defaults to no additional smoothing. Choose **Raw** on the inputs to calculate directly from recorded values.
- **Line style → Reset all** restores the default width and both opacity settings for every curve in the panel, including individual run overrides.

##### Inspect runs and export charts

| Control | What to try |
| --- | --- |
| **Open run** | Pick a run by color and name. IDs distinguish runs with identical names. Manage hidden panels in the project workspace. |
| **Logs** | Start at the last line with the latest 100 lines loaded. Scrolling up pauses live following and loads another 100 lines near the top. Choose **Latest** to resume. |
| **Storage** | View and copy the absolute server path to the project’s SQLite database. All runs in the project share this file for metrics, console logs, and GPU samples. |
| **Publication mode** | Export figures with left and bottom axes, outward ticks, and light dashed gridlines. Choose a single or double column width, font size, and legend position. |

##### Loading and storage

The server queues uncached metric reads per project, reuses recent responses, and reads fresh data when a run’s revision changes. The response cache holds up to 64 MiB and supports gzip transfers.

<details>
<summary>One local measurement and its scope</summary>

Six concurrent clients fetched 282,092 metric points across 13 runs on the same server. The full batch took 8.17 seconds with a cold cache before the change and 1.07 seconds afterward. The decompressed responses had identical checksums. With a warm cache the updated server took 0.027 seconds. These timings cover local HTTP requests only. Remote page loads also depend on bandwidth, latency, and browser rendering.

</details>

#### 2026-12-25 · Adaptive smoothing

- Added Auto strength controls for panels and individual curves. Older Auto settings use the default strength of 50.

#### 2026-12-24 · Storage and installation

- Added compression for GPU samples while retaining support for existing records.
- Bundled the Codex skill in the Python package. Install it offline with `runatlas skill install`, with support for `--global`, `--project-dir`, and `--force`.

### 0.9.0 · 2026-12-23

- Shipped experiment comparison, multi-seed statistics, interactive offline HTML reports, adaptive smoothing, and per-chart X axes and axis breaks.
- Included the report template and full AI skill in deployment bundles. Improved server startup and error delivery for rejected requests. Updated the bilingual walkthrough.

#### 0.9.0b2 · 2026-12-23

- Added offline report export, adaptive smoothing, and per-panel axis controls.

#### 0.9.0b1 · 2026-12-22

- Added grouped statistics, seed comparisons, LaTeX export, media timelines, and epoch or custom metric axes.
- Recorded checkpoint paths and filtered launch metadata to help trace run provenance.

### 0.8.4 · 2026-12-22

- Overlay up to six metrics with matching units from Python. Line styles distinguish metrics while preserving run colors and original step spacing.
- Adjust smoothing and visibility per curve. Restore cached workspace views before refreshing data when returning from a run.

### 0.8.3 · 2026-12-22

- Show new runs automatically, save notes immediately, update calculated panels with live data, and preserve scroll position during panel edits.
- Capture console output by default and surface NVIDIA monitoring errors.

### 0.8.2 · 2026-12-22

- Cached chart data and calculated metrics. Split expensive smoothing and long list rendering into batches.
- Added background exports, progress indicators, and completion notifications. Downloads continue after the export dialog closes.

### 0.8.1 · 2026-12-22

- Refresh charts in place and use compact legends for crowded panels.

### 0.8.0 · 2026-12-22

- Released the local dashboard, Python SDK, CLI, Docker deployment, bilingual documentation, and AI skill.
- Added an interactive browser demo with simulated runs and exports.

## 中文

### 未发布 · dev

#### 2026-12-26 · 图表、实验导航与加载性能

##### 用平滑曲线计算指标

在 **Add panel** 中，将 A 设为 `val/loss`，B 设为 `train/loss`，输入 `A - B`，就能看到同一实验在各个验证步上的损失差。公式先按各自的设置平滑两条曲线，再按原始 Step 对齐。缺值和除零点会跳过。

- 在 **Edit panel → Apply to** 中按色点选择实验，或一次调整整张图。**Auto** 平滑强度可设为 1–100，默认 50。
- 修改输入曲线的平滑设置，公式预览、已保存的结果和引用它的下游公式都会更新。结果曲线默认不再平滑。要直接用原始值计算，将输入曲线设为 **Raw**。
- **Line style → Reset all** 会恢复本图所有曲线的默认线宽和两项不透明度，包括单独为某个实验设置的样式。

##### 查看实验与导出图表

| 入口 | 使用方式 |
| --- | --- |
| **Open run** | 按颜色和名称选择实验。同名实验会显示 ID。收起和恢复面板的入口集中在项目工作区。 |
| **Logs** | 打开时定位到最后一行，先加载最近 100 行。向上滚动时暂停跟随，接近顶部再加载前 100 行。点击 **Latest** 回到最新输出。 |
| **Storage** | 查看并复制当前项目的 SQLite 数据库在服务器上的绝对路径。该项目的指标、终端日志和 GPU 采样记录共用此文件。 |
| **Publication mode** | 导出图表时使用左侧和底部轴线、向外短刻度及浅色虚线网格。可选择单栏或双栏宽度、字号和图例位置。 |

##### 多实验加载与存储

服务端按项目依次读取未缓存的指标，复用最近的响应，并在实验版本更新后重新读取。响应缓存上限为 64 MiB，支持 gzip 传输。

<details>
<summary>一次本机测量的结果与范围</summary>

在同一台服务器上，用 6 个并发请求读取 13 个实验的 282,092 个指标点。优化前后，冷缓存整批请求分别耗时 8.17 秒和 1.07 秒，解压后的响应校验值一致。优化后，缓存命中时整批耗时 0.027 秒。计时仅覆盖本机 HTTP 请求。远程访问还受网络带宽、延迟和浏览器绘图耗时影响。

</details>

#### 2026-12-25 · 自适应平滑

- 新增 Auto 强度滑块，可调整整张图或单条曲线。旧版 Auto 设置沿用默认强度 50。

#### 2026-12-24 · 存储与安装

- GPU 采样记录支持压缩存储，仍可读取已有记录。
- Python 包内附 Codex 技能。用 `runatlas skill install` 离线安装，支持 `--global`、`--project-dir` 和 `--force`。

### 0.9.0 · 2026-12-23

- 发布实验对比、多种子统计、交互式离线 HTML 报告和自适应平滑。每张图可独立配置横轴和断轴。
- 部署包补齐报告模板和 AI 技能。改进服务器启动和请求被拒绝时的错误反馈，更新中英文演示。

#### 0.9.0b2 · 2026-12-23

- 增加离线报告导出、按图表自适应平滑和坐标轴控制。

#### 0.9.0b1 · 2026-12-22

- 增加按组统计、多种子对比、LaTeX 导出、媒体时间线，以及按 Epoch 或自定义指标设置横轴的功能。
- 记录检查点路径和经过筛选的启动信息，方便追溯实验来源。

### 0.8.4 · 2026-12-22

- Python 接口支持在一张图中叠加最多六个同量纲指标，用线型区分指标，保留实验颜色和各自的步数间距。
- 支持单条曲线的平滑和显示设置。从单个实验返回时先恢复缓存的工作区，再刷新数据。

### 0.8.3 · 2026-12-22

- 自动显示新实验，即时保存备注，计算面板跟随实时数据更新。编辑面板时保留滚动位置。
- 默认采集终端输出，显示 NVIDIA 监控错误。

### 0.8.2 · 2026-12-22

- 缓存图表和计算结果，分批处理平滑运算和长列表渲染。
- 导出支持后台执行、进度显示和完成通知。关闭导出弹窗后下载继续。

### 0.8.1 · 2026-12-22

- 原地刷新图表，曲线较多时使用紧凑图例。

### 0.8.0 · 2026-12-22

- 首次发布本地实验看板、Python SDK、命令行工具、Docker 部署方式、双语文档和 AI 技能。
- 提供浏览器交互式演示，可使用模拟数据体验工作区和导出功能。
