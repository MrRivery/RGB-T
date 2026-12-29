# 项目结构（2026-12-29 整理）

> 一句话：`backend/` 提供 FastAPI 检测/告警服务，`frontend/app/` 是主前端，`ml/` 放模型与推理/训练脚本，`data/uploads/` 是运行时数据，`docs/` 是契约/实验/选型文档。

## 1. 总览

```text
uav-alert-system/
├── README.md                 项目总说明（部分章节仍保留 11 月项目背景口径）
├── docker-compose.yml        db + api + web（可选 profile）；GPU 设备与 tracker/融合配置
├── docker-compose.release.yml 发布编排：独立项目名 uav-alert-release；无源码挂载/无 reload；自动迁移+seed
├── .env / .env.example       本地环境 / 模板（.env 不进 git）
├── .env.release.example      Release 环境模板（真实 .env.release 被忽略，由 start-release 自动生成）
├── .gitignore                忽略 .env、data/uploads、*.pt 等
│
├── backend/                  FastAPI 后端（Python 3.11）
│   ├── alembic/              DB 迁移（versions/ 下 5 个迁移）
│   ├── alembic.ini
│   ├── requirements.txt
│   ├── app/
│   │   ├── main.py           FastAPI app、lifespan（加载高级设置/预热/任务恢复）、静态前端挂载
│   │   ├── api/              HTTP 路由（auth/media/regions/tasks/alerts/settings/ws）
│   │   ├── core/             配置、JWT、鉴权依赖、统一错误
│   │   ├── db/               SQLAlchemy Base/session
│   │   ├── models/           ORM：User/Media/Region/DetectTask/Detection/FrameResult/Alert
│   │   ├── schemas/          Pydantic 请求/响应
│   │   ├── services/         ★ 业务核心（见 §2）
│   │   ├── scripts/          seed/smoke/e2e/实验回放/评测脚本
│   │   └── assets/fonts/     MapleMono 字体（导出视频/画框用）
│   └── tests/                unittest（50 个）：tracker/fusion/selector/frames/settings 等
│
├── frontend/
│   ├── app/                  ★ 主前端（多页，无构建；宿主 17880）
│   │   ├── *.html            8 个页面（见 §3）
│   │   ├── common.js         鉴权/请求/toast/顶栏/blob/格式化
│   │   ├── config.js         API_BASE
│   │   ├── style.css         全站样式（含播放器/轨迹/设置/进度条）
│   │   ├── pages/*.js        每页脚本
│   │   ├── assets/           背景、图钉、返回箭头、图标等
│   │   └── fonts/            MapleMono
│   └── mvp/                  早期 MVP 控制台（/ui；保留）
│
├── ml/                       算法/模型侧（独立于 Web）
│   ├── infer.py              单模态推理统一接口（UAVDetector / Box）
│   ├── oafa_lite.py          OAFA-lite 特征级融合模型 + 推理适配器
│   ├── oafa_uavcb_prepare.py UAV-CB → 960×544 成对数据准备
│   ├── oafa_uavcb_train.py   UAV-CB OAFA-lite 训练
│   ├── oafa_uavcb_eval.py    UAV-CB val/test 评测
│   ├── train.py / evaluate.py / check_env.py
│   ├── datasets/             数据集检查/YOLO 转换脚本
│   └── weights/              模型权重（*.pt 被 gitignore，见 §4）
│
├── data/                     运行时数据（.gitignore）
│   └── uploads/              media/ frames/ renders/ settings/ bench/ demo/ uavcb/ uavcb_split/
│
├── docs/                     文档（见 §5；release 见 release-guide.md）
├── docker/                   backend/ml/web Dockerfile；web.release.Dockerfile；entrypoint.release.sh
├── scripts/                  环境辅助脚本 + build-release / start-release（.ps1 / .sh）
└── dist/                     旧离线镜像包（uav-images-20261120.tar.gz；非运行依赖）
```

> 清理：`backend/frontend/`、`backend/ml/` 是已经空掉的旧占位目录，已移除。`frontend/mvp/` 仍保留为早期控制台，不再作为主前端。

## 2. 后端分层与主链路

依赖方向：`api → services → models/schemas/core`，services 不 import api。

