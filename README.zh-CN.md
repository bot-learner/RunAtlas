<p align="center">
  <img src="skills/runatlas/assets/runatlas.svg" width="390" alt="RunAtlas">
</p>

<p align="center">
  <strong>在本地记录和对比机器学习实验</strong><br>
  用 Python 记录指标、终端输出和文件。数据保存在你自己的电脑或服务器上。
</p>

<p align="center">
  <a href="https://bot-learner.github.io/RunAtlas/?from=github-zh" target="_blank" rel="noopener noreferrer"><img src="skills/runatlas/assets/demo-button.zh-CN.svg" width="258" alt="在线体验 RunAtlas 交互演示"></a><br>
  <sub>4 个项目 &nbsp;·&nbsp; 18 条模拟实验 &nbsp;·&nbsp; <a href="demo/README.zh-CN.md">在本地运行</a><br>按住 Ctrl 或 ⌘ 点击可直接新开标签页。普通点击后，也可以在演示页选择移到新标签页。</sub>
</p>

<p align="center">
  <a href="#快速开始"><strong>快速开始</strong></a> ·
  <a href="skills/runatlas/references/usage.md" title="使用文档">文档</a> ·
  <a href="skills/runatlas/references/python-api.md" title="Python API">API</a> ·
  <a href="#安装-ai-技能可选">AI 技能</a> ·
  <a href="README.md">English</a>
</p>

[![RunAtlas 工作区演示十字线同步、实验置顶、面板拉伸、框选放大、实验对比和深色模式](skills/runatlas/assets/vision-demo.gif)](skills/runatlas/assets/vision-demo.gif)

<p align="center">
  <em>哪种学习率策略效果最好？开启图表联动，把基线实验置顶，再对比各组结果。</em>
</p>

## 快速开始

RunAtlas 支持多种子统计、交互式离线 HTML 报告和自适应平滑。每张图可以独立设置横轴和断轴。

**Python 3.10+ · 运行时零第三方依赖 · [MIT 许可证](LICENSE)**

