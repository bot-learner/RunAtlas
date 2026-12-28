<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="skills/runatlas/assets/runatlas-dark.png">
    <img src="skills/runatlas/assets/runatlas.png" width="390" alt="RunAtlas">
  </picture>
</p>

<p align="center">
  <strong>在本地记录和对比机器学习实验</strong><br>
  用 Python 记录指标、终端输出和文件。数据保存在你自己的电脑或服务器上。
</p>

<p align="center">
  <a href="https://bot-learner.github.io/RunAtlas/?from=github-zh" target="_blank" rel="noopener noreferrer"><img src="skills/runatlas/assets/demo-button.zh-CN.png" width="258" alt="在线体验 RunAtlas 交互演示"></a><br>
  <sub>4 个项目 &nbsp;·&nbsp; 18 条模拟实验 &nbsp;·&nbsp; <a href="demo/README.zh-CN.md">在本地运行</a><br>按住 Ctrl 或 ⌘ 点击可直接新开标签页。普通点击后，也可以在演示页选择移到新标签页。</sub>
</p>

<p align="center">
  <a href="#快速开始"><strong>快速开始</strong></a> ·
  <a href="skills/runatlas/references/usage.md" title="使用文档">文档</a> ·
  <a href="skills/runatlas/references/python-api.md" title="Python API">API</a> ·
  <a href="#安装-ai-技能可选">AI 技能</a> ·
  <a href="README.md">English</a>
</p>