```text
HTTP / WS
  → app/api/tasks.py           创建/重试/取消/查询任务、frames、detections、render
  → app/services/runner.py     线程池队列（单 worker，串行）
  → app/services/pipeline.py   run_task：一次检测的完整编排
       ├─ frames.py            视频/图片取帧（stride、seek、front frame）
       ├─ selector.py          auto 自适应模态（rgb/ir/fusion + 分段反馈）
       ├─ detector.py          结果级单模态检测 / 检测器缓存
       ├─ fusion.py            结果级框融合（弱对齐匹配 + OR + RGB 几何 + NMS）
       ├─ feature_detector.py  OAFA-lite 特征级融合适配（懒加载）
       ├─ tracker.py           SimpleTracker + ghost 去重 + motion 门控
       ├─ intrusion.py         框中心 vs 多边形区域
       ├─ frame_state.py       逐帧 state JSON
       ├─ render.py            标注视频导出
       └─ storage.py / events.py   文件与 WS 事件
```

| 服务 | 职责 |
|---|---|
| `pipeline.py` | 串联整个检测流程、写 DB、WS 推送；result/feature 引擎在此分叉 |
| `selector.py` | auto 模式选择 + 分段置信度反馈；阈值来自 `selector_*` |
| `detector.py` | stub/ultralytics 检测器；结果级两路 + 缓存 |
| `fusion.py` | **结果级融合**：匹配/OR/几何/post-NMS/输出阈值 |
| `feature_detector.py` + `ml/oafa_lite.py` | **OAFA-lite 特征级融合**：双流特征 + 对齐 + 残差 + RGB head |
| `tracker.py` | 轨迹、motion、ghost 去重、tentative/static/confirmed |
| `intrusion.py` | 点在多边形内（矩形当 4 点多边形） |
| `advanced_settings.py` | 管理员高级设置注册表/校验/JSON 持久化/引擎状态 |
| `frames.py` / `frame_state.py` | 取帧、帧状态统计 |
| `runner.py` / `recovery.py` / `task_reset.py` | 异步执行、重启恢复、重试清理 |
| `render.py` / `storage.py` | 标注视频导出、上传/快照文件路径 |

### 2.1 API 路由

```text
/api/auth       登录/注册/登出/me
/api/media      上传、列表、图片/video/帧/海报、删除
/api/regions    按媒体查询/增删改
/api/detect-tasks  创建/列表/详情/重试/取消/删除/frames/detections/render
/api/alerts     列表/确认/导出
/api/settings   管理员高级设置（GET/PUT advanced）
/api/ws         /ws/tasks/{task_id}
```

### 2.2 当前运行配置（重要）

- 结果级融合（默认代码配置）与 OAFA-lite 特征级融合（`fusion_engine=feature`）均可用；
- `data/uploads/settings/advanced.json` 当前保存的是 `fusion_engine=feature`（API 重启会加载）；
- 权重与模型清单见 `docs/model-inventory-2026-12-24.md`、`docs/exp-oafa-lite-integration-2026-12-27.md`。

## 3. 前端页面

| 页面 | 脚本 | 职责 |
|---|---|---|
| `home.html` | `pages/home.js` | 单页：上传素材 + 报警画廊 + 检测任务列表 |
| `upload.html` | `pages/upload.js` | 独立上传页 + 画框 |
| `tasks.html` | `pages/tasks.js` | 检测任务列表（筛选/重试/删除） |
| `task.html` | `pages/task.js` | 检测详情：播放器、进度条、轨迹、报警区间、帧区间滑块、基本信息、采样依据 |
| `alerts.html` | `pages/alerts.js` | 报警画廊 |
| `settings.html` | `pages/settings.js` | 管理员高级设置（融合引擎 + 36 项参数） |
| `login.html` / `register.html` | `pages/login.js` / `register.js` | 登录/注册 |
| `index.html` | — | 入口跳转 |

公共资源：`common.js`（`api`/`requireAuth`/`mountTopbar`/toast/blob）、`config.js`、`style.css`、`assets/`、`fonts/`。
静态资源缓存版本：`v=20261229c`（改前端后需 bump 并 `Ctrl+F5`）。

## 4. 模型与权重

`ml/weights/` 本地存在（`*.pt` 被 `.gitignore` 忽略，不进 git）：

```text
avid_rgb_single_y11s_320.pt   当前 AVID 结果级 RGB 权重
avid_ir_single_y11s_320.pt    当前 AVID 结果级 IR 权重
oafa_lite_ep1.pt              AVID OAFA-lite 特征级 checkpoint（当前系统 feature 引擎）
oafa_lite_uavcb.pt            UAV-CB OAFA-lite frozen ep1（本地留存，尚未接入设置页）
rgb_yolo11s_960.pt            UAV-CB RGB 域权重
ir_yolo11s_640.pt             UAV-CB IR 域权重
```

