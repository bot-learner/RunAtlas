# RunAtlas 使用指南

使用 Python 3.10 或更高版本。安装后可以在任意目录运行 `runatlas`。本文中包含 `./runatlas/run.sh`、`cd runatlas` 或 `pip install ./runatlas` 的命令都从源码目录的上一级执行。如果克隆时保留了 GitHub 默认目录名 `RunAtlas`，请把这些命令中的目录名改成 `RunAtlas`。

| 需要做什么 | 从这里开始 |
| --- | --- |
| 本地运行或连接已有服务 | [启动看板](#安装-python-包后启动看板) · [第一次记录实验](#第一次记录实验) · [端口与访问控制](#端口与访问控制) |
| 部署和管理 | [Docker](#使用-docker-部署看板可选) · [多账号](#多账号) · [数据目录](#数据放在哪里) |
| 接入训练代码 | [Python 示例](#python-接入) · [Python API 参考](python-api.md) · [断网和补传](#断网和补传) |
| 查看一次实验 | [GPU](#查看-gpu-曲线) · [终端](#查看终端输出) · [文件](#上传与下载文件) · [导入日志](#导入与跟随日志) |
| 管理和比较实验 | [项目](#项目与实验) · [实验信息](#实验信息置顶与空间占用) · [看板操作](#看板操作) |
| 二次开发 | [HTTP API](#http-与访问控制) · [开发与自测](#开发与自测) |

## 安装 Python 包后启动看板

Python 包包含网页、服务端和训练 SDK。在你的 Python 环境中从 [PyPI](https://pypi.org/project/runatlas/) 安装即可，无需 Docker 或源码仓库。

```bash
python -m pip install --upgrade runatlas
```

如需从源码安装，可运行 `python -m pip install ./runatlas`。离线安装时，按实际文件名执行 `python -m pip install ./runatlas-0.9.2-py3-none-any.whl`。

### 在本地使用

```bash
# 前台运行，Ctrl+C 退出
runatlas serve

# 或在后台运行，启动完成后返回终端
runatlas serve --background
runatlas status
runatlas stop
```

打开 [http://127.0.0.1:5093](http://127.0.0.1:5093)。服务端默认只监听本机。可用 `--port` 或 `-p` 指定 1 到 65535 之间的端口。默认把实验保存在启动目录的 `runatlas_data/`，建议用固定的绝对路径。端口已被 Docker 或其他程序使用时，请选择另一端口和独立的数据目录。

```bash
runatlas serve --background --port 5094 --data-dir "$HOME/runatlas_data"
runatlas status --port 5094
runatlas login -p 5094
runatlas demo -p 5094 --steps 3
runatlas stop --port 5094
```

- 可用 `RUNATLAS_PORT`、`RUNATLAS_DATA_DIR`、`RUNATLAS_PROJECT_DIRS` 设置默认值。Python 入口读取进程环境变量。指定其他端口后，后续管理命令带相同的 `--port`，训练客户端用 `runatlas login --url http://127.0.0.1:5094` 连接。
- 同一用户重复启动同一端口会复用已有实例。传入不同的数据目录会报错。`stop` 保留数据，只管理这个用户启动的 Python 实例。已有的 Docker 服务仍由 Docker 管理。
- 后台日志默认在 `~/.config/runatlas/services/5093.log`。服务状态在登录配置文件旁的 `services/`，可用 `RUNATLAS_STATE_DIR` 指向当前用户的私有目录。SDK 连接状态仍可用 `runatlas status --url URL` 单独检查。

### 端口与访问控制

RunAtlas 默认提供本机 HTTP 服务与 API。正常使用时保持默认监听地址 `127.0.0.1`，局域网接入、远程访问、TLS 和网络防护由部署者独立管理。看板不会下载或启动任何穿透工具。更换端口方便隔离不同实例，不能代替身份验证。

**远程访问前先在本机启用账号。** 本机默认允许直接访问，本机其他进程也能读写数据。切换账号和密钥时请同步更新训练机配置，避免已有无密钥的训练任务上报失败。使用安装包时，先启动看板，再在另一个终端用同一个绝对数据路径生成初始化码。

```bash
RUNATLAS_DATA_DIR="$HOME/runatlas_data" python -m runatlas.deploy setup-code
```

在本机网页右上角点击头像，输入初始化码创建首位管理员，再在「我的账号」中生成个人密钥。Python 服务前台显式绑定非回环地址时要求已有账号或至少 32 个字符的服务端随机令牌。启用账号后建议移除旧服务令牌。仓库自带 Compose 在容器内监听所有地址，宿主机端只发布在回环地址。请勿将匿名实例的端口发布到外网或与不可信容器共享网络。

### 添加、查看和删除黑名单

下面用文档示例地址演示。命令在看板主机上执行，`--port` 选择受当前用户管理的 Python 实例。规则保存在数据目录的 `.accounts/blocked-ips.txt`，重启后保留，最多 1,024 项，约一秒内对新连接生效。已建立的连接不会因添加规则而断开。

```bash
runatlas blocklist add 192.0.2.17 -p 5094
runatlas blocklist add 198.51.100.0/24 -p 5094
runatlas blocklist list -p 5094
runatlas blocklist remove 192.0.2.17 -p 5094

# 停机期间或 Docker 部署时，可直接指定这个实例的数据目录
runatlas blocklist list --data-dir "$HOME/runatlas_data"
```

`blocklist list` 只列出手动持久化的条目。启动时也可以重复传入 `--block-ip`，或用 `RUNATLAS_BLOCKED_IPS` 设置逗号分隔的地址和 CIDR。这些固定规则与文件中的条目取并集，调整固定规则需要修改启动参数后重启。

### 默认防护

| 防护项 | 默认值和调整方法 |
| --- | --- |
| 单个来源请求频率 | 持续 60 次/秒，允许短时突发 180 次。`--rate-limit` 或 `RUNATLAS_RATE_LIMIT` 指定每秒请求数。 |
| 总连接与线程 | 同时 128 条连接，每来源最多 32 条。`--max-connections` 或 `RUNATLAS_MAX_CONNECTIONS` 调整总数。全局新连接速率按每秒 600 次和单 IP 限速两者的较大值计算，允许两倍突发。 |
| 身份验证 | 每个用户名每分钟最多尝试 10 次。外部来源在 60 秒统计窗口中累计 20 次无效凭据后临时封禁 5 分钟。自动封禁只在内存中生效，回环和可信代理自身不受此项封禁，仍受请求频率与并发限制。 |
| 上传与登录 | 同时最多 4 个文件上传、4 个密码登录。文件上限用 `RUNATLAS_MAX_UPLOAD_MB` 调整，默认 10,240 MiB。单次 JSON 请求最多 4 MiB。 |
| 慢连接 | 读取请求头限时 10 秒，普通请求限时 30 秒。上传按声明的文件大小设置期限。空闲事件流最多占总连接数的一半，至少可用一条。 |

在后台启动一个有自定义限制的实例。

```bash
runatlas serve -d -p 5094 --rate-limit 40 --max-connections 96 \
    --block-ip 192.0.2.17 --data-dir "$HOME/runatlas_data"
```

普通连接使用直接对端地址。仅在你控制反向代理并确保它正确写入客户端 IP 时，才把代理的实际对端地址列入 `--trusted-proxy` 或 `RUNATLAS_TRUSTED_PROXIES`。服务端从右向左解析 `X-Forwarded-For`，取首个不可信地址。不要信任整个内网或来自任意客户端的转发头。代理需保留原始 Host，并在入口配置 HTTPS、限速、请求体限制和访问控制。参见 [MDN 对代理链的说明](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/X-Forwarded-For)。

手动封禁返回 HTTP 403，来源限流、临时封禁或专项并发达到上限会返回 429，全局过载返回 503。该机制保护应用进程，不能避免网络带宽被占满。若开放公网，请在上游安排 DDoS 防护，避免直接公开 Python 内置 HTTP 服务。参见 [OWASP 拒绝服务防护指南](https://cheatsheetseries.owasp.org/cheatsheets/Denial_of_Service_Cheat_Sheet.html) 和 [Python HTTP 服务文档](https://docs.python.org/3/library/http.server.html)。

### 自动启动

```bash
runatlas autostart enable
runatlas autostart status
runatlas autostart disable
```

启用时优先沿用当前实例的目录和项目映射。也可在未启动时指定 `--data-dir`，自定义端口时三个命令都加 `--port`。保留安装 RunAtlas 的 Python 环境。注册只影响未来的启动，当前运行状态由 `serve` 和 `stop` 控制。自动启动只监听本机，保留注册时的限流和 IP 规则。服务端令牌不会写入自启动配置，使用旧令牌的服务请改用账号或自行配置系统服务。

- Linux 使用当前用户的 [systemd 用户服务](https://www.freedesktop.org/software/systemd/man/latest/systemd.unit.html)，随用户管理器启动。若需要在无人登录时随系统启动，可在了解对该用户其他服务的影响后执行 `loginctl enable-linger "$USER"`。RunAtlas 不会替你修改[用户驻留设置](https://www.freedesktop.org/software/systemd/man/latest/loginctl.html)。
- macOS 使用 [LaunchAgent](https://developer.apple.com/library/archive/documentation/MacOSX/Conceptual/BPSystemStartup/Chapters/CreatingLaunchdJobs.html)，Windows 使用[当前用户的 Run 注册表项](https://learn.microsoft.com/en-us/windows/win32/setupapi/run-and-runonce-registry-keys)，均在该用户登录后运行。

## 第一次记录实验

如果同事已经部署了看板，直接打开「项目 → 快速上手」。在浏览器中选择正在使用的项目，点右上角的「?」也能看到接入命令。网页提供安装包，训练机无需下载本仓库。[安装与连接截图](../assets/get-started.png) · [训练框架示例](../assets/frameworks.png)

### 1. 安装并连接

在训练机上激活 Python 3.10 或更高版本的训练环境。下面假设训练和看板在同一台 Linux 服务器，端口为 5093。

```bash
python -m pip install runatlas
runatlas login --url http://127.0.0.1:5093
runatlas status
```

如果训练机无法访问 PyPI，可将第一行替换为下面的命令，从本机看板安装 SDK。

```bash
no_proxy=127.0.0.1 python -m pip install --upgrade --no-index --find-links http://127.0.0.1:5093/sdk/ runatlas
```

第一次连接本机默认地址时也可以直接执行 `runatlas login`。看到 `Online` 后，检查账号和看板地址。使用 VS Code 端口转发时，如果本机映射端口和服务端口不同，训练机上的命令应填写训练机能访问的地址。Windows 或离线安装可在「快速上手」点「下载安装包」，执行 `python -m pip install ./runatlas-0.9.2-py3-none-any.whl`。如果环境中已有旧包 `runatlas-local`，请先卸载该旧包再安装新包，两者共用相同的 Python 导入名。

### 2. 验证第一条曲线

```bash
runatlas demo
```

约 4 秒生成一条独立的模拟实验。点击终端打印的链接，或在「快速上手 → 运行示例」点「打开最近一次示例」。在 Charts 看 loss 和 accuracy，在 Logs 看每一步，在 Files 打开 demo.json。默认写入 `runatlas-demo` 项目，每次运行生成新的实验 ID。示例不启动训练、不采集 GPU，也不会补传已有离线队列。可以用 `runatlas demo --project sandbox --name trial --steps 10` 自定义。

### 3. 接入训练

```python
import runatlas

with runatlas.init(project="my-first-project", name="baseline") as run:
    for step, loss in enumerate([1.2, 0.9, 0.6]):
        run.log({"train/loss": loss}, step=step)
    print(run.url)
```

把示例中的 loss 换成训练循环中的实际数值。首次上报自动创建项目。项目概览和「快速上手 → 接入训练」都可以选择 Python、PyTorch、Keras 或 Hugging Face Trainer 模板，项目概览会自动填入当前项目 ID。框架需要在训练环境中单独安装。

### 连接和账号

- 默认无需密钥。开启多账号后，在「头像 → 我的账号」生成个人密钥，按 `runatlas login` 的提示粘贴。无人值守时可从标准输入读取，例如 `runatlas login --token-stdin < /path/to/key`。
- Linux 默认将地址和密钥以明文保存在 `~/.config/runatlas/config.json`，权限为 `0600`。支持 `XDG_CONFIG_HOME` 和显式指定文件的 `RUNATLAS_CONFIG`。多人使用时建议各自使用独立的系统账号。可用环境变量临时传入密钥。
- 每次登录只保留一个连接。Python 显式参数优先，其次是 `RUNATLAS_URL` 和 `RUNATLAS_TOKEN`，最后使用已保存的登录。换地址时不会带上其他地址保存的密钥。若终端已导出旧环境变量，请先检查或取消它们。
- `runatlas status` 显示连接、账号、版本和待上传请求数。`runatlas sync` 补传缓存。换密钥前先完成补传。`runatlas logout` 只删除本机保存的连接，保留服务端数据、密钥和本地缓存。若要撤销个人密钥，请使用网页账号管理。
- 如果 shell 找不到 `runatlas`，请检查是否已激活安装 SDK 的 Python 环境。也可以将命令开头的 `runatlas` 换成 `python -m runatlas`。

## 采集端的系统适配

RunAtlas 按**训练进程所在的机器**选择采集方式。用 Mac 打开看板可以查看 Windows 或 Linux 训练机上报的 GPU 曲线。浏览器、看板服务器和训练机无需运行同一种操作系统。

| 训练机 | GPU 采集 |
| --- | --- |
| Linux | 先从 PATH 查找 `nvidia-smi`，再尝试 WSL 的 `/usr/lib/wsl/lib/nvidia-smi` |
| Windows | 查找系统目录、NVIDIA Corporation 下的 NVSMI 目录和 PATH 中的 `nvidia-smi.exe`。后台采样不弹出控制台窗口 |
| macOS | 跳过 GPU 探测和采样。仍可上报训练指标、终端日志和文件 |
| 其他系统或没有可用工具 | 跳过 GPU 采集。仅统计可见的 NVIDIA 设备，不采集 AMD 或 Apple GPU |

非标准安装位置可以在运行训练脚本前设置 `RUNATLAS_NVIDIA_SMI`，填写训练机上的可执行文件绝对路径。指定的路径无效时会跳过采集。macOS 会忽略该设置。

Windows PowerShell 用户可以从「快速上手」下载安装包，在下载目录执行以下命令。仅在自动查找失败时设置最后一行，路径需按实际安装位置调整。

```powershell
python -m pip install --upgrade .\runatlas-0.9.2-py3-none-any.whl
runatlas login --url http://127.0.0.1:5093
runatlas status
$env:RUNATLAS_NVIDIA_SMI = 'C:\Windows\System32\nvidia-smi.exe'
```

采集逻辑集中在 `runatlas/src/runatlas/system/`。其中 `platform.py` 提供系统和进程信息，`cpu.py` 提供 CPU 型号和逻辑核心数，`memory.py` 提供物理内存容量。`gpu/__init__.py` 选择本机采集器，`gpu/nvidia.py` 处理命令查找、设备筛选与传感器数据，`gpu/fallback.py` 负责跳过不支持的主机。原来的 `runatlas.environment.collect()` 和 `runatlas.gpu.sample()` 调用方式不变。

## 使用 Docker 部署看板（可选）

只需在部署看板的机器上操作一次。已有服务的训练用户可跳过。在包含 `runatlas/` 目录的源码根目录或部署包解压目录执行以下命令。

```bash
cd runatlas
docker compose up -d
```

打开 [RunAtlas](http://127.0.0.1:5093/#/projects)。第一次启动会构建镜像并准备上一级目录中的 `runatlas_data/`。容器初始化空目录后以非 root 用户服务。更新代码时执行 `docker compose up -d --build`。直接使用 Compose 时，相对挂载路径按 compose.yaml 所在目录解析。若要指定多个外部数据目录或使用软链接，请使用下面的启动脚本。

## 仓库内的部署与管理

在仓库根目录执行。主机需要 Python 3.10+、Bash、Docker 和支持 `--wait` 的 Docker Compose v2 或更高版本。首次构建需要能获取 `python:3.12-slim`，可以用 `RUNATLAS_IMAGE` 指定已有的 Python 基础镜像。

```bash
# 可选，先核对端口和挂载目录。此命令不创建容器。
./runatlas/run.sh config

# 后台启动，等健康检查通过后返回终端。
./runatlas/run.sh

# 可选，同时导入训练曲线和相邻的 train.log。请先检查日志里是否有令牌等敏感内容。
./runatlas/run.sh import --project vision --console-log train.log \
  results/baseline/metrics.jsonl
```

打开 [http://127.0.0.1:5093](http://127.0.0.1:5093)。服务器通过 SSH 连接时，可在 VS Code 的「端口」面板转发 `5093`，或者在自己的电脑上执行 `ssh -N -L 5093:127.0.0.1:5093 user@server`（替换为你的 SSH 登录地址）。

```bash
./runatlas/run.sh ensure    # 优先复用健康服务，必要时启动本地容器
./runatlas/run.sh status    # 查看容器状态
./runatlas/run.sh check     # 等同于 runatlas status，检查客户端连接和账号
./runatlas/run.sh login     # 等同于 runatlas login，无需提前安装 SDK
./runatlas/run.sh demo      # 上传模拟曲线、日志和文件
./runatlas/run.sh logs      # 持续查看日志，Ctrl+C 只退出日志查看
./runatlas/run.sh stop      # 停止并保留容器
./runatlas/run.sh up        # 启动，更新代码或目录配置后也用这条
./runatlas/run.sh down      # 删除本服务容器和网络，保留宿主机数据
```

部署时，`run.sh` 会匹配宿主机用户的 UID/GID，准备数据目录，并把分散在其他位置的项目目录加入 Compose 挂载。它不会启动训练或更改现有日志。

## 多账号

首次部署和升级后默认沿用现有的访问方式。**创建首个管理员时才开启登录**，这时无密钥的客户端会收到 HTTP 401。请先同步旧日志，并在合适的时间切换训练端的凭据。

1. 在服务器的项目根目录执行 `./runatlas/run.sh setup-code`，获取一次性初始化码。请使用与部署时相同的 `RUNATLAS_DATA_DIR` 和系统用户。
2. 打开 [RunAtlas](http://127.0.0.1:5093/)，点击右上角圆形头像，输入初始化码、用户名和密码。点击「创建管理员并开启登录」。初始化码随即作废。若已配置旧服务令牌，请先用该令牌进入看板。
3. 在「头像 → [管理账号](../assets/accounts.png)」创建成员，或停用、重新启用和重置成员密码。没有公开注册入口。停用或管理员重置密码会注销该成员的全部会话并撤销其个人密钥，项目仍然保留。
4. 用「退出登录」返回[登录页](../assets/login.png)切换账号。同一浏览器配置中的标签页共享登录状态。需要同时登录时可使用不同的浏览器配置。每个账号都可以在「我的账号」修改密码，修改后其他浏览器会话失效。

### 训练端使用个人密钥

在「头像 → 我的账号 → 生成密钥」复制密钥，只显示一次。首选 `runatlas login`。如果不希望在本机保存密钥，也可以在训练端的 Bash 终端执行以下命令，在提示时粘贴。

```bash
read -rsp 'RunAtlas API key: ' RUNATLAS_TOKEN && echo
export RUNATLAS_TOKEN
export RUNATLAS_URL=http://127.0.0.1:5093
```

继续使用原来的 `runatlas.init(...)` 或 `./runatlas/run.sh run ...`。请升级训练端的 RunAtlas 到 0.4.0 或更高版本，确保离线缓存按个人密钥隔离。更换或撤销密钥前，先用原密钥完成 `./runatlas/run.sh sync`。更换后旧密钥立即失效，使用新密钥不会读取旧队列。个人密钥只用于访问本账号的实验数据，请勿写入服务端配置。

### 数据归属与恢复

- 原有实验和外部映射目录仍在原位置，由首个管理员使用。成员数据存放在 `RUNATLAS_DATA_DIR/.accounts/users/<账号 ID>/<项目 ID>/`。项目、曲线、文件、日志、回收站和活动通知均按账号隔离。管理员的项目列表也只显示自己的项目。此版本不支持跨账号共享项目。
- 旧服务端 `RUNATLAS_TOKEN` 如仍有配置，继续允许 SDK 读写管理员的实验数据，没有账号管理权限。若旧令牌曾多人共用，请在迁移后移除或轮换该令牌，重新执行 `./runatlas/run.sh up`。
- 备份请保留整个 `.accounts/` 目录以及管理员的原有项目目录。拥有服务器文件权限的用户可直接访问对应数据，请保护好数据目录。管理员忘记密码时，服务器上可执行 `./runatlas/run.sh reset-admin-password`。此操作将注销管理员的所有会话并撤销管理员个人密钥，不改变旧服务令牌。
- 密码使用独立随机盐和 [PBKDF2-HMAC-SHA256](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) 存储，迭代 600,000 次。浏览器使用 [HttpOnly、SameSite=Strict 会话 Cookie](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)，有效期 24 小时。个人密钥和会话令牌在数据库中只保存摘要。

## 项目与实验

打开 [项目首页](http://127.0.0.1:5093/#/projects) 可以新建、搜索、收藏项目，筛选正在运行的项目，或按活跃时间、名称、实验数和创建时间排序。下方的最近实验显示当前筛选范围内最新更新的 5 条记录。点击 RunAtlas 标志可从任意页面回到这里。[首页截图](../assets/projects.png)

点击项目名称进入[项目概览](../assets/project-overview.png)。页面参考 [W&B Projects](https://docs.coreweave.com/products/wandb/track/project-page)，展示项目描述、贡献者、实验状态、累计跟踪时长和最近的实验。也可以从这里查看空间占用、恢复回收站中的实验，或复制当前项目的 Python 接入代码。

- 项目左侧保留「项目」「工作区」「实验」三个入口。点击「项目」回到项目概览，点击「工作区」查看曲线，点击「实验」进入表格。可以复制当前页的地址直接打开[项目工作区](../assets/project-workspace.png)或单条实验。
- 项目 ID 决定 SDK 的 `project` 参数、目录映射和链接。显示名称和描述可以使用中文。编辑它们不会改变 ID。也可以继续通过 SDK 创建项目，首次记录实验后，项目会自动出现在首页。
- 每个项目独立管理实验、文件、回收站和曲线设置。启用多账号后，项目按账号隔离。不同账号可以使用相同的项目 ID 和实验 ID。
- 统计和最近实验排除回收站中的记录。贡献者按有记录的作者去重，时长按实验已有的跟踪时间求和。旧项目用数据库中最早的实验创建时间估算项目创建时间。导入实验的活跃时间以看板里的更新为准。

## 数据放在哪里

`runatlas serve` 默认在启动目录创建 `runatlas_data/`。下图以从项目根目录启动为例。每个数据库包含项目内所有实验的配置、标签、备注、状态、原始指标、终端日志和文件索引。上传文件的内容保存在同项目的 `.runatlas-files/` 中，备份时要包含隐藏目录。

```text
my-project/
├── runatlas/                         看板代码与部署配置
└── runatlas_data/                    在首次启动时建立
    ├── robot/
    │   ├── runatlas.sqlite3
    │   └── .runatlas-files/
    └── vision/runatlas.sqlite3
```

### 设置总目录和单独的项目目录

复制 `cp runatlas/.env.example runatlas/.env`，按需修改。以下示例将普通项目放到仓库根目录的 `runatlas_data/`，同时让 `vision` 和 `robot` 使用各自的目录。

```dotenv
RUNATLAS_PORT=5093
RUNATLAS_DATA_DIR=./runatlas_data
RUNATLAS_PROJECT_DIRS={"vision":"/data/vision/experiments","robot":"/data/robot/experiments"}
```

- 同名环境变量优先于 `runatlas/.env`。配置文件每行一个 `KEY=value`，JSON 写在同一行。相对路径按本仓库根目录解析。避免写入 shell 表达式。
- 项目 ID 和实验 ID 以英文字母或数字开头，后续允许字母、数字、点、下划线和连字符，最长 96 个字符。实验显示名称支持中文。
- 存储路径由服务器指定。客户端只需指定项目 ID，无法通过 API 传入任意磁盘路径。
- 修改路径后执行 `./runatlas/run.sh up` 重新挂载。修改映射不会迁移旧数据。迁移前先停止写入和服务，备份整个项目目录，再将其内容移到新位置。
- 建议使用支持 SQLite WAL 文件锁的本地磁盘。备份时先停止服务并复制整个目录，包括可能存在的 `-wal` 和 `-shm` 文件。同一项目数据库交给一个服务管理。

### 使用已有的软链接

若 `runatlas_data/vision` 已经链接到 `/data/vision/experiments`，启动脚本会在宿主机上解析链接，将真实目录单独挂入容器。绝对和相对软链接都支持。目标目录应存在，可由当前用户读写。显式的 `RUNATLAS_PROJECT_DIRS` 映射优先。

启动脚本不会创建链接。请为每个项目使用独立目录，避免两个 ID 指向同一目录。只将可信的项目目录放在总目录下。修改链接后重新执行 `./runatlas/run.sh up`。

## Python 接入

先在训练用的 Python 环境中安装一次。参数和返回值见 [Python API 参考](python-api.md)。

```bash
python -m pip install runatlas
export RUNATLAS_URL=http://127.0.0.1:5093
export RUNATLAS_PROJECT=vision
```

调用一次 `init` 后，训练循环可以直接使用模块级接口。项目概览中可以复制带当前项目 ID 和看板地址的示例。

```python
import runatlas

runatlas.init(project="vision", name="baseline")
runatlas.log({"train/loss": 0.84}, step=1)
runatlas.log({"train/loss": 0.61}, step=2)
runatlas.finish()
```

`runatlas.run` 指向当前进程最近初始化且未结束的实验，没有活动实验时为 `None`。`runatlas.log_batch`、`runatlas.log_console` 和 `runatlas.save` 也可直接调用。多个实验交错上报时，用各自的 `run` 对象指定目标。推荐用 `with` 自动处理结束状态。

```python
import runatlas

with runatlas.init(
    name="基线实验",
    config={"lr": 1e-5, "batch_size": 16},
    tags=["baseline"],
) as run:
    print(run.id, run.url)
    for step, loss in enumerate([1.04, 0.83, 0.61]):
        print(f"step={step} loss={loss}")
        run.log({"train/loss": loss, "train/lr": 1e-5}, step=step)
    run.log({"validation/loss": 0.65}, step=2)
    # 有本地文件时可以上传
    # run.save("config.yaml")
    # run.save("final.pt", name="checkpoints/final.pt")
```

- `project=` 优先于 `RUNATLAS_PROJECT`，缺省为 `default`。显式设置 `url=` 或 `token=` 可覆盖客户端环境变量。
- `run.log` 接收有限的数字标量，张量请先用 `.item()` 取值。省略 `step` 时使用当前最大步数加一，从 0 开始。同一实验同一步的不同指标可以分开上报。同名指标以后一次的值为准。批量上报用 `run.log_batch([{"step": 3, "metrics": {"loss": 0.5}}])`。
- `with` 正常结束标为已完成，异常退出标为失败，Ctrl+C 标为已停止。也可以手动调用 `run.finish()`。进程被强制结束时无法发送结束事件。恢复时使用 `runatlas.init(project="vision", run_id="原实验ID", resume=True)`，会保留既有配置并允许继续写入。
- 分布式训练只让主进程上报。默认单次请求超时 10 秒，可在 `init` 中传 `timeout=3`。首次遇到网络中断时，请求可能等到超时，随后同一实验的新记录会直接写入待传队列。
- Docker 容器中的训练进程需要能访问看板端口。默认地址适用于同一台主机上运行的进程。独立容器内的 `127.0.0.1` 指向该容器自身。

### 断网和补传

`init(mode=...)` 优先于环境变量 `RUNATLAS_MODE`。使用此功能时，客户端和看板都应升级到 0.3.0 或更高版本。

| 模式 | 行为 |
| --- | --- |
| `auto`（默认） | 正常时直接上报。遇到网络中断、超时、HTTP 408、425、429 或 5xx 时写入本机，后台按 1、2、4 秒逐步延长重试间隔，最长 30 秒。 |
| `offline` | 全程存入本机，等你显式调用 `sync` 后上传。 |
| `online` | 同步发送，发生网络错误时抛出异常，不使用离线队列。 |

缓存保存在训练机 `~/.cache/runatlas/` 下，按看板地址和个人密钥隔离。可通过 `RUNATLAS_CACHE_DIR` 指向可持久化的本地目录。补传时使用相同的目录和看板地址，并提供有效的访问令牌。缓存不保存鉴权头。指标、日志、配置和文件快照以明文保存，请保护好目录。离线调用 `save` 会额外占用一份文件空间，返回结果带有 `queued=True`，确认上传后移除快照。

- 自动模式在进程存活时重试。进程已经退出时，下次在同一看板地址用自动模式初始化会继续补传，也可以运行下面的命令。显式离线模式的数据只通过手动同步上传。
- `run.pending` 查看这个实验尚未确认的请求数。`run.sync()` 只同步该实验，`runatlas.sync(url=...)` 同步指定看板下的所有缓存，返回成功发送的请求数。同步按实验保留顺序，服务端按请求 ID 去重。
- 无效参数、鉴权失败或实验 ID 冲突需要修正。已缓存但被拒绝的请求会保留，修正后再次执行同步。离线续训时，省略的 Step 在服务端按已有记录续排，本地返回的步数只是临时估计。需要固定步号时显式传入 `step`。

```bash
# 在原训练机上执行，二选一
./runatlas/run.sh sync
python -m runatlas sync --url http://127.0.0.1:5093
```

## 查看 GPU 曲线

第一次打开 GPU 页时，[加载进度条](../assets/gpu-progress.png)按收到的数据量更新。服务器尚未返回数据或无法确定总量时，进度条循环播放。正在运行的实验等待首次采样时也有提示。没有采样的已结束实验显示空状态，增量刷新时保留已有曲线。

点击实验名，在实验导航中选择 **GPU**。每项指标一张图，每张卡一条线，编号沿用训练机上 `nvidia-smi` 的索引。横轴为从实验开始经过的秒数，加载模型和等待数据时也会记录，采样不会增加训练步数。默认使用自动平滑。悬停在图例上可以突出单卡，点击图例可单独设置颜色和平滑，页内的 **CSV** 按钮导出原始采样。

| 曲线 | 含义 |
| --- | --- |
| GPU 利用率、GPU 温度 | GPU 活跃时间占比、核心温度（°C） |
| 显存占用率、已用显存 | 已用显存与总显存的比值、已用容量（MiB） |
| 显存读写活跃度 | 采样期间发生显存读写的时间占比 |
| GPU 功耗、GPU 核心频率、风扇转速 | 功耗（W）、频率（MHz）、风扇转速百分比 |

- `runatlas.init()`、`run.sh run`、`import --follow` 默认每 **5 秒**采样一次。采样在上报进程所在的机器执行，跟随日志时请在训练机上运行。看板容器无需 GPU 权限。普通历史导入跳过采样，缺失的历史读数无法补录。
- 通过 `RUNATLAS_GPU_INTERVAL=10` 改成每 10 秒一次，设为 `0` 关闭。SDK 也可传 `gpu_interval=10` 或 `gpu_interval=0`，优先于环境变量。关闭环境采集会同时关闭默认 GPU 采样。网页刷新频率单独设置。
- 只采集主进程所在机器可见的 NVIDIA GPU。按 `CUDA_VISIBLE_DEVICES` 筛选，未设置时参考 `NVIDIA_VISIBLE_DEVICES`。数值覆盖整张卡，包括同一张卡上的其他进程。没有 `nvidia-smi` 时跳过，不支持的传感器留空。
- 在 **Overview → System & hardware** 和 **GPU** 页可查看训练端的 `nvidia-smi` 错误。SDK 上报退出码、超时或驱动诊断摘要，最多 512 个字符。采集中断时保留已有曲线，收到有效采样后自动清除提示。仅升级看板无法补回旧 SDK 未上传的错误。
- 采样在后台执行，实验结束时停止。在 SDK 的自动和离线模式下，待补传的采样可随其他事件写入磁盘。仅在线模式下，采集线程最多保留 120 组未发送读数，进程退出后这些读数会丢失。

## 查看终端输出

在工作区点击实验名称，进入 **Logs**。默认展示最近 400 行。可按关键词、stdout、stderr、Imported 筛选，隐藏时间戳、切换跟随、翻页、复制本页或下载完整的 `output.log`。滚动到较早位置会暂停跟随，点击 **Latest** 返回末尾。

有三种采集方式，按训练方式选一种即可。

1. **Python SDK**。`runatlas.init()` 默认把 Python 的 `sys.stdout` 和 `sys.stderr` 同步到本机终端和看板。若输出包含密钥或其他敏感信息，请设置 `console=False`。嵌套时由最内层实验接收，关闭该层采集也不会把输出转给外层。使用 `with` 或调用 `run.finish()` 恢复原始输出。需单独写一行时可用 `run.log_console("message", stream="stderr")`。
2. **命令行**。用下方 `run` 包装本机命令。它从子进程管道采集两路输出，适合已有脚本、原生库或多进程任务。只记录命令实际输出的文本，数值指标需通过 SDK 或导入日志单独写入同一个实验。包装器保留子进程退出码，不要对同一命令再开启 SDK 自动采集。
3. **历史日志**。导入时加 `--console-log train.log`，相对路径从每个 `metrics.jsonl` 所在目录解析。省略后只导入指标及配置。历史文本按原顺序标记为 Imported，不推测原先的 stdout、stderr 或时间。重复导入会核对已有行并补齐新行，遇到不同内容会停止并报错。`--follow` 只持续跟随指标文件。

```bash
# 在训练机执行。把 train.py 替换为实际脚本，网页只能查看输出，无法远程执行命令。
./runatlas/run.sh run --project robot --run-id exp-01 --name baseline -- python -u train.py
```

实时输出通过有界队列批量上报。发送失败或队列满时可能丢行，正常关闭时会打印丢行数。请继续保留训练机原始日志。程序自身重定向到其他文件、提前创建且持有旧流的日志处理器、直接写文件描述符的原生库，可能不会被 Python SDK 捕获。

## 上传与下载文件

进入 **Files** 后使用 **Upload** 按钮或拖入多个文件。点击目录进入子目录，单击文件名在看板中[打开预览](../assets/file-preview.png)。按 Esc 关闭，保留当前目录和搜索结果。点击行末下载图标或预览窗口的「下载」按钮保存原文件。上传文件保留各次版本，同名文件可以逐版打开。

`config.json` 和 `summary.json` 按缩进显示，`output.log` 和其他 UTF-8 文本支持分页阅读。图片、音视频和 PDF 预览取决于浏览器支持，单个媒体文件的预览上限为 64 MiB。模型权重等二进制文件和超出预览上限的媒体会显示文件信息，不会自动下载。

```bash
# 向已有实验添加文件，训练结束后也可以执行
./runatlas/run.sh upload --project robot --run-id exp-01 \
  --name checkpoints/final.pt ./final.pt
```

服务端分块接收单个文件，记录 SHA-256，完整写入后才在列表中显示。默认单文件上限 10 GiB，在 `runatlas/.env` 设置 `RUNATLAS_MAX_UPLOAD_MB` 后重新部署，单位为 MiB。上传中断后需要重传。开启令牌时，支持文件保存接口的浏览器可以直接写入磁盘，其他浏览器可能需要先在内存中缓存下载内容。

## 导入与跟随日志

如果训练脚本已用 SDK 实时上报，无需再次导入。已有 JSONL 日志时可以直接导入，或用 `--follow` 跟随新增指标。手动导入已完成的历史实验时，请将文件列表限定为已结束的训练，避免提前将活动实验标为完成。

```bash
# 持续跟随一个正在追加的文件，训练代码无须改动
runatlas import --project vision --follow results/baseline/metrics.jsonl
```

每行一个 JSON 对象，优先使用 `update_step`，其次是 `step`，都没有时使用从 0 开始的非空行序号。其他顶层数字作为指标。相邻 `split.json` 中的训练与验证数量、种子和奖励设置会作为配置导入，不上传 episode 路径列表。上传前请确认日志和配置不含敏感值。

同一项目内，默认按日志的绝对路径生成稳定 ID。重复导入会合并已有数据，保留不在新文件中的历史点。一个路径用于新实验时，请用 `--run-id` 指定新的 ID。`--name` 可设置显示名称。跟随模式只处理追加的完整行，每秒检查一次，文件轮换后需重新运行。Ctrl+C 停止跟随，训练结束后可去掉 `--follow` 再导入一次，将记录标为已完成。

## 实验信息、置顶与空间占用

点击实验名后切换到[概览](../assets/overview.png)，可以查看作者、运行时间、主机、系统、Python、CPU 和 GPU 等信息。下方保留备注、配置和指标摘要。Runs 表格可以横向滚动比较实验。

- **运行时长**从首次启动算到结束，包含中断时间。**累计跟踪时长**按 SDK 每次启动到结束的时间段求和，排除结束到下次续训之间的间隔，包含同一段运行中的等待。进程强制退出且未上报结束时，看板仍会视为运行中。
- SDK 默认从发起调用的进程采集环境，包括用户名、主机名、Python 可执行文件路径及程序名。GPU 信息来自本机 `nvidia-smi`，按可见设备筛选，表示可见卡数。使用命令行包装其他程序时，Python 信息属于包装器进程。SDK 还采集进程启动参数，过滤常见凭据，不读取完整环境变量列表。
- 每次启动与续训在 Overview 的「代码与环境」中各留一份记录。Git 信息来自启动时工作目录所属的仓库，包含 Commit、分支及已跟踪文件是否修改。未跟踪文件、未提交的差异和仓库远程地址不会上传。存在本地改动时，仅凭 Commit 无法还原全部代码。旧实验不会倒推历史环境。
- Python 包清单来自当前解释器的发行包元数据，可能包含用 Conda 安装的 Python 包。Conda 清单来自该解释器前缀下的 `conda-meta`。两者只记录名称、版本和可用的构建号。可用 `capture_dependencies=False`、`capture_command=False` 单独关闭。启用过滤仍应避免传入秘密，详见 [Python 示例](python-api.md#多种子实验横坐标和媒体)。
- `run.log_checkpoint(path, step=...)` 记录本地位置，便于回到原训练机查找文件。看板不会读取该位置。
- 可以通过 `runatlas.init(..., capture_environment=False)` 关闭环境采集。使用 `metadata={"author":"alice","gpu_count":4}` 覆盖自动采集值。没有记录的字段显示为 `—`。
- 历史 JSONL 不会自动使用导入机器的配置或耗时。导入单个日志时可以传入 `--metadata ./run-info.json`，字段可省略。时间戳使用 Unix 秒，`tracked_seconds` 也以秒为单位。

```json
{
  "author": "alice",
  "started_at": 1797700000,
  "ended_at": 1797707200,
  "tracked_seconds": 6300,
  "os": "Ubuntu 24.04",
  "python_version": "3.12.16",
  "gpu_count": 4,
  "gpu_type": "NVIDIA GeForce RTX 5090"
}
```

左侧实验列表和 Runs 表格可通过图钉或右键菜单置顶，单条实验的概览页也有图钉。每个项目[最多置顶 10 条（测试示例）](../assets/pinned-runs.png)，新置顶的排在最前面。置顶记录在项目数据库中，刷新页面、重启服务或换浏览器后仍然保留。搜索和状态筛选继续生效。置顶不会改变曲线的显示选择。置顶时，实验行从原位上移，其他行同步让位。取消置顶后，实验行按当前排序规则归位。

点击右上角的[空间占用](../assets/storage.png)可以查看整个项目、勾选的实验或单个实验。统计按需读取，读取完后[饼图沿顺时针展开](../assets/storage-animation.png)。点弹窗里的刷新按钮重新计算。

- 项目数据按 SQLite 页数乘以页大小统计，含索引和空闲页，不含临时文件、WAL 和共享内存。支持 `dbstat` 的 SQLite 会进一步区分指标、终端日志和其他开销。
- 单次实验和勾选子集共用数据库页，其数据量按 UTF-8 字节数和每个数字 8 字节估算。各实验的估算值相加可能与项目总量不同。
- Files 统计所有成功上传的文件版本的原始字节数。由数据即时生成的下载文件不重复计入。训练目录中未上传的权重、视频等不计入看板占用。

## 看板操作

建议将看板服务端和训练机的 SDK 一起升级到 0.9.2。网页功能由服务端提供。

### 对比实验

在项目左栏提供 **Compare**。搜索并勾选至少两个实验，先选基准。每行对应一个 Run，列是配置或指标。配置表高亮与第一行不同的值，勾选「只显示配置差异」可以隐藏相同列。摘要表按原始记录给出最终值（最大 Step）、最低值和最高值，缺失显示为 —。根据评价目标选择优化方向。这里不会按组或种子去重，多种子均值和区间请用 Statistics。

CSV、Markdown、LaTeX 导出全部已选行和当前筛选后的配置列。大表只绘制可见行附近的数据，滚动加载其余行。浏览器仍会读取选中实验的指标序列，长实验建议按需勾选。

### 语言和主题

右上角的[语言菜单](../assets/languages.png)可以切换简体中文、繁體中文、English 和日本語。当前语言带有勾选标记，可以用上下方向键选择、回车确认。首次打开默认使用英语。再次访问同一站点时，浏览器会沿用上次手动选择的语言。实验名、指标名、文件、备注和原始日志保留原文。

默认使用浅色主题。点击月亮按钮，[灰黑色主题](../assets/dark-workspace.png)从按钮中心[向外展开](../assets/theme-reveal.png)。点击太阳按钮，深色页面[从左下角向右上角收缩](../assets/theme-retract.png)，露出浅色页面。明暗交界处保留柔和渐变。浏览器在空闲时缓存可见图表的两套配色，额外的像素缓存上限为 24 MiB。低配设备和高分辨率屏幕使用单层渐变动画，减少全屏合成开销。顶栏在两种主题中均保持黑色。系统启用「减少动态效果」时立即切换。

点击右上角的[调色盘](../assets/icon-colors.png)可切换 6 种图标配色，颜色亮度会随主题调整。选择「默认颜色」可还原。语言、主题和图标配色保存在当前浏览器中，所有项目共用。

### 刷新与实验备注

- 点击右上角「实时」旁的[秒数](../assets/refresh-interval.png)，可以选 1、2、5、10、30、60 秒，或输入 1 至 3600 之间的整数并点「应用」。默认 5 秒，当前浏览器的所有项目共用这一设置。图表、跟随中的终端日志和文件列表都按该间隔刷新。
- 当前页面没有运行中的实验时，右上角显示「空闲」，停止定时拉取项目、曲线、日志和文件。项目列表页检查所有项目，项目页只检查当前项目，实验详情页只检查当前实验。浏览器保留一条通知连接，实验启动或续训时自动唤醒。每 25 秒的保活消息不查询数据库。
- 点击「实时」或「空闲」可暂停自动刷新，同时断开通知连接。点击「已暂停」恢复。暂停期间仍可点击刷新图标手动同步。标签页在后台、打开实验编辑菜单或正在填写备注时，自动刷新会暂时跳过。
- 实验启动后，[等待第一条指标](../assets/waiting-metrics.png)时显示跳动的信号条和循环进度条。首次[加载已有指标](../assets/metrics-progress.png)超过 150 毫秒时，按各实验的读取进度显示百分比。无法获知响应长度时，每个实验读取完成后更新一次。已结束且没有指标的实验会显示「没有记录指标」。
- 点击右上角刷新按钮旁的[动画效果](../assets/motion-settings.png)，选择增强、标准或减弱，默认标准。偏好保存在当前浏览器，所有项目共用。系统开启「减少动态效果」时优先遵循系统设置。
- 增强模式将图表缩放、面板拉伸、置顶、刷新旋转和主题切换的主要动画时长增加约 25%。空间占用饼图展开时间从 0.56 秒延长到 0.85 秒，并增加入场效果。等待时信号图标放大 20%，跳动周期从 1.2 秒缩短到 0.95 秒，进度条从 6 像素加粗到 8 像素。动画设置不会改变自动刷新间隔。
- 在左侧实验列表或表格中[右键点击一行](../assets/run-menu.png)，松开右键后菜单保持打开，也可以点击名称右侧的 `…`。选择[重命名实验](../assets/run-rename.png)或[编辑备注](../assets/run-notes.png)时，输入框会出现在点击位置附近。名称和备注写入该项目的数据库，实验 ID 和历史指标保持不变。
- 备注与概览页同步，名称下方最多显示两行。悬停可看全文，搜索框也会匹配备注。编辑备注时按 Ctrl+Enter 或 ⌘+Enter 保存，清空内容并保存即可移除备注。

### 导出实验数据

1. 点击工作区右上方的[导出数据](../assets/export.png)。默认勾选当前显示的实验。也可以在实验行上右键选择「导出数据」，只预选该行。
2. 勾选本次要导出的实验，可按名称、ID、标签或备注搜索。搜索时全选只影响匹配的行，已勾选的其他行仍会导出。导出选择独立于图表可见性。
3. 选择合并为一个 CSV，或选择 ZIP，每个实验生成一个 CSV。两种格式都包含 `run_id`、`run_name`、`metric`、`step`、`value`，使用全部原始指标和原始步数。图表筛选、平滑与缩放不会影响导出。终端日志和上传文件可在单次实验的 Logs 与 Files 中单独下载。
   - 可选勾选右侧「附加离线报告（ZIP）」。解压后用浏览器打开 `report.html`，可筛选实验、搜索指标、切换相对步数和自动平滑、悬停查看数值、拖动放大或双击复位。HTML 内嵌所选实验的名称、ID 和完整原始指标，无需联网或依赖旁边的 CSV。分享 HTML 也会分享这些数据。报告不包含终端日志、上传文件或工作区布局。
4. 点击「选择保存位置」选择本机文件名与路径。浏览器不支持文件选择器时使用浏览器下载设置，可开启「下载前询问保存位置」。单次实验 Overview 的「导出 CSV」仍保留原来的三列格式。
5. 等待服务器准备文件时，进度条会显示等待动画。传输开始后，文件大小已知时会显示百分比，大小未知时会显示已接收的数据量。点右上角的 × 或按 Esc 可让导出在当前标签页后台继续。进度会移到右下角，仍可点「取消导出」停止。可以切换项目，请保持此标签页打开，避免刷新网页。
6. 导出成功后，页面顶部会显示文件名。使用系统文件选择器时，提示表示文件已保存。由浏览器接管下载时，请在浏览器下载列表中确认最终保存状态。

### 导出单张曲线图

**Publication mode** 每次打开菜单默认关闭。悬停查看说明。开启后仅本次导出使用白底、衬线字体和色盲友好配色，省略图表标题与平滑注记。可设置 85 / 180 mm 栏宽、字号、线宽和图例位置。SVG 和 PDF 写入物理尺寸，位图按相应像素宽度生成。PDF 使用矢量曲线，含中文等非 ASCII 标签时，文字使用浏览器渲染的图层。以下是普通模式。

点击图表右上角的[下载按钮](../assets/chart-export.png)，选择 PNG、SVG、PDF 或 JPG，浏览器会将文件保存到下载位置。工作区、单次实验、放大编辑视图和计算面板预览都支持导出。

- 导出保留标题、完整实验名、图例、明暗主题、平滑方式、横轴和当前缩放范围。框选后若只查看某条曲线，文件里也只包含这一条。工具栏、鼠标提示和临时悬停高亮不会出现在文件中。
- PNG 和 JPG 通常为 1920 像素宽。SVG 的文字和路径可编辑。PDF 保留矢量曲线，标题、刻度和图例由浏览器绘制为高清图层，以便显示中文。
- 文件在浏览器本地生成。需要原始数值时，使用工作区的「导出数据」。

### 工作区

可在搜索框右侧开启 **Sync**。默认关闭，按项目在当前浏览器中记忆。只有横轴相同的图表联动。虚线对应源图的采样位置，其他图表显示各自最接近的实际采样点及数值。超出数据范围或落在折叠区间时不显示该点。

- 工作区默认显示所有实验，包括新导入的记录和两次刷新之间就结束的短任务。眼睛图标隐藏的实验会按项目保存在当前浏览器中，重新运行也保持隐藏。Filters 继续生效。单条实验的 Charts 只显示当前实验。
- 「我的工作区」标题栏和图表搜索栏固定在黑色顶栏下方。向下浏览时仍可搜索图表、调整布局和还原已收起的面板。
- 点击左侧眼睛图标叠加或隐藏曲线。点击实验名称旁的色点可选择 12 种[预设颜色](../assets/run-colors.png)或自定义颜色。该颜色用于这个实验在各张图表中的曲线，单独设置了颜色的曲线保留自己的配色。
- 对比多个实验时，图例按面板宽度居中排列，最多显示两行。点击「+N」可查看全部曲线的完整名称和最新值，选中一条可单独设置平滑。收起的图例不影响曲线绘制或导出。鼠标移到图中可对比指定位置的数值。
- 多个实验的曲线重叠时，开始时间越晚的实验显示在越上层。缺少开始时间时使用创建时间。置顶和列表排序不改变图层。悬停高亮会临时将对应曲线放到最上层，移开后恢复。导出图片沿用默认图层顺序。
- 预设曲线颜色会随主题自动调整。浅色背景配较深的线，灰黑色背景配较浅的线。图例、色点和框选标记同步切换。自定义颜色在两种主题中保持相同的色值。旧版保存的色值如果与某个旧预设完全一致，按该预设处理。
- [项目导航](../assets/project-tabs.png)显示 Project、Workspace、Runs、Compare 和 Statistics。点击 Project 或顶部项目名旁的立方体打开项目概览。点击某条实验名称后，左栏切换为[单条实验导航](../assets/run-path.png)，可在 Overview、Charts、GPU、Logs、Files、Media 之间切换。左上角路径显示项目、实验和当前页面。手机上项目导航在左上角菜单内，单条实验导航横排在顶栏下方。
- 实验名旁的返回按钮写明目的地。从工作区、实验列表、项目概览或项目首页打开实验后，切换标签页或切换实验都保留最初的来源。直接打开分享链接时，默认返回当前项目的工作区。
- 左侧 Runs 列表和实验表格都在名称右侧单列显示状态，备注保留在名称下方。蓝色表示运行中，绿色表示已完成，红色表示失败，灰色表示已停止。状态随看板刷新，也可按状态筛选。
- 图表按指标名前缀自动分组，支持折叠、搜索、固定面板和调整列数。
- 点击面板右上角的垃圾桶可收起单个面板。点击页面上方的[已收起的面板](../assets/hidden-panels.png)，可以搜索、逐个还原或全部还原。面板全部收起时，页面中间也有还原入口。
- 收起时，面板会缩小并飞向顶部的收纳图标，数量徽标随之跳动。在单个实验页面，如果收纳图标已滚出视野，右上角会短暂显示收起数量。单个还原时面板回到原位，批量还原时依次出现。选择「减弱」或开启系统的减少动态效果后，可跳过这些动画。
- 收起状态按项目保存在当前浏览器中。工作区和单次实验的 Charts 共享这份列表，GPU 页面有单独的列表。还原时保留置顶、布局、坐标范围和平滑设置。
- 收起后不绘制该面板，也不再加载它独用的曲线数据。若可见公式仍引用某条曲线，计算时会保留必要的输入。原始数据、Overview 的最新指标和完整导出不受影响。
- 横轴可用原始 Step，或让每条曲线从其首个数据点对齐。默认使用自动平滑。曲线过密时，画布按像素列保留首尾点、最高点和最低点。框选放大后会按新范围重新绘制，悬停读数和导出仍使用完整采样点。
- 悬停时按曲线颜色分行显示横轴步数、曲线数值和完整实验名，最靠近鼠标的一行带底色。各条曲线使用各自最近的采样点，按住 Alt 移动鼠标可看原始值。拖动选区放大，双击复位。可以复制地址栏链接，直接打开当前实验的对应页面。Overview 可以查看配置、最新指标、保存备注和导出原始 CSV。
- 目前提供按实验管理文件的功能，未实现跨项目的模型注册、Artifact 依赖图、Sweeps 或跨账号共享项目。

### 自定义横坐标

点击图表右上角的「放大并编辑图表」，在「横轴」中为这张图单独选择 Step、相对步数、Epoch 或任一原始数值指标。Epoch 优先读取 `epoch`，缺少时读取 `train/epoch`。每条实验按自己的 Step 匹配最近已记录的横坐标，第一条横坐标记录之前的点不显示。相同横坐标保留最后一个值，按横坐标递增绘制。横坐标不单调的任务建议保留 Step。原始曲线数据与 CSV 仍按 Step 保存。

「横轴断轴」默认自动判断。合并可见曲线的横坐标并去重后，只有空白超过横轴跨度的 30%、超过典型采样间隔（中位数）的 20 倍，且两侧各有至少 5 个不同横坐标时，才折叠空白。每张图最多两处。悬停在 `//` 上查看范围，点击临时展开。也可以关闭断轴或手动填写一个空白区间。若区间内部出现数据，图表会保留这些点。导出图像沿用当前显示方式。

### 时序媒体

打开单个实验的 Media，每个名称对应独立的图片或视频面板。滑块按已有步号依次切换，首次显示最新一条。同一名称和步号多次上传时显示最近上传的版本，历史版本仍可通过 Files 获取。单个媒体超过 64 MiB 时点击「加载媒体」才会读取。浏览器会先接收完整文件，再用自身的解码能力播放视频。点击 [SDK 示例](python-api.md#多种子实验横坐标和媒体) 查看数据格式。

### 多随机种子统计

1. 打开项目的 Statistics 页面，点击「添加分析」。在同一窗口内勾选要对比的 Runs，选择一个指标、横轴和阴影范围，然后点击「添加分析」生成图表和最终指标表。
2. 可以搜索实验或按状态筛选。「全选」仅影响当前搜索结果，「全部清除」会取消所有选择。只分析完成的实验时，先清空选择，再筛选 finished 并全选。指标列表来自所选实验。可选的阴影有标准差、95% 置信区间，也可只显示均值。
3. 再次点击「添加分析」可创建独立的对比图。每项分析单独保存当时选中的 Run、分组、指标、横轴和阴影，之后新增的 Run 不会自动加入。配置保存在当前浏览器，按账号、项目隔离，独立于 Workspace。演示页仅在当前标签页保留配置。
4. 点击「编辑分析」可修改或移除这一项，原始实验不受影响。点击结果表右上角的「导出 LaTeX」可下载当前分析的统计表。

**实验分组**优先读取 SDK 的 `group`、`seed`，也识别配置中的同名字段。手动分组时，先勾选同一组的 Run，展开「实验分组」，输入组名并点击「加入组」。最后勾选所有想对比的 Run，再保存分析。手动分组仅在当前分析中生效。

**统计方法**按组统计，未分组的实验单独展示。同组同种子只保留创建时间最新的一条，缺少种子时每条实验单独计数。未记录该指标的实验会提示并排除。均值只取其余成员共同记录的横坐标，不对缺测数据插值。表格使用每个实验按 Step 排序的最后一次有效记录。请核对末步范围与样本数，中断、失败和运行中的实验也可能有末值。置信区间假定每组内种子独立，按每个横坐标分别计算。

### Runs 分页与筛选

- 鼠标停在左侧已显示的 Run 上，右侧各面板会[高亮对应曲线](../assets/hover.png)，其余曲线变淡。移开后恢复原样。已隐藏的 Run 保持隐藏，悬停不会改变平滑设置或框选范围。
- 左侧列表底部显示当前范围和匹配总数。点击[范围菜单](../assets/run-pagination.png)可选每页 5、10、15、25、50 或 100 条，默认 15 条。Runs 表格与列表共用页码。翻页保留跨页选中的曲线，表头的眼睛只切换当前页。
- 点击搜索框下方的 [Filters（筛选）](../assets/run-filters.png)，可按状态、名称、标签、作者、GPU 型号、GPU 数量、步数和置顶状态组合条件。可选择「满足全部条件」或「满足任一条件」。例如要找至少跑了 20 步才失败的实验，选择「满足全部条件」，添加「状态等于失败」和「步数 ≥ 20」。
- 搜索框只缩小列表和表格范围。应用筛选规则后，工作区也只显示选中且符合规则的实验。清除规则并应用即可恢复原来的曲线选择。两张截图使用 43 条模拟实验。

### 批量删除与回收站

1. 在左侧 Runs 点击[批量删除](../assets/batch.png)进入选择模式。勾选框与曲线显示选择独立。可以跨页勾选，点击表头复选框选择本页，或者点击「全选 N 条」选中全部搜索和筛选结果。更改搜索或翻页时，已有选择仍然保留。
2. 点击「删除」核对所有选中的实验，再点击「移入回收站」。移入的 Run 会从工作区、列表和导出中隐藏，暂时不能用同一 ID 续写。仍在运行的客户端此时写入会报错，建议先让它结束上报。
3. 点击左栏顶部的[回收站](../assets/trash.png)，可按名称或 ID 搜索和批量恢复。每行显示到期时间。恢复会保留原数据、文件版本和备注。原先置顶的实验在还有空余名额时恢复置顶。

回收站按项目独立保存。从移入时刻起保留 **30 × 24 小时**，即使网页关闭也会计时。服务端在启动时和运行期间每分钟检查过期记录。到期后无法恢复，清理时永久删除该实验的指标、日志、配置、备注和上传文件的全部版本。清理不涉及训练目录里的原文件。回收站占用计入项目总用量，清理后 SQLite 释放的页可由后续写入复用。

### 添加计算面板

开启自动刷新时，打开的编辑器会同步新增指标和预览曲线，保留已选来源、名称和公式。新实验上报公式所需的同一步数据后，已保存的计算面板也会自动显示它的曲线。

1. 点击图表工具栏的 [Add panel（添加面板）](../assets/calculated-panel.png)，填写名称，为 A、B 选择来源面板。可继续添加输入，最多用到 Z。
2. 输入公式，例如为 A 选择 `train/q_loss`，为 B 选择 `train/value_loss`，用 `A + B` 查看两项损失之和。公式支持数字、括号和加减乘除。预览沿用面板的平滑设置，并显示有效实验数和数据点数。
3. 点击「添加面板」保存，在「计算面板」分组查看结果。点击卡片上的 **ƒx** 可编辑公式。删除计算面板后可从「已收起的面板」还原，已保存的公式和其他面板对它的引用都会保留。

每条 Run 独立计算，只使用参与公式的指标在相同原始 Step 上的值。缺值、除零和非有限结果会被跳过。公式使用各输入曲线平滑后的值。调整输入的平滑设置或刷新数据时，结果会自动重算。若要使用原始值，请关闭各输入曲线的平滑。相对横轴只影响展示。公式不会写入训练记录，也不包含在原始指标 CSV 中。

每页数量、排序、筛选规则和计算面板按项目保存在当前浏览器中。

### 排列图表

- 拖动图表左上角、图钉左侧的六点手柄，松开后图表会移到高亮标记处。也可以聚焦手柄后用方向键在组内移动。拖动绘图区仍然是框选缩放。
- 松手后页面保持当前位置。需要滚动时，把指针停在窗口顶部或底部 24 像素内约 0.25 秒，移出边缘即停止滚动。
- 拖到其他组的图表上可以换组，拖到分组标题上会插入该组开头。拖入或拖出「已置顶」会更新置顶状态。拖动时按 Esc 可取消。
- 拖动 `actor` 等分组标题或旁边的六点手柄，可将整组移到另一组的位置。单击标题仍然展开或折叠，折叠后也能拖动。聚焦分组手柄后可以用 ↑ ↓ 排序。「已置顶」始终排在首位。
- 拖动图表卡片右边缘，宽度会吸附到所在行的 **1/4、2/4、3/4、4/4**。可参考 [3/4 加 1/4 的布局和悬停效果](../assets/panel-widths.png)。切换宽度时，图表和相邻面板平滑移动。双击右边缘恢复本图自动宽度，拖动中按 Esc 取消。也可以聚焦边缘后用 ← → 调整，Home、End 分别设为最窄和最宽，Delete 恢复自动。手机窄屏下临时单列显示。
- 若系统已开启「减少动态效果」，调整面板宽度和置顶实验都会直接显示最终布局。
- 宽度、顺序和分组按项目保存在当前浏览器中。使用搜索栏旁的恢复按钮可以还原默认宽度、顺序和分组，保留置顶和曲线设置。

### 坐标轴范围和框选放大

- 点击图表右上角的「放大并编辑图表」，在[图表坐标轴范围](../assets/panel-axes.png)填写 X、Y 的最小值和最大值。任意一项留空即自动计算该边界，最小值须小于最大值。设置对本图全部曲线生效，X 值按当前横轴模式解释。
- 有效范围自动保存，并清除本图之前的临时框选。无效输入保留上一次有效设置。点「恢复自动」只还原本图的坐标范围。图像导出沿用当前显示范围。

- 在图中按住鼠标左键[拖出一个矩形](../assets/box-selection.png)。左上角会实时显示 X 和 Y 的范围。松手后只放大当前图表，可继续框选。只横向或纵向拖动会保留另一个轴的范围。
- 叠加多个实验时，在实线上起拖可[单独查看这条曲线](../assets/box-zoom.png)，在空白处起拖可保留多条曲线进行对比。放大后可以在图表下方切换实验，或选「全部曲线」恢复对比，选区保持不变。
- 拖动中按 Esc 取消。放大后鼠标停在绘图区时，图表下方会提示[双击恢复原来的大小](../assets/zoom-restore.png)。双击图内，或点右上角的回转箭头恢复本图设定的坐标范围。工作区卡片和它的[大图](../assets/editor-zoom.png)共用选区。切换实验选择、横轴或页面时清除选区。
- 缩放和弹窗使用过渡动画，系统开启「减少动态效果」时会自动关闭动画。

### 单独调整曲线的平滑和颜色

编辑器将曲线与坐标轴分为两个页签。在 **Curves → Line style** 中可设线宽、主线不透明度和原始线不透明度。未显示原始线时第三项不生效。单条曲线只覆盖已修改的属性。此处的 Reset 仅重置当前范围的线条样式，单线恢复跟随面板。**Axes** 的设置对本图所有曲线生效。

1. 点击图表右上角的[放大并编辑图表](../assets/edit-panel.png)。左侧大图支持框选和复位，右侧调整当前图表，窄屏下设置区位于大图下方。拖动滑块或输入数字可[实时预览](../assets/weight-preview.png)，取消勾选「显示原始曲线」可隐藏浅色原始线。
2. 单独修改某条线时，点击图例中的实验名称，或在「应用范围」中选对应的实验。可以设置该线的平滑算法与强度，也可以点旁边的色点，只改这条线的颜色。
3. 修改立即生效并自动保存。点击右上角的 × 或按 Esc 关闭。在「本图所有曲线」中选择平滑模式会覆盖各条曲线之前的平滑设置。选择 Auto 后，每条曲线独立计算平滑参数。「跟随实验颜色」恢复实验配色。「恢复本图全部默认设置」会立即清除本图及其所有曲线的平滑、配色、线条样式和坐标轴设置。

Auto 会同时显示浅色原始曲线。相邻点的变化幅度超过典型变化幅度（采样绝对差的第 75 百分位）的 5 倍时，平滑线会直接跟随该点。噪声判断采用启发式规则，查看具体数值时请参考原始数据。需要固定权重时请选择 EMA。

平滑设置优先使用单条曲线的配置，其次使用本图的配置，未设置时默认使用自动平滑。旧版工作区的全局平滑偏好已停用。单图和单线设置按项目保存在当前浏览器中。工作区、单次实验图表和放大视图共享同一指标的设置。平滑仅用于显示，原始数据、指标摘要和 CSV 保持不变。

| Smoothing | 参数含义 |
| --- | --- |
| Auto | 默认选项。每条曲线根据可见横轴区间内的点数和变化方向反转频率独立调整 EMA。平滑强度范围 1–100，默认 50，数值越大越平滑。可按面板或单个 Run 设置。少于 20 个点或趋势平稳时显示原值。框选和复位会重新计算，悬停在图表左下角可查看各条曲线的实际权重 |
| Time weighted EMA | 按 Step 间隔衰减，横轴跨度归一化到 1,000 个单位 |
| EMA | 以前一次平滑值为基础递推，权重越高越平稳 |
| Running average | 取最近若干个点的均值，包含当前点 |
| Gaussian | 按 Step 距离给左右两侧加权，参数为标准差 |
| None | 仅显示原始数据 |

## HTTP 与访问控制

默认端口只绑定宿主机回环地址，本机其他进程也能访问。建议使用 SSH 端口转发，避免将服务直接暴露到公网。未启用多账号时如配置了服务端 `RUNATLAS_TOKEN`，网页会要求输入令牌，仅保存在当前标签页。

开启多账号后，网页通过账号和密码登录，SDK 通过 `Authorization: Bearer <个人密钥>` 访问。网页静态资源、SDK 安装包、健康检查、登录状态和登录接口可以匿名访问，实验数据需要认证。除上传文件以外，写入用 `Content-Type: application/json`，单次 JSON 请求最多 4 MiB，批量写入最多 1,000 行。

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/api/health` | 检查 HTTP 服务 |
| GET | `/api/client` | 校验当前连接并返回账号和版本 |
| GET | `/sdk/`、`/sdk/download` | 获取 pip 安装列表或下载当前版本的 wheel |
| GET | `/api/projects` | 项目列表及统计，添加 `?recent=1` 可附带每个项目最近更新的 5 条实验摘要 |
| GET | `/api/activity?after={cursor}&project={project}` | 等待运行状态通知的单次 SSE 连接。`cursor` 取自项目列表响应头 `X-RunAtlas-Activity` 的原始字符串。省略 `project` 可监听全部项目 |
| POST | `/api/projects` | 创建空项目，例如 `{"id":"robot","name":"机器人实验","description":"LIBERO-PRO"}`。ID 已存在时返回 409 |
| PATCH | `/api/projects/{project}` | 修改显示名称 `name`、描述 `description` 或收藏状态 `starred`，无需传入未修改的字段 |
| GET | `/api/projects/{project}/storage` | 项目数据库和上传文件用量、各实验的数据量估算 |
| GET / POST | `/api/projects/{project}/runs` | 列出或创建实验，创建示例为 `{"id":"exp1","name":"基线","config":{"lr":0.001}}` |
| GET | `/api/projects/{project}/trash` | 列出可恢复的实验，`deleted_at` 和 `expires_at` 使用 Unix 秒 |
| POST | `/api/projects/{project}/trash` | 整批移入回收站，例如 `{"runs":["trial1","trial2"]}` |
| POST | `/api/projects/{project}/restore` | 使用相同请求体批量恢复。若有实验已过期或状态不匹配，整批回滚 |
| POST | `/api/projects/{project}/runs/{id}/log` | 发送 `{"step":1,"metrics":{"train/loss":0.4}}`，或用 `{"rows":[...]}` 批量发送 |
| GET / POST | `/api/projects/{project}/runs/{id}/gpu` | 按 Unix 秒查询，可用 `?after=1797700000` 仅取后续读数。写入示例为 `{"samples":[[1797700001,{"0":{"temperature_c":52,"utilization_pct":90}}]]}`，每次最多 120 组，同一秒重复提交保留首次读数 |
| GET / PATCH | `/api/projects/{project}/runs/{id}` | 读取元数据及全部曲线，或修改 `name`、`notes`、`status`。单独发送 `{"pinned":true}` 置顶，传 `false` 取消。历史导入可单独发送 `{"metadata":{...}}` 补录原始信息 |
| GET | `/api/projects/{project}/metric-keys` | 查询各实验已记录的指标名称，排除回收站中的实验 |
| GET | `/api/projects/{project}/runs/{id}/records` | 倒序读取启动快照和本地检查点路径 |
| POST | `/api/projects/{project}/runs/{id}/checkpoint` | 写入路径和步号，例如 `{"path":"/training/model.pt","step":500}` |
| GET | `/api/projects/{project}/runs/{id}/metrics.csv` | 下载原始标量数据 |
| POST | `/api/projects/{project}/export` | 按实验 ID 导出原始指标，示例请求体为 `{"runs":["trial1","trial2"],"format":"csv"}`，格式可选 `csv` 或 `zip` |
| GET / POST | `/api/projects/{project}/runs/{id}/logs` | 使用 `q`、`stream`、`before`、`limit` 查询，发送 `{"stream":"stdout","message":"epoch 1"}` 写入 |
| GET | `/api/projects/{project}/runs/{id}/output.log` | 下载完整日志 |
| GET | `/api/projects/{project}/runs/{id}/{file}?preview=1&offset=0` | 预览 `config.json`、`summary.json`、`output.log` 或 `files/{file_id}`。返回 `text` 和下一页的 `next`，将 `next` 用作后续请求的 `offset`。末页 `next` 为 `null`，非文本文件的 `text` 为 `null` |
| GET | `/api/projects/{project}/runs/{id}/config.json` 或 `summary.json` | 下载配置或各指标的最新值 |
| GET / POST | `/api/projects/{project}/runs/{id}/files` | 列表或上传文件。上传用 `?path=folder/name`，附带 `Content-Length` 和 `application/octet-stream` 原始字节 |
| GET | `/api/projects/{project}/runs/{id}/files/{file_id}` | 下载对应文件版本 |

## 开发与自测

在包含 `pyproject.toml` 的 RunAtlas 仓库根目录执行以下命令。Python 包和网页资源位于 `src/runatlas/`，其中 `web/` 是前端，`system/` 是系统与硬件采集代码。

构建命令会在 `dist/` 中生成独立部署 ZIP 和 SDK wheel。部署包包含运行代码、页面、配置示例、README、SDK wheel 和带使用文档及截图的 RunAtlas 技能。它不含实验记录、个人配置、登录凭据或 Docker 基础镜像。

```bash
# 让当前终端优先使用仓库中的代码
export PYTHONPATH="$PWD/src${PYTHONPATH:+:$PYTHONPATH}"
python3 -m runatlas.build_bundle

# 测试使用临时目录和随机本地端口
python3 -m unittest discover -s tests -v

# 可选，使用 Node.js 内置测试框架验证语言、主题、平滑和框选逻辑
node --test tests/*.test.mjs
```

直接运行 Python 时使用 shell 环境变量。`runatlas/.env` 只由部署脚本读取。