[![RunAtlas 工作区演示十字线同步、实验置顶、面板拉伸、框选放大、实验对比和深色模式](https://github.com/bot-learner/RunAtlas/releases/download/assets/vision-demo-0.9.2.gif)](https://github.com/bot-learner/RunAtlas/releases/download/assets/vision-demo-0.9.2.gif)

<p align="center">
  <em>在交互演示中放大图表，点击图例切换曲线。</em><br>
  <sub><a href="https://github.com/bot-learner/RunAtlas/releases/download/assets/workspace-0.9.2.png">工作区 PNG</a> · <a href="https://github.com/bot-learner/RunAtlas/releases/download/assets/panel-editor-0.9.2.png">曲线编辑 PNG</a></sub>
</p>

## 快速开始

RunAtlas 支持多种子统计、交互式离线 HTML 报告和自适应平滑。每张图可以独立设置横轴和断轴。

**Python 3.10+ · 运行时零第三方依赖 · [MIT 许可证](LICENSE)**

Python SDK 和看板服务端都只使用标准库。从 [PyPI 安装 RunAtlas](https://pypi.org/project/runatlas/) 时，无需调整训练环境中已有的依赖，也无需安装 Docker 或注册云账号。

```bash
python -m pip install --upgrade runatlas
runatlas serve --background
```

打开[本地看板](http://127.0.0.1:5093/)。运行 `runatlas demo --steps 20` 查看示例曲线，也可以[记录自己的指标](#使用示例)。数据默认保存在 `./runatlas_data/`，运行 `runatlas stop` 停止服务后仍会保留。

> **用 Codex 写代码？** [安装 RunAtlas 技能](#安装-ai-技能可选)后，直接告诉它要记录什么，它会选择合适的 API 并修改训练脚本。
>
> 「用 `$runatlas` 每 10 步记录一次训练损失，每轮训练结束后记录验证集准确率。」

## 工作区能做什么

用 [Compare](skills/runatlas/references/usage.md#对比实验) 对照实验配置和结果。开启 **Sync** 同步查看各图同一步的数值，调整线条样式后用 **Publication mode** 导出论文插图。

| 想做什么 | 可以这样试 |
| --- | --- |
| **查看单条曲线** | 点击图例聚焦单条曲线，逐条调整平滑、线宽和透明度，在图表下方添加指标说明。 |
| **对比实验** | 鼠标悬停在实验名称上，所有图表都会高亮该实验。拖动框选放大，双击恢复。 |
| **排查损失突增** | 打开同一条实验的终端日志和 GPU 曲线。有 `nvidia-smi` 时，可查看利用率、显存、温度和功耗。 |
| **定制工作区** | 用公式组合已有指标，拉伸或收起面板，切换明暗主题，单独设置各张图的平滑和坐标轴范围。 |
| **保存实验记录** | 把超参数、备注、日志和文件保存在同一条实验下。断网时本地缓存，恢复连接后补传。 |
| **分享结果** | 导出选中实验的 CSV 或 ZIP，单张图表可保存为 PNG、SVG、PDF 或 JPG。还能按数据类型查看空间占用。 |

## 使用示例

将以下代码保存为 `example.py`，运行 `python example.py`，记录三个步骤的训练损失和验证损失。

默认记录 Python 终端输出和系统信息。若输出含敏感内容，请传入 `console=False`。可用 `capture_environment=False` 单独关闭系统信息和 GPU 自动采集。

```python
import runatlas

with runatlas.init(project="vision-demo", name="Baseline") as run:
    print(run.url)
    for step, (train, val) in enumerate([(1.2, 1.3), (0.8, 0.9), (0.5, 0.7)], start=1):
        run.log({"train/loss": train, "val/loss": val}, step=step)
        print(f"step={step} train={train} val={val}")
```

打开终端打印的链接，在「图表」查看两条损失曲线，在「日志」查看每一步的输出。

## 安装 AI 技能（可选）

RunAtlas 0.9.2 已内置 Codex 技能，可在项目目录中离线安装。

```bash
# 在项目根目录或要启用技能的子目录运行
runatlas skill install

# 或安装到当前用户，供所有项目使用
runatlas skill install --global
```

也可以用 `--project-dir PATH` 指定一个已有目录。安装命令支持离线使用，会打印 `.agents/skills/runatlas/` 的实际路径。默认保留已有版本，需要替换时加 `--force`。

打开新的 Codex 会话，在请求中提到 `$runatlas` 即可。

## RunAtlas 与 W&B 的关系

RunAtlas 是一个独立项目，界面设计借鉴了 [Weights & Biases 的工作区](https://docs.coreweave.com/products/wandb/track/workspaces)，覆盖了记录、对比和导出实验的核心流程。与托管版 W&B 相比，RunAtlas 在本地部署上有更高的自由度。你可以自行选择服务器、指定端口，并为每个项目设置独立的数据目录。

## 致谢

感谢 [OpenAI Codex](https://openai.com/codex/) 在 RunAtlas 的开发、测试和文档编写中提供帮助。

## 许可证

RunAtlas 采用 [MIT 许可证](LICENSE)。

## 升级到最新稳定版

使用 pip 安装并在后台运行看板时，请在原来的 Python 环境和启动目录执行以下命令。可用 `runatlas --version` 核对安装结果。

```bash
runatlas stop
python -m pip install --upgrade runatlas
runatlas --version
runatlas serve --background
```

如果使用自定义端口，停止和启动时都加上原来的 `--port` 参数。启动时沿用原来的 `--data-dir`，即可继续查看已有实验。

## 最近三个正式版本

| 版本 | 主要更新 |
| --- | --- |
| [0.9.2](https://pypi.org/project/runatlas/0.9.2/) | 点击图例聚焦单条曲线，逐条调整平滑、线宽和透明度，在图表下方添加指标说明。 |
| [0.9.1](https://pypi.org/project/runatlas/0.9.1/) | 加快指标加载，日志默认定位到最新记录。计算面板随输入曲线的平滑设置自动重算。支持离线安装内置的 Codex 技能。 |
| [0.9.0](https://pypi.org/project/runatlas/0.9.0/) | 新增多种子统计、实验对比和交互式离线 HTML 报告。图表支持自适应平滑、独立横轴和断轴。 |

[查看完整版本更新日志 →](CHANGELOG.md#中文)
