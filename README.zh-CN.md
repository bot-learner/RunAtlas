# <img src="src/runatlas/web/mark.svg" width="36" height="36" align="absmiddle" alt=""> RunAtlas：在本地记录和对比机器学习实验

[English](README.md) · [使用文档](skills/runatlas/references/usage.md) · [Python API](skills/runatlas/references/python-api.md) · [AI 技能](skills/runatlas/SKILL.md) · [许可证](LICENSE)

用 Python 记录指标、终端输出和文件，在浏览器里查看训练进展。所有数据都保存在自己的电脑或服务器上。

**对 AI 编程助手友好。** [安装 RunAtlas 技能](#安装-ai-技能可选)后，你不用先了解 RunAtlas 提供了哪些接口。直接告诉 Codex 你想记录什么，它就能选择合适的接口，帮你改好训练脚本。比如「用 `$runatlas` 每 10 步记录一次训练损失，每轮训练结束后记录验证集准确率。」

**Python 3.10+，运行时零第三方依赖。** SDK 和看板服务端都只使用 Python 标准库，接入 RunAtlas 无需调整训练环境中已有的库版本。

## 界面预览

[![RunAtlas 演示项目概览、置顶实验、拉伸面板、框选放大、上下滚动，以及在深色模式下将图表下载为 SVG](skills/runatlas/assets/vision-demo.gif)](skills/runatlas/assets/vision-demo.gif)

*演示使用三组模拟数据。把 Baseline 实验置顶，拖动准确率面板的右侧边缘将它拉到全宽，再框选放大，对比三种学习率策略。点击动图可查看原图。*

## 主要功能

- **记录实验。** 保存指标、超参数、终端输出和文件。断网时可在本地缓存，恢复连接后补传。
- **对比曲线。** 鼠标悬停在实验名称上，所有图表都会高亮该实验。可以查看单点数值、框选放大，并单独调整各面板的平滑和坐标轴范围。
- **自定义工作区。** 拖动、调整大小或收起面板，用公式组合已有指标，切换明暗主题。
- **监控硬件。** 训练机上有可用的 `nvidia-smi` 时，自动记录 NVIDIA GPU 利用率、显存、温度和功耗。
- **查看存储与导出结果。** 用饼图查看指标、日志和文件占用的空间。选中的实验可导出为 CSV 或 ZIP，单张图表可保存为 PNG、SVG、PDF 或 JPG。

### RunAtlas 与 W&B 的关系

RunAtlas 是一个独立项目，界面设计借鉴了 [Weights & Biases 的工作区](https://docs.coreweave.com/products/wandb/track/workspaces)，覆盖了记录、对比和导出实验的核心流程。与托管版 W&B 相比，RunAtlas 在本地部署上有更高的自由度。你可以自行选择服务器、指定端口，并为每个项目设置独立的数据目录。

## 快速开始

在你的 Python 环境中从 [PyPI 安装 RunAtlas](https://pypi.org/project/runatlas/)，然后在任意目录启动看板。无需安装 Docker 或注册云账号。

```bash
python -m pip install runatlas
runatlas serve --background
```

打开[本地看板](http://127.0.0.1:5093)。默认数据目录是启动服务时所在目录下的 `runatlas_data/`。运行 `runatlas stop` 可停止服务，已记录的数据会保留。

## 安装 AI 技能（可选）

技能文件包含在源码仓库和部署 ZIP 中。如果你通过 pip 安装了 RunAtlas，可以先下载源码获取技能。

```bash
git clone https://github.com/bot-learner/RunAtlas.git
cd RunAtlas
```

在仓库根目录或解压后的部署目录中，按需选择一种 [Codex 技能安装位置](https://developers.openai.com/codex/skills/)。

### 全局安装

当前用户的所有项目都可以使用这个技能。

```bash
mkdir -p "$HOME/.agents/skills"
cp -R skills/runatlas "$HOME/.agents/skills/"
```

### 指定文件夹局部安装

把 `target` 改成你的项目根目录或某个子目录。Codex 在该目录及其下级目录中工作时可以使用这个技能。

```bash
target="$HOME/projects/my-training-project"
mkdir -p "$target/.agents/skills"
cp -R skills/runatlas "$target/.agents/skills/"
```

打开新的 Codex 会话，在请求中提到 `$runatlas` 即可。

## 使用示例

将以下代码保存为 `example.py`，运行 `python example.py`，记录三个步骤的训练损失和验证损失。

```python
import runatlas

with runatlas.init(project="vision-demo", name="Baseline", console=True) as run:
    print(run.url)
    for step, (train, val) in enumerate([(1.2, 1.3), (0.8, 0.9), (0.5, 0.7)], start=1):
        run.log({"train/loss": train, "val/loss": val}, step=step)
        print(f"step={step} train={train} val={val}")
```

打开终端打印的链接，在「图表」查看两条损失曲线，在「日志」查看每一步的输出。

## 致谢

感谢 [OpenAI Codex](https://openai.com/codex/) 在 RunAtlas 的开发、测试和文档编写中提供帮助。

## 许可证

RunAtlas 采用 [MIT 许可证](LICENSE)。
