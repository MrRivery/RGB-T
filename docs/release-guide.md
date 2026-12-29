# 发布指南（Release / 开箱即用）

> 目标：一条命令起完整系统（PostgreSQL + API + 主前端），**不需要挂源码、不需要手动迁移/建管理员**。
> 当前代码已提供 release compose / Dockerfile / 启动脚本；**GHCR 镜像和 GitHub Release 仍需执行本文第 5 步**。

## 1. 交付物

| 文件 | 用途 |
|---|---|
| `docker-compose.release.yml` | 发布编排：db + api + web；独立项目名 `uav-alert-release` |
| `docker/backend.Dockerfile`（`release` stage） | API + `ml/` 模型代码 + AVID RGB/IR 320 + OAFA-lite ep1 权重 |
| `docker/web.release.Dockerfile` | 主前端静态站点镜像 |
| `docker/entrypoint.release.sh` | 等库 → `alembic upgrade head` → `seed_admin` → 单 worker uvicorn |
| `.env.release.example` | release 环境模板（含随机密钥/密码占位） |
| `scripts/start-release.ps1` / `.sh` | 首次自动生成 `.env.release`（随机密码）并启动 |
| `scripts/start-release.cmd` / `build-release.cmd` | Windows 双击/绕过执行策略入口（推荐） |
| `scripts/build-release.ps1` / `.sh` | 构建（可选推送 GHCR）API/Web 镜像 |
| `start.cmd` / `stop.cmd` | **release 包根目录一键启动/停止**（Windows；内含 preflight/等待/打开浏览器） |
| `使用说明.txt` | 给用户的中文使用/排障说明 |
| `README-RELEASE.md` | Release 附件说明 |

## 2.1 用户拿到 Release zip 的最简流程

1. 解压 zip（不要在压缩包里直接双击）；
2. 确保 Docker Desktop 已启动、NVIDIA GPU 正常（`nvidia-smi` 可用）；
3. 双击根目录 **`start.cmd`**：
   - 自动检查 Docker / Compose / NVIDIA GPU / 17800、17880 端口；
   - 首次自动生成 `.env.release`（随机 `SECRET_KEY` / 数据库密码 / 管理员密码）并打印；
   - `docker compose up -d`，等待 API `/health` 通过（首次需拉取约 13GB 镜像）；
   - 自动打开浏览器 `http://localhost:17880`；
   - 窗口结束前会 `pause`，方便抄写管理员密码；
4. 再次双击 `start.cmd`：检测到已运行会直接打开页面；
5. 停止：双击 `stop.cmd`（保留数据）；重置数据：手动 `down -v`（危险）。

> 根目录 `start.cmd` 需要 Docker Desktop + NVIDIA GPU；不是免依赖的 exe。
> 无 GPU 仅想功能验证：可加 `-SkipGpuCheck` 并手动改 `.env.release` 的 `DETECT_DEVICE=cpu`、`DETECT_HALF=false`，并自行调整 compose 的 GPU 预留（非常慢）。

## 2. 前置条件

- Docker Engine 24+ / Docker Desktop（本机验证版本：Docker 29.9.3）
- NVIDIA GPU 驱动 + Docker GPU 透传（API 默认 `DETECT_DEVICE=0`、`DETECT_HALF=true`）
  - 验证：`docker run --rm --gpus all <api-image> nvidia-smi`
  - 无 GPU 时可改 `DETECT_DEVICE=cpu`、`DETECT_HALF=false`（很慢，仅用于功能演示/验证）
- 默认端口可用：`17800`（API）、`17880`（Web）；不占用数据库端口（Postgres 只在容器网络内）
- 首次启动需要构建/拉取镜像；`postgres:16-alpine` 与 `python:3.11-slim` 基础镜像

## 3. 最快启动（本地自建镜像）

```powershell
# 1) 构建本地镜像（GPU；若已有 GHCR 镜像可跳过）
.\scripts\build-release.cmd -Version v1.0.0 -Registry local
# 得到 local/rgb-t-api:v1.0.0 与 local/rgb-t-web:v1.0.0

# 2) 启动（首次自动生成 .env.release 并打印管理员密码）
.\scripts\start-release.cmd -ApiImage local/rgb-t-api:v1.0.0 -WebImage local/rgb-t-web:v1.0.0
```

> Windows 默认 PowerShell 执行策略可能禁止直接 `.\scripts\*.ps1`；`.cmd` 入口已用
> `powershell -ExecutionPolicy Bypass` 包装，推荐使用。若坚持用 `.ps1`：
> `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-release.ps1`。

Linux/macOS：

