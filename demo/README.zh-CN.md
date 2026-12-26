<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../skills/runatlas/assets/runatlas-dark.png">
    <img src="../skills/runatlas/assets/runatlas.png" width="260" alt="RunAtlas">
  </picture><br>
  <strong><a href="https://bot-learner.github.io/RunAtlas/" target="_blank" rel="noopener noreferrer">在线体验 ↗</a></strong> · 4 个项目 · 18 条模拟实验 · <a href="README.md">English</a>
</p>

## 本地体验

在 RunAtlas 仓库根目录用 Python 3.10 或以上版本运行下面这条命令。无需安装依赖、注册账号或使用 GPU。

```bash
python demo/build.py --serve --port 5094
```

<p align="center">
  <a href="http://127.0.0.1:5094/" target="_blank" rel="noopener noreferrer"><img src="../skills/runatlas/assets/demo-button.zh-CN.png" width="258" alt="进入本地交互演示"></a><br>
  <sub>在远程服务器上运行时，请先转发 5094 端口。在启动演示的终端按 Ctrl+C 即可停止。</sub>
</p>

[打开多随机种子统计示例](http://127.0.0.1:5094/?example=statistics)，对比两种方法在种子 7、42 和 103 下的模拟曲线。点击「添加分析」，选择实验、一个指标、横轴和阴影范围。可以创建多项分析并分别导出 LaTeX 表格。

## 选一个项目试试

| 进入项目 | 实验数 | 推荐操作 |
| --- | ---: | --- |
| [图像分类 ↗](http://127.0.0.1:5094/#/image-classification/workspace) | 6 | 悬停高亮某条实验，框选放大一段曲线，双击恢复。 |
| [大模型微调 ↗](http://127.0.0.1:5094/#/llm-finetuning/workspace) | 4 | 对比不同 LoRA 秩的训练表现，点进一条实验查看 GPU、日志和文件。 |
| [强化学习 ↗](http://127.0.0.1:5094/#/reinforcement-learning/workspace) | 5 | 置顶实验，调整曲线平滑度，导出图表或一组实验的数据。 |

其中 4 条实验每秒推进一步，持续 30 分钟。看板默认每 5 秒刷新一次。点击顶部的「交互演示」可以切换项目，点击「重置演示」会重新开始模拟并清除本标签页里的修改。

所有实验数据都由浏览器模拟生成。演示不读取真实数据库，账号、SDK 写入和文件上传功能均已关闭。浏览器允许使用会话存储时，刷新后会保留修改，关闭标签页后结束体验。界面默认使用英语。浏览器允许本地存储时，下次访问会沿用上次选择的语言。下载的文件仍会保留在本机。

想记录自己的实验，可以回到[快速开始](../README.zh-CN.md#快速开始)。构建与托管方法见[英文说明](README.md#build-or-host)。
