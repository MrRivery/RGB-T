# Release 本地验收记录（2026-12-29）

## 结论

Release 编排、API 发布镜像、Web 发布镜像、自动迁移/建管理员、上传检测链路均已在**全新 release 卷**上跑通。
本地验收后已清理 release 测试容器/卷，并把开发版 `uav-api` / `uav-web` 恢复，**没有动开发数据库**。

> 尚未执行：推 GHCR、创建 GitHub Release（需要账号 token / 发布权限）；步骤见 `release-guide.md` §5。

## 环境

- Windows + Docker Desktop 29.9.3；NVIDIA GPU 透传
- 镜像：
  - `rgb-t-api:release-local`（13.5GB，本地快速验收镜像：复用已构建的 dev 基础镜像中的同一套 torch 2.14.1+cu126 / ultralytics 8.4.216 依赖；包含 `backend/`、`ml/`、entrypoint、仅 3 个发布权重）
  - `rgb-t-web:release-local`（219MB，`python:3.11-slim` + `frontend/app`）
  - `rgb-t-api:release-test`（12.96GB，**从零完整构建**的 `docker/backend.Dockerfile --target release`；image id `77795429ac15...`；仅 3 个发布权重）
  - `rgb-t-web:release-test`（219MB，从零构建的 `docker/web.release.Dockerfile`）
- API 镜像内权重（130MB）：

```text
avid_ir_single_y11s_320.pt    19M
avid_rgb_single_y11s_320.pt   19M
oafa_lite_ep1.pt              93M
```

- 运行用户 `appuser`（uid 10001）；`/data/uploads` 属主 `appuser`；entrypoint 可执行。
- `.dockerignore` 已改为 `**/*.pt` 并只放行上述 3 个文件（此前 `*.pt` 只匹配上下文根，会误把 `ml/weights/` 全部带进镜像）；用于验收的本地镜像已按新规则重建为仅 3 个权重。

## 验收步骤与结果

### 1. 全新 release 栈启动

```powershell
# 先停开发版 API/Web（db 保留；开发数据不动）
docker compose -f docker-compose.yml stop api web
# 启动 release（独立项目 uav-alert-release）
cmd /c "scripts\start-release.cmd -ApiImage rgb-t-api:release-local -WebImage rgb-t-web:release-local"
```

结果：

| 服务 | 镜像 | 状态 |
|---|---|---|
| `uav-alert-release-db-1` | `postgres:16-alpine` | healthy |
| `uav-alert-release-api-1` | `rgb-t-api:release-local` | healthy（17800→8000） |
| `uav-alert-release-web-1` | `rgb-t-web:release-local` | Up（17880→5173） |

首次启动日志：

```text
[release] applying database migrations...
Running upgrade  -> c06ea606ac99, init schema
...（5 个迁移全部执行）
[release] ensuring initial admin...
[ok] 已创建管理员 id=1 username=admin
[release] starting API on :8000 (single worker)...
[info] 推理后端 = ultralytics
[info] 后台检测线程数 = 1
[info] 检测模型预热完成
Application startup complete.
```

### 2. 健康检查与页面

```text
GET /health       -> 200 {"status":"ok","service":"uav-alert-api"}
GET /health/db    -> 200 {"db":"ok","version":"PostgreSQL 16.16 ...","public_tables":8,"detector_backend":"ultralytics"}
GET /login.html   -> 200（17880，release web 镜像）
```

浏览器登录页截图确认样式/静态资源正常。

### 3. 管理员登录与高级设置

- `POST /api/auth/login`（admin / 验收环境随机/测试密码）→ 返回 token；
- `GET /api/auth/me` → `username=admin role=admin`；
- `GET /api/settings/advanced`：
  - 当前引擎 `feature`，默认 `feature`；
  - `feature_level.available=true`，`weights_found` 包含 OAFA ep1 + AVID RGB/IR 320；
  - result 引擎在 options 中 `available=true`。

### 4. 上传 + 特征级检测（真实模型）

把开发库 task 207 使用的 AVID 成对样例（`DRONE_086196_000001-000312_rgb.mp4` + `_ir.mp4`）上传到 release 空库：

```text
media id=1, has_ir=True, 273 帧
task id=1, requested_mode=fusion
final: status=succeeded, actual_mode=fusion, processed=273
elapsed=10853 ms, inference=9191 ms
decision_reason: 用户手动指定模式；融合引擎：OAFA-lite 特征级
```

验证：

- `detections` 274 条，首条 `frame=0 class=drone score=0.7056`，说明模型与特征级融合链路真实生效；
- 本次样例新建库里**没有画警戒区域**，所以 `alerts=0`（不是检测/告警链路错误）；
- task 1 完成后 `frame_results` / detections / media 落库正常。

### 5. 数据库/schema smoke