```bash
./scripts/build-release.sh --version=v1.0.0 --registry=local
API_IMAGE=local/rgb-t-api:v1.0.0 WEB_IMAGE=local/rgb-t-web:v1.0.0 ./scripts/start-release.sh
```

> 如果本机开发版 `uav-alert` 正在占用 17800/17880，先停开发版 API/Web（`docker compose stop api web`，不会删开发数据），
> 再启动 release；release 使用独立项目名/卷，不会动开发数据库。
> 或者编辑 `.env.release` 的 `API_PORT` / `WEB_PORT`，但主前端 `config.js` 默认连接 `17800`，改端口需同步处理（见 §8）。

首次启动会自动：

1. 从 `.env.release.example` 生成 `.env.release`；
2. 填入随机 `SECRET_KEY`、`POSTGRES_PASSWORD`、`SEED_ADMIN_PASSWORD` 并打印管理员密码；
3. 起 PostgreSQL（全新 `pgdata` 卷）、API、Web；
4. API entrypoint 自动迁移、创建初始管理员（幂等），然后预热模型并开始服务。

启动后：

```text
Web:  http://localhost:17880
API:  http://localhost:17800
Docs: http://localhost:17800/docs
Health: http://localhost:17800/health
DB:     http://localhost:17800/health/db
```

## 4. 手动启动与配置

```powershell
Copy-Item .env.release.example .env.release
# 修改：SECRET_KEY / POSTGRES_PASSWORD / SEED_ADMIN_PASSWORD / API_IMAGE / WEB_IMAGE
docker compose -f docker-compose.release.yml --env-file .env.release up -d
```

**必须带 `--env-file .env.release`**：Compose 用它替换 `${...}` 和定位 `env_file`。

关键变量：

| 变量 | 说明 |
|---|---|
| `API_IMAGE` / `WEB_IMAGE` | 镜像；默认 GHCR，本地构建改成 `local/...` 或 `rgb-t-api:...` |
| `API_PORT` / `WEB_PORT` | 宿主端口，默认 17800 / 17880 |
| `POSTGRES_USER/PASSWORD/DB` | 数据库账号；密码必须改 |
| `SECRET_KEY` | JWT 签名密钥；必须换成随机长串 |
| `SEED_ADMIN_USERNAME/PASSWORD` | 初始管理员；仅在管理员不存在时创建 |
| `FUSION_ENGINE` | `feature`（当前默认，OAFA-lite）或 `result`（结果级回退） |
| `DETECTOR_BACKEND` | `ultralytics`（默认）；不要用 `stub` 发正式版 |
| `DETECT_DEVICE` / `DETECT_HALF` | GPU 用 `0`/`true`；CPU 改 `cpu`/`false` |
| `RGB_WEIGHTS` / `IR_WEIGHTS` / `*_IMGSZ` | 当前为 AVID 320 单模态权重 |
| `FEATURE_CKPT` | OAFA-lite ep1；切 `result` 时不需要，但镜像里仍包含 |
| `ALLOW_SELF_REGISTER` | 是否开放自主注册；默认 true |
| `TRACKING_ENABLED` / `TRACK_*` | 当前验证过的 tracker 配置 |

> `.env.release.example` 里的 `change-me-*` 是占位符，不能直接用于正式环境。
> `start-release.ps1` 自动生成时会替换占位符；手动启动请自行替换。

### 镜像里包含哪些权重

`docker/backend.Dockerfile` 的 `release` stage 会复制：

```text
ml/weights/avid_rgb_single_y11s_320.pt   (≈19MB)
ml/weights/avid_ir_single_y11s_320.pt    (≈19MB)
ml/weights/oafa_lite_ep1.pt              (≈93MB)
```

其他权重（`rgb_yolo11s_960.pt`、`ir_yolo11s_640.pt`、`oafa_lite_uavcb.pt`）**不在发布镜像里**；
当前界面只使用 AVID 320 + OAFA ep1，UAV-CB OAFA 尚未接入设置页，无需随包发布。
如果以后要启用，可在 `docker-compose.release.yml` 的 `api.volumes` 加只读挂载，或用新的 release 构建。

## 5. 构建并推送到 GHCR（发布前最后一步）

```powershell
# 登录（需要 write:packages；不要提交 token）
echo $env:GH_TOKEN | docker login ghcr.io -u SusanSoucia --password-stdin

# 构建 GPU 版并推送（脚本内含 backend release target + web 镜像）
.\scripts\build-release.cmd -Version v1.0.0 -Registry ghcr.io/susansoucia -Push
```

推送后：

- `ghcr.io/susansoucia/rgb-t-api:v1.0.0`
- `ghcr.io/susansoucia/rgb-t-web:v1.0.0`

