# RunAtlas Changelog · 更新日志

[English](#english) · [中文](#中文)

## English

[Upgrade to the latest stable release](README.md#upgrade-to-the-latest-stable-release)

### 0.9.2 · 2026-12-28

- Click a legend entry in an expanded chart to focus on that curve. Choose **All runs** to compare again.
- Tune smoothing per curve. Set width and opacity by keyboard or slider, reset each setting separately, and let Auto fade dense raw traces.
- Add metric descriptions with `panel_notes` or edit a local caption below the chart. Scroll settings independently of the plot.
- Refresh the interactive demo and keep the walkthrough GIF in Release Assets.

### 0.9.1 · 2026-12-26

- **Calculated panels now use smoothed inputs.** Changing an input’s smoothing recalculates dependent formulas at matching steps. Disable smoothing on each input to reproduce calculations on raw values. Auto smoothing strength is adjustable per panel or curve.
- Cache metric responses and queue uncached reads per project. Logs open at the latest 100 lines and load older entries as you scroll up. Storage shows the absolute database path and lets you copy it. New GPU samples are compressed when this saves space.
- Add left and bottom axes to publication charts. Choose a run by color and name in Open run and Apply to. Reset all restores line styles across all runs and scopes.
- Install the bundled Codex skill offline with `runatlas skill install`.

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

[升级到最新稳定版](README.zh-CN.md#升级到最新稳定版)

### 0.9.2 · 2026-12-28

- 在放大的图表中点击图例聚焦一条曲线，选择 **All runs** 恢复对比。
- 各条曲线独立平滑。线宽和透明度支持键盘输入、滑块调节和分项重置，原始曲线可根据密度自动淡化。
- 通过 `panel_notes` 提供指标说明，也可点击图表下方的备注在本地编辑。设置区域独立滚动。
- 更新在线演示，将演示动图迁移到 GitHub 发布附件。

### 0.9.1 · 2026-12-26

- **计算面板改用平滑后的输入值。** 调整输入曲线的平滑设置后，关联公式会按相同 Step 自动重算。若要复现旧版的原始值计算，请关闭各输入曲线的平滑。自动平滑强度可按面板或单条曲线调整。
- 新增指标缓存，同一项目的未缓存查询排队读取。日志默认显示最新 100 行，上滚加载更早记录。Storage 可查看并复制数据库绝对路径。新写入的 GPU 样本在压缩后更小时采用压缩存储。
- 出版图补齐左侧和底部轴线。Open run 和 Apply to 可按颜色和名称选择实验。Reset all 一次恢复所有实验、所有作用范围的线型设置。
- 内置 Codex 技能，可通过 `runatlas skill install` 离线安装。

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