```text
docker compose ... exec -T api python -m app.scripts.smoke_test
成功：user/media/task/detection/frame/region/alert 全部写入并回滚
外键、JSONB 路径查询、枚举、timestamptz、帧序列、关系均正常
```

### 6. 重启持久化

```powershell
docker compose ... down          # 保留卷
cmd /c "scripts\start-release.cmd ..."
```

结果：

```text
health=ok
login after restart: ok
persisted media=1 task1=succeeded frames=273
api Up (healthy); db Up (healthy); web Up
```

- 第二次启动 entrypoint 再次执行迁移（无新迁移）/`seed_admin`（已存在跳过），不会重复建管理员；
- 数据卷（`uav-alert-release_pgdata`、`uav-alert-release_uploads`）保留正常。

### 7. 清理与恢复开发环境

```powershell
docker compose ... down -v      # 删除 release 测试卷
docker compose -f docker-compose.yml start api web
```

结果：release 测试容器/卷已清理；`uav-api`、`uav-web`、`uav-db` 全部恢复，开发健康检查 200；开发数据未受影响。

### 8. 首次自动生成 `.env.release`

单独清空 `.env.release` 后执行 `start-release.cmd`：

```text
[release] generated .env.release with random secrets.
[release] admin username: admin
[release] admin password: 9f6d...   <-- 自动随机并打印
```

验证生成了随机 `SECRET_KEY` / `POSTGRES_PASSWORD` / `SEED_ADMIN_PASSWORD`；验收结束后已删除测试用的 `.env.release`（该文件被 `.gitignore` 忽略，不提交），下次 `start-release` 会重新生成随机密钥和管理员密码。

## 待执行 / 注意事项

- [ ] 推送 GHCR：`scripts\build-release.cmd -Version v1.0.0 -Registry ghcr.io/susansoucia -Push`（需要 `GH_TOKEN`，且包可见性/权限按账号设置）；
- [ ] 在 GitHub 选择 tag `v1.0.0` 创建 Release，附 `docker-compose.release.yml`、`.env.release.example`；
- [ ] 若要发布公开镜像，确认模型权重/数据的再分发许可；
- [x] 从零构建 `docker/backend.Dockerfile --target release` 已完成（`rgb-t-api:release-test`，12.96GB）：构建日志 `#17 DONE`；镜像内仅 3 个发布权重、`appuser`、entrypoint 可执行；已把 release 栈切换到该镜像，启动日志显示迁移/seed 幂等、`[info] 检测模型预热完成`、health 200、login 200、web 200；
- [ ] 本地验收镜像为 `release-local`，未作为正式 release 镜像打 GHCR tag；正式发布用 `build-release` 重建后 tag 会覆盖。
- [ ] 本机为单机默认端口验收；远程/反代、HTTPS、限流与备份恢复需按 `release-guide.md` 执行。

## 追加：占位密码导致登录失败的修复（2026-12-29 15:1x）

本地试用时出现“终端拿到的密码登录 401”。排查结果：

- 当时 `.env.release` 仍是 `.env.release.example` 的原样内容（`SECRET_KEY` / `POSTGRES_PASSWORD` /
  `SEED_ADMIN_PASSWORD` 都是 `change-me-*`），并非 start-release 自动生成的随机值；
- API 日志显示 `/api/auth/login` 多次 401；release 数据库 media=0/tasks=0/alerts=0，只有初始管理员；
- 用环境里实际生效的占位密码可以登录，说明是“用了另一份密码”，不是认证逻辑问题。

修复：

- `start-release.ps1` / `.sh` 增加 `change-me-` 占位值检测并拒绝启动；
- `entrypoint.release.sh` 拒绝占位 `SEED_ADMIN_PASSWORD` / `SECRET_KEY`；
- 释放 release 测试卷（仅 1 个初始管理员、无媒体/任务/告警）后用**非占位随机值**重新初始化；
- 本地 release 现运行在 17800/17880，管理员 `admin` / 本地临时密码（`.env.release`，仅本机试用；正式发布前更换）。

## 提交与远端

- 代码提交：`6fc5789 chore(release): add one-command Docker release stack and guided deployment`
- 已推送到 `origin/snapshot/2026-12-29`；`snapshot/2026-12-29` 远端 HEAD 与该提交一致。
- 本地镜像：`rgb-t-api:release-local`、`rgb-t-web:release-local`（验收用；不是 GHCR 正式镜像）。

## 追加：正式 release 镜像从零构建完成（2026-12-29 16:18）

```text
rgb-t-api:release-test  12.96GB  image id sha256:77795429ac1577466ef153d45b64e20ea7233d59a13f9d04d8dbf365277e3cbc
rgb-t-web:release-test  219MB
```