在 GitHub 仓库 **Packages** 里确认包可见性（public/private）与权限；首次 push 后可能需手动设为 public 或给部署者授权。
然后：

```bash
git tag -a v1.0.0 -m "RGB-T UAV Alert System v1.0.0"
git push origin v1.0.0
```

在 GitHub → Releases → Draft a release：

- 选择 tag `v1.0.0`；
- 附件：`docker-compose.release.yml`、`.env.release.example`（可选：release notes、离线包）；
- 正文写清：镜像、必须修改的密码、端口、GPU 要求、OAFA/结果级默认、已知限制（见 §9）。

用户侧启动（镜像已在 GHCR）：

```bash
cp .env.release.example .env.release
# 至少修改 SECRET_KEY / POSTGRES_PASSWORD / SEED_ADMIN_PASSWORD
docker compose -f docker-compose.release.yml --env-file .env.release up -d
```

> 当前这一步“推送 GHCR / 创建 GitHub Release”**尚未执行**；需要账号 token 与仓库权限。

## 6. 升级 / 迁移

1. 备份（见 §7）；
2. 修改 `.env.release` 中 `API_IMAGE` / `WEB_IMAGE` 到新 tag；
3. `docker compose -f docker-compose.release.yml --env-file .env.release up -d`；
4. API entrypoint 会自动 `alembic upgrade head`；
5. 观察 `docker compose ... logs -f api` 和 `/health/db`。

回滚：image tag 改回旧版 + `up -d`；**若新版本已执行破坏性迁移，需同时恢复数据库备份**，不能只回滚镜像。

## 7. 数据、备份、重置

命名卷（项目 `uav-alert-release`）：

- `uav-alert-release_pgdata`：PostgreSQL 数据；
- `uav-alert-release_uploads`：上传视频/图片、快照、渲染输出、`settings/advanced.json`。

```bash
# 看日志
docker compose -f docker-compose.release.yml --env-file .env.release logs -f api

# 停止（保留数据）
docker compose -f docker-compose.release.yml --env-file .env.release down

# 彻底重置（会删库、删上传！）
docker compose -f docker-compose.release.yml --env-file .env.release down -v
```

备份（Windows PowerShell 示例）：

```powershell
# 数据库
docker compose -f docker-compose.release.yml --env-file .env.release exec -T db pg_dump -U uav uav > backup-db.sql
# 上传卷
docker run --rm -v uav-alert-release_uploads:/data -v ${PWD}:/backup alpine tar czf /backup/uploads-backup.tar.gz -C /data .
```

恢复时注意 PostgreSQL 版本一致（16-alpine）；`uploads` 卷解压回 `/data`。

## 8. 端口 / 前端 API 地址

主前端 [frontend/app/config.js](../frontend/app/config.js) 默认 `apiPort: 17800`，`common.js` 支持：

```js
localStorage.setItem('apiBase', 'http://<host>:<port>');
location.reload();
```

- 单机默认端口：无需改；
- 远程/改端口：在部署说明里让用户设置 `apiBase`，或后续把 `apiBase` 做成构建/运行时注入；
- 反向代理：需同时代理 `/api` 与 `/ws`（WebSocket），并保留 `17880` 页面入口。

## 9. 已知限制（Release notes 里建议写明）

- 当前模型域：AVID 320 RGB/IR + OAFA-lite ep1；UAV-CB OAFA 仅本地实验，未接入；
- 特征级当前为 AVID 默认：`FUSION_ENGINE=feature`；可切 `result`；
- 需要 NVIDIA GPU 才能满足视频实时推理；CPU 可用但慢；
- 图像/视频编码：视频需 H.264（见 `docs/frontend.md`）；
- 未验证跨机器/公网安全加固（HTTPS、反向代理、限流、备份策略由部署方负责）；
- 模型权重、AVID/UAV-CB 数据与第三方素材的再分发许可需发布方确认；本仓库 release 镜像包含上述 3 个权重；
- 首次管理员密码由部署者设置/脚本生成；请勿使用示例占位值；
- 管理员高级设置中 `fusion_engine` 可在 `result` / `feature` 间切换并持久化到上传卷。

## 10. 验收清单

