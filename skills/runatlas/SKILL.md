---
name: runatlas
description: 将 RunAtlas 接入 Python 训练或评测脚本，记录指标、GPU、日志和文件。用于查询 RunAtlas Python API、续写实验、导入 JSONL、处理离线补传，以及排查看板连接和数据缺失。
---

# RunAtlas

先看项目已有的记录代码和配置，确认用户要新建实验、接着写同一个实验，还是只查看已有数据。保留现有的训练、验证、保存和异常处理逻辑。

## 按任务查阅

- 写 Python 代码时查 [Python API 参考](references/python-api.md)，包括 `init` 全部参数、`Run` 方法、模块快捷方式、返回值、数据限制和 `Client` 读取示例。
- 部署或连接时查 [启动看板](references/usage.md#安装-python-包后启动看板)、[多账号](references/usage.md#多账号) 和 [数据目录](references/usage.md#数据放在哪里)。
- 已有指标文件时查 [导入与跟随日志](references/usage.md#导入与跟随日志)。排查曲线缺失时查 [断网和补传](references/usage.md#断网和补传) 或 [GPU 采集](references/usage.md#查看-gpu-曲线)。
- 查询面板、导出和接口时查 [看板操作](references/usage.md#看板操作) 或 [HTTP API](references/usage.md#http-与访问控制)。

## 选择 Python 接口

新增的横坐标、分组、媒体及启动快照功能需要配套的 `dev` SDK 和看板。默认采集 Git 版本、包版本及脱敏后的启动命令。按需设置 `redact_keys=("patient_id",)`、`capture_command=False`、`capture_dependencies=False`。避免把密钥直接写入日志或媒体。

> **可读性提醒**　同一张图里的线型越多，曲线交叉时越难辨认。优先每张图只画一个指标，统一用实线，用颜色区分 Run。需要叠加指标时，首选实线和虚线两种，建议每张图最多用 3 种线型。若需要 4 种及以上，优先拆成多张图。

| 目标 | 使用的接口 |
| --- | --- |
| 创建或续写实验 | `run = runatlas.init(...)` 返回 `runatlas.Run`。用 `runatlas.current_run()` 或 `runatlas.run` 取得活动实验。 |
| 多指标共用一个 Y 轴 | 支持该参数的版本使用 `runatlas.init(panels={"Loss": ["train/loss", "val/loss"]})`。每组最多六个同量纲指标，Run 决定颜色，指标顺序决定线型。 |
| 写一行或多行指标 | `run.log({"train/loss": 0.5}, step=1)` 或 `run.log_batch([{"step": 1, "metrics": {"train/loss": 0.5}}])`。 |
| 记录横坐标 | `run.log({"loss": loss, "frames": frames}, step=step, epoch=epoch)`。在横轴菜单选择 Epoch 或 frames。 |
| 多种子统计 | 同一方法的每个实际种子用独立 Run，`init(group="Human Only", seed=7)`。项目 Statistics 支持均值、样本标准差、95% 置信区间与 LaTeX 导出。 |
| 时序媒体和检查点 | `run.log_image("reconstruction", image, step=step)`、`run.log_video("simulation", "sim.mp4", step=step)`、`run.log_checkpoint(path, step=step)`。最后一个仅记路径。 |
| 记录日志、文件和 GPU | `run.log_console("epoch 1")`、`run.save("report.json")`。GPU 默认自动采集，按需在 `init` 中配置 `gpu_interval`。 |
| 结束、补传 | 退出 `with` 或调用 `run.finish()`。用 `run.sync()` 补传当前实验，`runatlas.sync()` 会处理对应队列中的所有实验。 |
| 查询服务端 | `runatlas.Client().request("GET", "/api/projects")` 列出项目，无需创建实验。 |

## 接入训练循环

```python
import runatlas

with runatlas.init(project="vision", name="baseline", config={"lr": 1e-4}) as run:
    print(run.url)
    for step, loss in enumerate([0.82, 0.57], start=1):
        run.log({"train/loss": loss}, step=step)
    run.log({"val/accuracy": 0.91}, step=step)
```

1. 用实际项目 ID、训练配置和指标替换示例值。把 `init` 放到循环外。单实验可直接调 `runatlas.log`，多个实验交错写入时用各自的 `run.log`。
2. 分布式训练只在全局主进程创建 Run 并上报。所有进程照常训练，指标的分布式归约也要由所有相关进程参加。梯度累积时沿用优化器更新步数，区分 `train/` 和 `val/`。同一步同名指标会覆盖。
3. 写入有限的 Python 数值。单元素张量可用 `.item()`。默认采集 Python 终端输出和系统信息。输出可能含凭据时用 `console=False`，再用 `run.log_console(...)` 记录指定消息。用 `capture_environment=False` 关闭系统信息和 GPU 自动采集。用 `run.save(path)` 上传已写完的文件。
4. 续训时把 `run.id` 和项目 ID 随训练检查点保存，恢复时用原项目和 `run_id=原ID, resume=True`。模型和优化器由原训练程序恢复。优先用 `with` 处理结束状态，避免异常时仍上报 `finished`。
5. 地址和密钥沿用现有登录或 `RUNATLAS_URL`、`RUNATLAS_TOKEN`。确认安装环境可用 `python -m runatlas --version`。只读检查用 `runatlas status` 或 `Client.request("GET", ...)`。要验证写入时，使用隔离的临时实例或指定的测试项目。仅需检查序列化时用临时 `RUNATLAS_CACHE_DIR` 和 `mode="offline"`，不要对用户已有队列做全量同步。

## 排查数据缺失

先核对客户端指向的看板地址、账号、项目 ID 和实验 ID，再检查 `run.pending`。队列有待传数据时，优先用 `run.sync()` 只补传目标实验。服务端是否收到指标，可在该实验的 `series` 中核对步号和值。离线排队成功仅说明数据已写入本机。