- AVID 结果级：RGB+IR 检测 → `fusion.py`；OAFA-lite：`ml/oafa_lite.py`；
- UAV-CB OAFA 训练脚本/结果：`ml/oafa_uavcb_*.py`、`docs/exp-oafa-lite-uavcb-2026-12-27.md`；
- 模型/实验总表：`docs/model-inventory-2026-12-24.md`（第 7 节为 12-27 更新）。

## 5. 文档地图

| 分组 | 文档 |
|---|---|
| **先看** | `README.md`、`docs/project-structure.md`（本文）、`docs/architecture.md`（MVP 阶段背景，部分已过时）、`docs/api.md`、`docs/frontend.md` |
| 后端/数据 | `docs/database.md`、`docs/advanced-settings.md`、`docs/feature-predictive-roi-tracking.md` |
| 前端/UI 选型 | `docs/frontend-fix-log-2026-12-27.md`（最终修复归并）、`docs/trajectory-visualization-options-2026-12-27.md`、`docs/progress-bar-options-2026-12-29.md`、`docs/back-button-options-2026-12-27.html/.png` |
| 模型/实验 | `docs/model-inventory-2026-12-24.md`、`docs/avid-training-plan-2026-12-09.md`、`docs/exp-*.md`（AVID 单模态/融合/OAFA/UAV-CB/tracker/4050）、`docs/exp-oafa-lite-uavcb-*.json`、`docs/oafa-lite-uavcb-train-*.log` |
| 部署/运维 | `docs/docker-dev.md`、`docs/server-conda-env.md`、`docs/load-images.md`、`docs/engineering-*.md` |
| **发布** | `docs/release-guide.md`、`docs/release-verification-2026-12-29.md`、`docker-compose.release.yml`、`.env.release.example` |
| 历史/背景 | `docs/handover-*.md`、`docs/handoff-*.md`、`docs/demo-improvement-plan.md`、`docs/detection-survey.md`、`docs/training.md` |
| 素材/图 | `docs/back-button-candidates/`、`docs/*-options-*.png`、`docs/轨迹/进度条对比 HTML` |

## 6. 运行时数据（`data/uploads/`，不入 git）

```text
media/       上传的原始视频/图片（含 _ir 文件）
frames/      抽帧结果（按 media_id 分目录）
renders/     导出的标注视频缓存
settings/    advanced.json（管理员高级设置持久化）
bench/       实验缓存/评测产物（tracker 等）
demo/        演示视频
uavcb/       本地 UAV-CB 原始图+JSON（验证素材）
uavcb_split/ UAV-CB split 列表
```

## 7. 常见入口

- 启动：`docker compose up -d`（API 17800 + DB）；前端 17880；接口文档 `http://127.0.0.1:17800/docs`；
- 单测：`docker compose exec -T api python -m unittest discover -s tests -p "test_*.py"`（当前 50 个）；
- 管理员高级设置：`http://127.0.0.1:17880/settings.html`；
- 检测任务：`http://127.0.0.1:17880/tasks.html` / 任务详情 `task.html?id=<id>`。

## 8. 旧/遗留说明

- `frontend/mvp/`：早期控制台（`/ui`），保留但不作为主前端；
- `docs/architecture.md` 是 MVP 阶段（stub 检测器）写的，当前实现以 `pipeline.py`、`fusion.py`、`feature_detector.py` 与 `api.md` 为准；
- `dist/` 是 11 月离线镜像包，不参与运行；
- `backend/frontend/`、`backend/ml/` 空目录已清理；
- 历史文档中的旧权重/旧指标（如 0.8376 mAP50 单模态训练日志、AVID 旧 fusion）与当前统一验证口径不要混用，统一看 `model-inventory-2026-12-24.md`。

## 9. Release 入口

- 一键启动：`scripts/start-release.ps1`（Windows） / `scripts/start-release.sh`（POSIX）；首次自动生成 `.env.release` 并打印管理员密码；
- 构建：`scripts/build-release.ps1` / `.sh`（GPU 默认 `TORCH_INDEX=cu126`；`-Push` 推 GHCR）；
- 编排：[docker-compose.release.yml](../docker-compose.release.yml)；API 自动 `alembic upgrade head` + `seed_admin`，数据落 `uav-alert-release_pgdata` / `uav-alert-release_uploads`，不动开发项目 `uav-alert`；
- API 镜像含 AVID RGB/IR 320 + OAFA-lite ep1 权重；默认 `FUSION_ENGINE=feature`，可改 `result`；
- 完整步骤、GHCR 发布、升级/备份、离线包与已知限制见 [release-guide.md](release-guide.md)。