- [ ] 全新 `uav-alert-release_pgdata`：启动日志出现 `alembic upgrade head` 成功、`seed_admin` 成功；
- [ ] `/health` 200；`/health/db` `db: ok`；
- [ ] 17880 登录成功（管理员/注册）；
- [ ] 上传带 IR 样例 → 创建任务 → 正常完成 → 播放/报警/轨迹/进度条正常；
- [ ] `FUSION_ENGINE=feature` 能跑；高级设置切 `result` 保存后判断与任务正常；
- [ ] `down` 再 `up` 后任务/报警/设置仍在；
- [ ] `docker compose ... down -v` 后重新 `up` 可全新初始化；
- [ ] 无源码 bind mount、无 `--reload`、无本地 `.env` 泄漏；
- [ ] 重新 `docker image inspect` 确认 API 镜像含 `ml/weights` 三权重。

## 11. 离线包（可选）

给无外网答辩/演示机器：

```bash
# 有网机器
docker save -o rgb-t-api.tar ghcr.io/susansoucia/rgb-t-api:v1.0.0
docker save -o rgb-t-web.tar ghcr.io/susansoucia/rgb-t-web:v1.0.0
docker save -o postgres16.tar postgres:16-alpine
# 离线包：compose + env 示例 + 启动脚本 + 三个镜像 tar + docs/release-guide.md
```

目标机器：

```bash
docker load -i rgb-t-api.tar
docker load -i rgb-t-web.tar
docker load -i postgres16.tar
cp .env.release.example .env.release   # 改密钥/密码
docker compose -f docker-compose.release.yml --env-file .env.release up -d
```

> 镜像 tar 很大（API GPU 镜像约 12GB 级，取决于 torch/CUDA 缓存），仅在确实不能联网时使用。

## 12. 登不进去 / 占位密码排查

1. **不要直接把 `.env.release.example` 复制成 `.env.release` 就启动**；示例里的
   `SECRET_KEY`、`POSTGRES_PASSWORD`、`SEED_ADMIN_PASSWORD` 都是 `change-me-*` 占位值。
2. `start-release.ps1` / `.sh` 现在会检测 `change-me-` 并拒绝启动；`entrypoint.release.sh` 也会拒绝
   `SEED_ADMIN_PASSWORD` / `SECRET_KEY` 的占位值。
3. 正确做法（推荐）：删除 `.env.release`，重新运行 `start-release`，让脚本自动生成随机值并打印密码：

   ```powershell
   Remove-Item .env.release
   .\scripts\start-release.cmd -ApiImage rgb-t-api:release-local -WebImage rgb-t-web:release-local
   ```

4. 如果已经用占位值成功初始化过数据库：**只改 `.env.release` 不会改已有管理员密码**
   （`seed_admin` 幂等，用户已存在直接 skip）。需要重置初始管理员/数据时：

   ```powershell
   docker compose -f docker-compose.release.yml --env-file .env.release down -v
   # 删除或修正 .env.release 后重新 up
   ```

   `down -v` 会清空 release 的数据库与上传卷；不要在有数据时随手执行。
5. 登录仍然失败时，先看 API 日志确认 401 是否对应 `/api/auth/login`：
   `docker compose -f docker-compose.release.yml --env-file .env.release logs -f api`。
   注意管理员密码只在**首次创建**时由 `SEED_ADMIN_PASSWORD` 决定；改了 `.env.release` 但用户已存在时不会生效。

## 12.1 GHCR 包可见性（首次发布必看）

GitHub REST API **没有修改 container package 可见性的 endpoint**（PATCH 返回 404）。两个镜像推送后默认是 **private**，需要在网页手动设为 Public：

- <https://github.com/users/SusanSoucia/packages/container/rgb-t-api/settings>
- <https://github.com/users/SusanSoucia/packages/container/rgb-t-web/settings>

> 注意：包主页 URL 是 `/packages/container/package/<name>`，但 **settings 页不带 `/package/`**；
> 也可以在包主页右侧点 **Package settings** 进入。必须用有包管理权限的账号（`SusanSoucia`）登录。

进入每个页面的 **Danger Zone → Change package visibility → Public**。之后匿名 `docker manifest inspect ghcr.io/susansoucia/rgb-t-api:v1.0.0` 才能成功。
（若保持 private，部署者必须先 `docker login ghcr.io` 且拥有 read:packages 权限。）

## 13. 本次落地验证记录

见 `docs/frontend-fix-log-2026-12-27.md` 对应记录或 `docs/project-structure.md`；本地验收入口在 `scripts/start-release.ps1`。
当前状态：**release 文件与正式 API/Web 镜像已从零构建并验收（见 `docs/release-verification-2026-12-29.md`）；GHCR 推送与 GitHub Release 待有权限的账号执行 `build-release -Push` + 创建 Release。**

> **2026-12-29 19:3x 更新**：GHCR 镜像已推送并设为 Public（匿名 manifest 200）；GitHub Release 已发布：
> <https://github.com/SusanSoucia/RGB-T/releases/tag/v1.0.0>。