Python SDK 和看板服务端都只使用标准库。从 [PyPI 安装 RunAtlas](https://pypi.org/project/runatlas/) 时，无需调整训练环境中已有的依赖，也无需安装 Docker 或注册云账号。

```bash
python -m pip install --upgrade runatlas
runatlas serve --background
```

> **试用开发版** · 本地切换到 `dev` 分支后，在仓库根目录运行 `python -m pip install -e .`，再启动看板。下文的[开发版更新](#开发版更新)基于 v0.9.0 之后的提交。

打开[本地看板](http://127.0.0.1:5093/)。运行 `runatlas demo --steps 20` 查看示例曲线，也可以[记录自己的指标](#使用示例)。数据默认保存在 `./runatlas_data/`，运行 `runatlas stop` 停止服务后仍会保留。

> **用 Codex 写代码？** [安装 RunAtlas 技能](#安装-ai-技能可选)后，直接告诉它要记录什么，它会选择合适的 API 并修改训练脚本。
>
> 「用 `$runatlas` 每 10 步记录一次训练损失，每轮训练结束后记录验证集准确率。」

## 工作区能做什么

用 [Compare](skills/runatlas/references/usage.md#对比实验) 对照实验配置和结果。开启 **Sync** 同步查看各图同一步的数值，调整线条样式后用 **Publication mode** 导出论文插图。

| 想做什么 | 可以这样试 |
| --- | --- |
| **对比实验** | 鼠标悬停在实验名称上，所有图表都会高亮该实验。拖动框选放大，双击恢复。 |
| **排查损失突增** | 打开同一条实验的终端日志和 GPU 曲线。有 `nvidia-smi` 时，可查看利用率、显存、温度和功耗。 |
| **定制工作区** | 用公式组合已有指标，拉伸或收起面板，切换明暗主题，单独设置各张图的平滑和坐标轴范围。 |
| **保存实验记录** | 把超参数、备注、日志和文件保存在同一条实验下。断网时本地缓存，恢复连接后补传。 |
| **分享结果** | 导出选中实验的 CSV 或 ZIP，单张图表可保存为 PNG、SVG、PDF 或 JPG。还能按数据类型查看空间占用。 |

## 开发版更新

### 用平滑曲线计算指标

在 **Add panel** 中，将 A 设为 `val/loss`，B 设为 `train/loss`，输入 `A - B`，就能看到同一实验在各个验证步上的损失差。公式先按各自的设置平滑两条曲线，再按原始 Step 对齐。缺值和除零点会跳过。

- 在 **Edit panel → Apply to** 中按色点选择实验，或一次调整整张图。**Auto** 平滑强度可设为 1–100，默认 50。
- 修改输入曲线的平滑设置，公式预览、已保存的结果和引用它的下游公式都会更新。结果曲线默认不再平滑。要直接用原始值计算，将输入曲线设为 **Raw**。
- **Line style → Reset all** 会恢复本图所有曲线的默认线宽和两项不透明度，包括单独为某个实验设置的样式。

### 查看实验与导出图表

| 入口 | 使用方式 |
| --- | --- |
| **Open run** | 按颜色和名称选择实验。同名实验会显示 ID。收起和恢复面板的入口集中在项目工作区。 |
| **Logs** | 打开时定位到最后一行，先加载最近 100 行。向上滚动时暂停跟随，接近顶部再加载前 100 行。点击 **Latest** 回到最新输出。 |
| **Storage** | 查看并复制当前项目的 SQLite 数据库在服务器上的绝对路径。该项目的指标、终端日志和 GPU 采样记录共用此文件。 |
| **Publication mode** | 导出图表时使用左侧和底部轴线、向外短刻度及浅色虚线网格。可选择单栏或双栏宽度、字号和图例位置。 |

### 多实验加载与存储

服务端按项目依次读取未缓存的指标，复用最近的响应，并在实验版本更新后重新读取。响应缓存上限为 64 MiB，支持 gzip 传输。新写入的 GPU 采样记录在压缩后更小时采用压缩存储，旧记录仍可读取。

<details>
<summary>一次本机测量的结果与范围</summary>

在同一台服务器上，用 6 个并发请求读取 13 个实验的 282,092 个指标点。优化前后，冷缓存整批请求分别耗时 8.17 秒和 1.07 秒，解压后的响应校验值一致。优化后，缓存命中时整批耗时 0.027 秒。计时仅覆盖本机 HTTP 请求。远程访问还受网络带宽、延迟和浏览器绘图耗时影响。

</details>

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

Python 安装包内附技能说明、参考文档和检查脚本。

```bash
# 在项目根目录或要启用技能的子目录运行
runatlas skill install

# 或安装到当前用户，供所有项目使用
runatlas skill install --global
```

也可以用 `--project-dir PATH` 指定一个已有目录。安装命令支持离线使用，会打印 `.agents/skills/runatlas/` 的实际路径。默认保留已有版本，需要替换时加 `--force`。

如果当前版本还没有 `runatlas skill`，可以安装更新的构建包，或从对应版本的源码、部署 ZIP 中把 `skills/runatlas` 复制到目标的 `.agents/skills/` 目录。

打开新的 Codex 会话，在请求中提到 `$runatlas` 即可。

## RunAtlas 与 W&B 的关系

RunAtlas 是一个独立项目，界面设计借鉴了 [Weights & Biases 的工作区](https://docs.coreweave.com/products/wandb/track/workspaces)，覆盖了记录、对比和导出实验的核心流程。与托管版 W&B 相比，RunAtlas 在本地部署上有更高的自由度。你可以自行选择服务器、指定端口，并为每个项目设置独立的数据目录。

## 致谢

感谢 [OpenAI Codex](https://openai.com/codex/) 在 RunAtlas 的开发、测试和文档编写中提供帮助。

## 许可证

RunAtlas 采用 [MIT 许可证](LICENSE)。