- 命令：`docker build -f docker/backend.Dockerfile --target release --build-arg TORCH_INDEX=cu126 -t rgb-t-api:release-test .`（从零构建；torch/cu126 + NVIDIA wheels + ultralytics）；
- 镜像内 `/app/ml/weights` 只有 `avid_rgb_single_y11s_320.pt`、`avid_ir_single_y11s_320.pt`、`oafa_lite_ep1.pt`（共 130MB）；
- `id=10001(appuser)`，`/data/uploads` 属主 appuser，entrypoint 可执行；
- release 栈已切换到 `release-test` 镜像，保留原 release 数据卷；`docker logs` 确认：
  - entrypoint 迁移/seed 幂等（admin 已存在 → skip）；
  - `[info] 检测模型预热完成`；
  - `GET /health` 200、`POST /api/auth/login` 200、web `login.html` 200；
- 当前 release 运行（17800/17880）对应正式从零构建镜像；开发版 api/web 仍保持停止状态。

## 推送 GHCR / GitHub Release 状态（2026-12-29 18:5x）

- `v1.0.0` 镜像已推送到 GHCR：
  - `ghcr.io/susansoucia/rgb-t-api:v1.0.0`（digest `sha256:77795429ac1577466ef153d45b64e20ea7233d59a13f9d04d8dbf365277e3cbc`）
  - `ghcr.io/susansoucia/rgb-t-web:v1.0.0`（digest `sha256:2c121cffb970afab146a4206271d9f13276a5daa8c66dc9cbabcdb6a4676e8fd`）
- git tag `v1.0.0` 已创建并推送，指向 `main` 的 `fe1a9bd`；
- GitHub Release 已创建为 **draft**（id `502238185`），附件：
  - `rgb-t-v1.0.0-release-assets.zip`（推荐；保留 `.env.release.example` 文件名）
  - `docker-compose.release.yml`、`.env.release.example` 对应 zip、各启动/构建脚本、发布指南/notes/验收记录、`SHA256SUMS.txt`
- **待用户完成**：把 `rgb-t-api` 与 `rgb-t-web` 两个 GHCR package 在 GitHub Package settings 里设为 Public。
  GitHub Packages REST API 没有修改容器包可见性的 endpoint（PATCH 404），只能网页操作；
  当前两个包是 private，匿名 `manifests/v1.0.0` 返回 401；设为 Public 后再 publish draft release。

### 发布完成（2026-12-29 19:3x）

- 两个 GHCR package 已由用户设为 **Public**；匿名 GHCR manifest 验证通过：
  - `rgb-t-api` → 200（856B manifest list）
  - `rgb-t-web` → 200（856B manifest list）
- GitHub Release 已正式发布（非 draft / 非 prerelease），14 个附件：
  - <https://github.com/SusanSoucia/RGB-T/releases/tag/v1.0.0>
- Release 关联 tag：`v1.0.0`；发布时 GitHub 自动产生的临时 `untagged-*` tag 已删除；
- 仓库为 public；release 附件含 `rgb-t-v1.0.0-release-assets.zip`（推荐下载）及校验和。
- 最终可复制给用户的使用方式：下载 zip → 解压 → 复制 `.env.release.example` 为 `.env.release` → 改密钥/密码 → `docker compose -f docker-compose.release.yml --env-file .env.release up -d`。

## 追加：根目录一键启动器（2026-12-29 20:xx）

按用户选择实现“第一种”：zip 根目录 `start.cmd` + `使用说明.txt`，并增强启动器：

- `start.cmd` → `scripts/start-release.ps1`（绕过 PowerShell 执行策略；双击失败/成功窗口会 pause，方便抄管理员密码）；
- 启动前 preflight：Docker daemon、Docker Compose v2、NVIDIA GPU（`nvidia-smi`）、17800/17880 端口；
- 首次自动生成 `.env.release`（随机密钥/数据库密码/管理员密码），打印管理员密码；
- 启动后轮询 `http://localhost:<API_PORT>/health` 最多 150s，READY 后自动打开浏览器；
- 已运行时再次双击只打印地址并打开页面（幂等）；
- 新增 `stop.cmd`（`docker compose down`，保留数据卷）；`使用说明.txt` 列出前提、双击步骤、停止/重启、常见问题。

本地验收：

```text
cmd /c "start.cmd -NoBrowser"
  [release] Docker daemon: OK
  [release] Docker Compose version v5.7.0
  [release] NVIDIA GPU detected; ...
  [release] starting containers...
  [release] waiting for API health...
  [release] READY
   Web: http://localhost:17880

再次 start.cmd -NoBrowser:
  [release] release is already running. ...

stop.cmd nopause: release 容器/网络移除，数据卷保留；
随后 start.cmd -NoBrowser 再次 READY；
GET /health 200；POST /api/auth/login 200（admin/Release2026）。
```

> 本次更新只改 zip 附件/启动脚本/文档；GHCR 镜像、`v1.0.0` tag 不变。zip 和 Release 附件已更新。
