---
name: runatlas
description: 使用 RunAtlas 管理机器学习训练与评测。用于规划实验归属和多 seed 分组、设计指标、接入 Python SDK、断点续训、检查训练是否正常上报、比较实验和审计项目，以及排查 GPU、日志或离线队列问题。
---

# RunAtlas 实验管理

先确认用户要查看、接入、启动还是清理实验。只读任务不要调用 `init`、启动训练或补传数据。沿用项目现有训练、验证、保存和容错流程。以下是默认管理约定，用户明确指定的实验目的和范围优先。

## 1. 创建之前先分类

在 `runatlas.init()`、日志导入或启用现有记录器之前，按研究目的选择去向。100 步也可能是正式消融。目的不明时先查启动脚本和实验计划，仍不确定时不要写入主项目。

| 目的 | 默认处理 |
| --- | --- |
| 正式训练、正式消融、正式评测 | 主项目，用标签区分阶段 |
| 同一方案的多随机种子实验 | 主项目，显式提供 Group 和真实 Seed |
| 超参搜索、小规模探索 | 分别使用独立的 `<project>-sweep`、`<project>-explore` |
| 冒烟、单元测试、调试、性能试跑 | 不创建 Run，保留本地日志。测试记录器本身时使用隔离的临时实例 |

## 2. 核对实验身份和差异

- Project 对应研究课题。Group 对应一套可比较的方案。仅随机种子变化时保持同组，架构、损失、数据版本或采样分布、关键训练条件变化时换组。每个独立试验使用新 Run ID。建议显示名 `VAE | Scheme-C | B512 | S7`。
- **重复种子风险**：Statistics 在所选实验中对同一有效 Group 和 Seed 只保留创建时间最新的 Run。启动前和汇总前核对冲突及界面分组覆盖。不同方案分组，同一 seed 重跑不能充当多个独立样本。不要虚构 seed。
- 真正续训才复用项目和 `run_id`，设置 `resume=True`。从旧权重分支实验用新 ID，记录父 Run 和 checkpoint。SDK 不负责恢复模型。
- 对照上一次可比实验，把目的、基准 ID、主要变化和不变项写入 `notes`。配置补齐数据版本、种子、全局 batch、初始权重和未提交改动摘要。凭据不进入配置或日志。详见[实验管理](references/experiment-management.md)。

## 3. 选择指标再接入

- **核心**：训练目标、优化器实际使用的 LR、验证主指标和适用的任务成功率。评测只记录适用指标。
- **诊断**：根据研究假设选分项损失、梯度范数、吞吐量等。**调试**：逐层、逐关节、中间结果默认保留在本地，显式需要时才上传。
- 优先一图一指标。叠加仅限同量纲，优先两种线型，建议不超过三种。详见[指标设计](references/metric-design.md)。
- 循环外创建 Run，用 `with` 管理结束状态。用优化器更新次数做 Step，同一步同名指标会覆盖。分布式训练只由全局主进程上报，所有相关进程都参与归约。参阅 [Python API](references/python-api.md)、[分布式训练](references/distributed-training.md)。

- 高频训练先测记录耗时。若每步写入影响吞吐，按日志周期用 `log_batch` 提交带原始 Step 的数据，退出前提交余量。未提交的内存缓冲不受离线队列保护。

## 4. 启动后只做一次简短验收

对已获授权启动并启用记录的训练，首批指标写出后，主动在训练环境执行一条命令。下文命令均以本 Skill 目录为起点，替换实际 ID。

```bash
python scripts/verify_run.py PROJECT RUN_ID
```

看三件事：Run 在运行且 Step 前进，Loss 和 LR 有有效值，预期的 GPU 和日志在上报。默认两次观察，间隔 5 秒。未观察到下一步就报告“待确认”，按实际记录间隔复查，不能直接判定卡死或宣称正常。启动时不等待首次 checkpoint。只需汇报 Run、步数变化、核心值及缺项。[检查选项和边界](references/training-verification.md)

## 5. 分析与收尾

- [Compare](references/usage.md#对比实验) 按首个勾选的 Run 对照配置。不要把不同实验各自最优的 Step 当成相同训练预算。对齐实际 Step 后再做结论。

- 比较相同预算和评测条件下的原始指标，说明改善、退化与证据不足之处。区分优化目标和最终任务效果。检查退出状态、最终产物和积压。仅报告可疑 Run，获得明确授权后才将指定项移入回收站。
- 用 `scripts/audit_project.py PROJECT` 查重复种子及异常候选，`scripts/compare_configs.py PROJECT BASE_ID NEW_ID` 查配置差异。连接问题用 `scripts/check_environment.py` 对照版本。四个脚本均为只读，使用当前 Python 的 RunAtlas SDK 和现有登录。
- [故障排查](references/troubleshooting.md) · [部署、导入、面板与 HTTP 接口](references/usage.md)
