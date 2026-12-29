# v1.0.0 — 反无人机检测与预警系统

发布日期：2026-12-29  
Release tag：`v1.0.0`  
仓库：<https://github.com/SusanSoucia/RGB-T>

首个可部署版本：Docker Compose 一键拉起 PostgreSQL + API + 主前端，自动迁移、自动初始化管理员，内置当前 AVID 320 检测/融合权重。

## 亮点

- **检测**：AVID 域 YOLO11s 320 RGB/IR 单人模态权重；`auto` 自适应选模态（RGB / IR / fusion）。
- **融合**：
  - 结果级框融合：弱对齐匹配 + OR 分数 + RGB 几何锚定 + 后 NMS；
  - 特征级 OAFA-lite：双流 P3/P4/P5 偏移对齐 + 残差融合，融合后复用 RGB 检测头（默认 `FUSION_ENGINE=feature`，可在高级设置切回 result）。
- **视频分析**：轨迹跟踪、motion 门控、ghost 去重、区域侵入、告警归并/确认。
- **前端**：
  - 上传/画框、单页首页、任务列表、检测详情播放器、报警画廊；
  - 任务页进度条采用 Plyr Clean 风格（按钮/侧边帧滑块同步），报警帧按连续区间合并为红色区间带；
  - 报警卡片轨迹分布图、Twemoji 图钉、Phosphor 返回箭头；
  - 管理员高级设置（36 项参数 + 融合引擎切换 + 引擎状态）。
- **发布**：
  - release compose 独立项目 `uav-alert-release`，不挂源码、不 `--reload`；
  - zip 根目录 **`start.cmd`** 一键启动：Docker/Compose/GPU/端口 preflight、首次自动生成随机密钥与管理员密码、等待健康检查、自动打开浏览器；`stop.cmd` 一键停止；
  - API 入口自动 `alembic upgrade head` → `seed_admin` → 单 worker uvicorn；
  - 数据落命名卷 `uav-alert-release_pgdata` / `uav-alert-release_uploads`；
  - 首次启动脚本自动生成随机密钥与管理员密码；
  - 可选离线镜像包。

## 交付物

- GitHub Packages / GHCR：
  - `ghcr.io/susansoucia/rgb-t-api:v1.0.0`（GPU，含 AVID RGB/IR 320 + OAFA-lite ep1）
  - `ghcr.io/susansoucia/rgb-t-web:v1.0.0`
- Release 附件：
  - `rgb-t-v1.0.0-release-assets.zip`（推荐；解压后双击根目录 `start.cmd`，详见 `使用说明.txt`）
  - 根目录 `start.cmd` / `stop.cmd` / `使用说明.txt` / `README-RELEASE.md`
  - `docker-compose.release.yml`
  - `.env.release.example`
  - `scripts/start-release.cmd` / `start-release.ps1` / `start-release.sh`
  - `scripts/build-release.cmd` / `build-release.ps1` / `build-release.sh`
  - `docs/release-guide.md`
  - 如提供离线包：`rgb-t-release-v1.0.0/`（含三个镜像 tar + 校验和）

## 快速开始（有 GHCR 镜像）

```powershell
# 在有 Docker + NVIDIA GPU 的机器上
Copy-Item .env.release.example .env.release
# 编辑 .env.release：至少改 SECRET_KEY / POSTGRES_PASSWORD / SEED_ADMIN_PASSWORD
docker compose -f docker-compose.release.yml --env-file .env.release up -d
```

或：

```powershell
.\scripts\start-release.cmd -ApiImage ghcr.io/susansoucia/rgb-t-api:v1.0.0 -WebImage ghcr.io/susansoucia/rgb-t-web:v1.0.0
```

访问：

- Web：<http://localhost:17880>
- API 文档：<http://localhost:17800/docs>
- 健康检查：<http://localhost:17800/health>、<http://localhost:17800/health/db>

首次启动会用 `.env.release` 的 `SEED_ADMIN_USERNAME` / `SEED_ADMIN_PASSWORD` 创建管理员；只在用户不存在时创建。

## 系统要求

- Docker Engine / Docker Desktop（本机验收：Docker 29.9.3）
- NVIDIA GPU + Docker GPU 透传（`DETECT_DEVICE=0`、`DETECT_HALF=true`）
- 默认端口 17800 / 17880 可用；PostgreSQL 仅容器网络
- 无 GPU 时：`DETECT_DEVICE=cpu`、`DETECT_HALF=false`，仅建议功能验证

## 验证状态

- 本地全新 release 卷验收通过：5 个迁移、自动管理员、login、真实 OAFA-lite 273 帧检测、schema smoke、重启持久化；
- 详细记录：[`docs/release-verification-2026-12-29.md`](release-verification-2026-12-29.md)
- 使用/发布/升级/备份/排障：[`docs/release-guide.md`](release-guide.md)

## 已知限制

- 模型域为 AVID 320；UAV-CB OAFA-lite 仅本地实验，尚未接入设置页；
- 特征级默认 `feature`，结果级可在管理员高级设置切换；`result` 为代码默认回退；
- 视频需 H.264 编码；图片/视频支持范围见 `docs/frontend.md`；
- 未包含 HTTPS/反代/限流/公网加固，生产部署由部署方负责；
- 发布包内模型权重/第三方素材的再分发许可需发布方确认；
- 首次管理员密码只在初始化时生效；修改 `.env.release` 后若用户已存在，需要重置卷或改密流程；
- 当前离线环境依赖镜像 tar 体积较大（GPU API 镜像约 13GB）。

## 发布检查清单

- [ ] CI/构建机执行 `build-release` 从零构建成功；
- [ ] GHCR 两个镜像已推送并按预期可见；
- [ ] 生成并核对 SHA256（镜像 tar/附件）；
- [ ] 全新机器按 Release 说明启动、登录、上传、检测、切 result、重启验证；
- [ ] GitHub Release 附上 compose/env/scripts/docs；离线包提供下载链接与校验和。
