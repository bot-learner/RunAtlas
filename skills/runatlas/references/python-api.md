# RunAtlas Python API

以下接口对应 RunAtlas `0.9.1`。使用新功能前核对 SDK 和服务端版本。需要 Python 3.10+。参阅 [安装与连接](usage.md#第一次记录实验) 和 [HTTP 路径表](usage.md#http-与访问控制)。

[创建实验](#创建实验) · [记录数据](#记录数据) · [状态与续训](#状态与续训) · [离线补传](#离线补传) · [查询已有实验](#查询已有实验)

高频训练中，`log` 的在线请求会占用调用线程。可按日志周期使用 `log_batch`，每行保留实际 Step，实验结束前提交最后一个不满批次。只保存在用户代码内存中的数据尚未交给 SDK，进程崩溃时无法补传。

开发分支的手动同步遇到 HTTP 429 时，针对当前事件按 Retry-After 等待后最多再试三次。没有有效等待时间时使用 1 秒，服务器要求等待超过 10 秒时保留队列并返回错误。后台自动重试仍采用退避策略。

## 创建实验

`runatlas.init(...)` 返回一个 `runatlas.Run`。传入项目 ID 和显示名称后，其余选项都按关键字传入。完整签名如下。

```text
runatlas.init(
    project=None, name=None, *,
    config=None, tags=None, notes="", run_id=None, resume=False,
    url=None, token=None, timeout=10, console=True,
    metadata=None, capture_environment=True, imported=False,
    gpu_interval=None, mode=None, panels=None, panel_notes=None, group=None, seed=None,
    capture_dependencies=True, capture_command=True, redact_keys=(),
)
```

| 选项 | 用法 |
| --- | --- |
| `project`、`name` | 项目 ID 缺省取 `RUNATLAS_PROJECT`，再缺省用 `default`。实验显示名可用中文，最多 180 个字符，省略时使用实验 ID。 |
| `config`、`tags`、`notes` | 超参数用可序列化为 JSON 的字典，标签用字符串列表（最多 64 项，每项最多 80 个字符），备注最多 10,000 个字符。 |
| `run_id`、`resume` | 默认生成新 ID。续写需显式设定两者。项目 ID 和实验 ID 均匹配 `[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}`。 |
| `url`、`token`、`timeout` | 看板根地址、访问密钥、单次请求超时秒数。显式值优先，其次是 `RUNATLAS_URL`、`RUNATLAS_TOKEN`，再使用已保存的登录。默认地址为 `http://127.0.0.1:5093`。地址改变时不会自动带上原地址保存的密钥。 |
| `console` | 默认开启。将 Python 进程的 stdout 和 stderr 同步到最近打开的普通实验。输出可能含敏感信息时用 `console=False`。嵌套时关闭内层采集也会暂停外层采集。 |
| `capture_environment`、`metadata` | 默认采集系统信息，可用字典覆盖，关闭自动采集后仍可显式传入。字段见下文。 |
| `group`、`seed` | 实验组名和整数随机种子。只记录实际用到的种子，SDK 不修改训练框架的随机状态。 |
| `capture_dependencies`、`capture_command` | 默认记录当前解释器的已安装包名和版本、环境内的 Conda 包，以及过滤后的进程启动参数。可分别设为 `False`。关闭 `capture_environment` 时一并关闭。 |
| `redact_keys` | 额外隐藏的字段名，比如 `("dataset_password", "patient_id")`。应用于命令行、嵌套配置和常见日志键值对，按字段名后缀匹配，忽略大小写。 |
| `gpu_interval` | 采样间隔秒数，优先于 `RUNATLAS_GPU_INTERVAL`，默认 5 秒，0 关闭。关闭环境采集也会关闭自动 GPU 采样。 |
| `mode` | `auto`、`offline` 或 `online`。省略时取 `RUNATLAS_MODE`，默认 `auto`。 |
| `panel_notes` | 面板备注字典。普通面板用完整指标名，组合面板用面板标题。每条 1–240 字符，仅放大面板后显示。续训时省略会保留，传 `{}` 清除。需要 SDK 和服务端都支持这个参数。 |
| `panels` | 可选的面板标题到有序指标列表的映射。每组 1–6 个不同的同量纲指标。续写时省略会保留配置，传 `{}` 可清除。 |
| `imported` | 供历史导入器使用。设为 `True` 会强制在线，跳过环境和终端自动采集，不成为模块当前实验。导入已有日志优先用 [CLI](usage.md#导入与跟随日志)。 |

`metadata` 支持的文本字段为 `author`、`hostname`、`os`、`python_version`、`gpu_type`、`cpu_type`、`python_executable`、`program`、`driver_version`、`memory_label`、`source_note`。非负整数字段为 `cpu_count`、`gpu_count`、`memory_bytes`。仅历史导入时可传 `started_at`、`ended_at`（Unix 秒）和 `tracked_seconds`。自定义超参数放在 `config` 中。

### 同一张图显示多个指标

> **可读性提醒**　优先用单一实线展示一个指标，用颜色区分 Run。需要对比训练和验证指标时，建议训练用实线、验证用虚线。每张图建议不超过 3 种线型，更多指标请优先分图。面板支持的 6 条曲线是功能上限。

客户端和服务端均需使用支持 `panels` 的版本。用 Python 声明面板，按原来的指标名记录数据。

```python
import runatlas

with runatlas.init(project="demo", name="Baseline",
                   panels={"Total Loss": ["train/loss", "val/loss"]},
                   panel_notes={"Total Loss": "比较训练集和验证集的平均损失，留意两者差距是否扩大。"}) as run:
    run.log({"train/loss": 0.82}, step=1)
    run.log({"train/loss": 0.65, "val/loss": 0.73}, step=2)
```

相同标题和指标顺序的 Run 共用面板。颜色来自 Run，线型按列表顺序分配。每个面板最多显示六条曲线，超过时按 Run 分图。只有一个 Y 轴，请自行确认单位一致。每条曲线使用实际采样的 step。点击图例可临时隐藏或恢复曲线，展开面板可以分别调整平滑。源数据保留，可用于公式和导出。未分组的指标仍各自显示。

## 记录数据

以下操作也可直接用同名的模块快捷方式，例如 `runatlas.log_image(...)`。快捷方式指向当前进程最近一次创建且未关闭的普通实验。未初始化时写入会报错，`runatlas.finish()` 在没有活动实验时可安全调用。

| 实例方法 | 返回值与行为 |
| --- | --- |
| `run.log(metrics, step=None, *, epoch=None)` | 写入一行指标。指定 `epoch` 时一并写入同名标量，可以是小数。返回实验当前最大步号。 |
| `run.log_batch(rows)` | 一次写入 1–1,000 行，返回当前最大步号。每行必须有 `metrics`，可带 `step`。 |
| `run.log_console(message, stream="stdout")` | 写入文本，`stream` 可取 `stdout` 或 `stderr`，返回 `None`。无需开启 `console`。 |
| `run.log_image(key, image, step=None)` | 接受 PNG、JPEG、WebP、GIF 文件路径或编码字节，也可传支持 `save(buffer, format="PNG")` 的图像对象。 |
| `run.log_video(key, video, step=None)` | 接受 MP4 或 WebM 文件路径或编码字节。请提前编码成浏览器可播放的格式。 |
| `run.log_checkpoint(path, step=None)` | 记录训练机上的绝对路径和步号。文件内容留在训练机，可用 `run.save` 另行上传。 |
| `run.save(path, name=None)` | 上传已有的普通文件，默认用文件名，可指定相对路径如 `reports/val.json`。在线返回服务端文件信息，排队时返回含 `queued=True`、`path` 和 `size` 的字典。 |
| `run.finish(status="finished")` | 关闭采集并上报 `finished`、`failed` 或 `stopped`，返回 `None`。对同一对象重复调用不会重复结束。 |

```python
import runatlas

with runatlas.init(project="vision", name="batch-demo", config={"lr": 0.001}) as run:
    run.log_batch([
        {"step": 1, "metrics": {"train/loss": 0.72}},
        {"step": 2, "metrics": {"train/loss": 0.51}},
    ])
    runatlas.log({"val/loss": 0.59}, step=2)
    run.log_console("validation complete")
    print(run.id, run.url)
```

- 每行 `metrics` 为非空字典，最多 512 项。键为不超过 180 个字符的非空字符串。值必须为有限的 Python `int` 或 `float`。布尔值、张量、NaN 和无穷大会被拒绝。单次 JSON 请求最多 4 MiB。
- `step` 是满足 `0 <= step < 2**53` 的整数。省略时从 0 开始，每次用当前最大步号加 1。重复写入同一步同一指标会覆盖原值，不同指标可分开提交。
- `run.monitor_gpu(interval=None)` 可手动尝试启动采样，已启动时不会重复创建采集器。默认只在 `RANK` 缺省或为 `0` 且有可用采集器时运行，采样不改变 `step`。详见 [平台支持](usage.md#采集端的系统适配)。

## 多种子实验、横坐标和媒体

下面的示例假定训练已经生成对应的图片和视频。每个种子各初始化一条 Run，并传入真实使用的种子。不同方法用不同组名。

```python
import runatlas

with runatlas.init(project="glove2dex", name="human-7", group="Human Only",
                   seed=7, redact_keys=("participant_id",)) as run:
    for step, epoch, frames, loss in [(0, 0, 0, 1.2), (1000, 0.5, 32000, 0.32)]:
        run.log({"train/loss": loss, "frames": frames}, step=step, epoch=epoch)
        run.log_image("reconstruction", f"renders/{step}.png", step=step)
        run.log_video("simulation", f"videos/{step}.mp4", step=step)
    run.log_checkpoint("checkpoints/best.pt", step=1000)
```

- 横轴可选 Epoch 或任意原始数值指标，如 `frames`。批量写入时将 `epoch` 放入每行的 `metrics` 字典。原始 Step 保持不变。
- 媒体和检查点默认使用当前最大指标步号，无指标时取 0，均不推进下一次标量步号。媒体的 `key` 支持 `hand/front` 这样的相对路径。媒体文件按 `media/{image|video}/{key}/{step}.{ext}` 保存，上传结果与 `save` 一致，支持离线快照。
- 在项目的 Statistics 比较不同组，在单个实验的 Media 拖动步号，在 Overview 查看启动记录。详见[分组和统计方法](usage.md#多随机种子统计)。
- SDK 会在写入离线队列或发送前尽力隐藏密码、令牌、API 密钥和带认证信息的 URL。无法识别任意位置的私密文本。不要把秘密作为位置参数、媒体文件名或内容传入。对敏感任务建议同时关闭 `capture_command` 和 `console`。需要隐藏机器路径时关闭 `capture_environment` 并跳过 `log_checkpoint`。

## 状态与续训

| 对象或属性 | 含义 |
| --- | --- |
| `runatlas.current_run()`、`runatlas.run` | 当前实验或 `None`。要获取最新对象请在使用时读取。嵌套实验结束后恢复到上一个仍开启的实验。 |
| `run.project`、`run.id`、`run.name` | 项目 ID、实验 ID、初始化时的显示名称。 |
| `run.url`、`run.path` | 浏览器图表链接和 HTTP API 相对路径。 |
| `run.last_step`、`run.closed` | 本地已知的最大步号（无数据时为 -1）和是否已关闭。 |
| `run.client`、`run.metadata`、`run.mode` | 所用客户端、初始化时的环境信息和上报模式。 |

`with` 正常结束自动标记为 `finished`，抛出 `KeyboardInterrupt` 时为 `stopped`，其他异常为 `failed`。进程被强杀时无法发送结束事件。

```python
import runatlas

with runatlas.init(project="vision", name="baseline") as run:
    run.log({"train/loss": 0.80}, step=10)
    saved_id = run.id  # 实际训练时随检查点保存，重启后读取

with runatlas.init(project="vision", run_id=saved_id, resume=True) as run:
    run.log({"train/loss": 0.73}, step=11)
```

`resume=True` 必须给出 `run_id`。已有实验继续写入并保留原配置。ID 不存在时会新建实验，因此续训前核对地址、账号、项目和 ID。回收站内的实验需要先恢复。离线续训时本机步号可能是估计值，优先传入检查点恢复的实际训练步号。

## 离线补传

- `auto` 通常直接发送，临时网络错误时写入本地队列并重试。`offline` 只排队，需手动同步。`online` 同步发送，遇到网络错误时抛出异常。详情见 [断网和补传](usage.md#断网和补传)。
- `run.pending` 是该实验未确认的请求数，包括初始化和结束请求。`run.sync()` 只发送该实验的缓存，关闭实验后仍可调用，返回成功发送的请求数。
- `runatlas.sync(*, url=None, token=None, timeout=10)` 同步目标看板对应队列中的所有实验，包括显式离线记录。未指定地址和令牌且有活动实验时，复用它的客户端。返回成功发送的请求数。补传需使用录制时的缓存目录、地址和对应个人密钥。

## 查询已有实验

查询时直接使用 `runatlas.Client(url=None, token=None, timeout=10)`，无需初始化新实验。可以用 `runatlas.Run` 做类型标注，创建实验时通过 `init` 获得实例。

```python
import runatlas

client = runatlas.Client()
projects = client.request("GET", "/api/projects")
runs = client.request("GET", "/api/projects/vision/runs")  # 已有 vision 项目
if runs:
    detail = client.request("GET", f"/api/projects/vision/runs/{runs[0]['id']}")
    print(detail["status"], detail["series"].get("train/loss", []))
```

- `client.request(method, path, data=None, *, upload=None, event=None, timestamp=None)` 返回解析后的 JSON。常规查询指定方法和以 `/` 开头的路径，写入时通过 `data` 传入 JSON 对象。其余关键字供二进制上传和事件重放使用。CSV、ZIP 和文件下载使用单独的 HTTP 下载工具。
- `client.upload(project, run_id, path, name=None, *, event=None)` 向已存在的实验上传本地文件。两个底层方法均直接访问服务端，不走 SDK 的离线队列。需要断网缓存时使用 `run.save`。
