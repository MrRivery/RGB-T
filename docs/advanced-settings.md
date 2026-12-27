# 高级设置页（管理员）与 OAFA-lite 特征级引擎（2026-12-27）

## 1. 当前状态

OAFA-lite 特征级融合已从服务器 `wcwz@10.246.3.3` 接入，和结果级融合并存：

```text
结果级融合（result-level）      已接入；当前默认（保留原行为）
特征级融合 · OAFA-lite（feature） 已接入；高级设置页可切换
```

- 默认 `FUSION_ENGINE=result`；在高级设置页切到特征级并保存后，**新任务/重跑任务**走 OAFA-lite；
- 特征级只在 pipeline 使用 `fusion` 模式时生效（显式 fusion，或 auto→fusion）；
- 结果级代码路径、tracker、区域侵入、告警归并、轨迹/告警表结构均保留；
- 若特征级权重缺失/初始化失败：安全回落到结果级，并在任务 `decision_evidence` 写入
  `fusion_engine=result` 与 `fusion_engine_fallback` 原因；
- 任务 `decision_evidence.fusion_engine` 记录实际使用的引擎（任务 207 为 `feature`）。

---

## 2. 页面入口

- 地址：`http://127.0.0.1:17880/settings.html`（`frontend/app/settings.html`）
- 仅 **admin** 可见/可保存：
  - 顶栏（首页静态导航 + 任务/报警/上传/设置页 topbar）对管理员显示“高级设置”；
  - 后端 `GET/PUT /api/settings/advanced` 使用 `require_admin`；非管理员 403。
- 缓存版本：`v=20261227y`；静态资源修改后按 `Ctrl+F5`。

---

## 3. 页面结构

### 3.1 引擎位

顶部同时展示：

| 引擎位 | 状态 | 行为 |
|---|---|---|
| 结果级融合 | 当前启用 / 可切换 | 保留现有框融合；默认引擎 |
| 特征级融合 · OAFA-lite | 当前启用 / 可切换 | 点击卡片切换；保存后生效；特征级只在 fusion 模式使用 |

- 特征级卡片显示“OAFA-lite · 双流特征级融合”，权重未就绪时才显示“未接入”；
- 卡片选中状态会立即更新（未保存时显示“有未保存修改”）；
- 引擎卡片只保留名称和状态，去掉了长描述、运行环境只读条、接入要求等说明性文字；环境信息在文档/API 中。

### 3.2 参数分组（36 项 + 引擎切换）

| 分组 | 数量 | 内容 |
|---|---:|---|
| 结果级融合 | 9 | 候选置信度、最小 IoU、最大中心距、最大尺寸比、距离权重、分数模式、框几何、后 NMS、boost |
| 自适应模态选择 | 11 | 采样帧数、亮度/对比度/清晰度阈值、IR 可用阈值、段长度、最短保持、低/高置信阈值、连续段数 |
| 轨迹与运动门控 | 11 | 启用开关、命中/丢失帧数、关联门限、最小运动、高置信直通、motion 模式、recent K、ghost 去重、tentative/static 分数缩放 |
| 告警与区域 | 3 | 告警归并时间窗、归并距离、区域边界是否算命中 |
| 检测基础 | 2 | 输出置信度阈值、检测器 NMS IoU |

- 额外 `fusion_engine` 通过引擎卡片切换，并随表单保存；
- 字段只保留标签、输入控件和单位；参数说明 + 默认值收进 hover `title`，不占页面空间；
- 修改后出现“已修改”和未保存数量；输入错误实时标红并显示校验提示；
- “恢复默认值”填回默认值（引擎恢复为 `result`），**不会自动保存**；
- 保存后原地刷新基线，不重载页面；移除页顶副标题、页脚说明和分组说明。

---

## 4. 后端行为

### 4.1 API

```http
GET /api/settings/advanced
PUT /api/settings/advanced
Content-Type: application/json

{"values": {"fusion_engine": "feature", "track_min_motion": 0.06}}
```

- `GET`：返回 `engine`（current/default/options/feature_level）、5 个参数分组、只读环境、运行中任务数、`updated_at`。
- `PUT`：校验并保存；`values` 可只传要改字段；`fusion_engine` 只接受 `result` / `feature`；
  特征级权重未就绪时切 feature 返回 `422 INVALID_SETTINGS`。
- 仅 admin；未知字段/范围错误/交叉约束错误 `422 INVALID_SETTINGS`。
- 有 `pending/running` 任务时 `409 TASKS_RUNNING`。
- 交叉约束：
  - `selector_conf_threshold ≤ selector_conf_high`；
  - `fusion_candidate_confidence ≤ default_confidence`。

### 4.2 持久化

- 文件：`data/uploads/settings/advanced.json`；
- 内容包含 `updated_at`、`updated_by`、完整 `values`（含 `fusion_engine`）；
- API 启动时 `load_saved_settings()` 自动恢复；保存先写临时文件再 `os.replace`；
- 未保存过则沿用 `.env` / 配置默认值。

### 4.3 何时生效

- 保存后对**新任务/重跑任务**生效；已完成任务不重算；
- 保存要求当前没有 pending/running 任务，避免执行中参数突变；
- 修改 `default_confidence`、`default_iou`、`fusion_candidate_confidence` 会清空检测器缓存，下一任务重建；
- `fusion_engine` 为 feature 时，任务开始懒加载 OAFA-lite 权重（约 3–4 秒冷启动）；
- 结果级/特征级共用同一个 tracker / 区域侵入 / 告警归并。

### 4.4 文件

| 文件 | 职责 |
|---|---|
| `ml/oafa_lite.py` | OAFA-lite 模型定义与双流推理（从服务器 `oafa_lite_train.py` 提取） |
| `ml/weights/oafa_lite_ep1.pt` | checkpoint（93 MB；`*.pt` 被 gitignore，需从服务器取） |
| `backend/app/services/feature_detector.py` | 特征级懒加载、权重状态、转后端 Box |
| `backend/app/services/pipeline.py` | fusion 分支：result / feature；证据与回落 |
| `backend/app/services/advanced_settings.py` | 参数注册表、校验、持久化、引擎元数据 |
| `backend/app/api/settings.py` | admin API；`TASKS_RUNNING` / `INVALID_SETTINGS` |
| `frontend/app/settings.html` / `pages/settings.js` | 高级设置页（含引擎切换） |
| `backend/tests/test_advanced_settings.py` | 注册表/校验/持久化/引擎切换单测 |

---

## 5. 本轮验证

- 全量后端单测：**50 tests OK**；
- 服务器 AVID val（既有 holdout）：OAFA-lite ep1 mAP50 0.8250、mAP95 0.3067、recall 0.8672、bird FPR 0/1104（结果级：0.7811 / 0.2745 / 0.8616 / 0 / 1104）；
- 本机连续视频 A/B（media 136，任务 206 result vs 207 feature）：
  - 侵入帧都是 56（首 8、末 63，集合完全一致）；
  - detections 281→274；轨迹 6→2；告警 occurrence 56→56；
  - 告警 max score 0.841→0.781；elapsed 9025→11622 ms；
  - 详见 `docs/exp-oafa-lite-integration-2026-12-27.md`；
- 高级设置页实际验证：
  - 特征级卡片显示“可切换”；点击 → 填表/未保存状态 → 保存 → current 切到 feature；再切回 result；
  - 修改 `告警归并距离` 0.1→0.2→保存，再恢复默认 0.1→保存；
  - 强制把任务临时置 running 后 PUT → `409 TASKS_RUNNING`，配置值不变；任务状态已恢复；
  - 测试后引擎恢复为 `result`，`alert_merge_window_s=3.0`、`alert_merge_distance=0.1`。

---

## 6. 关键提交

```text
8367373 feat(settings): add admin advanced settings page with runtime overrides
e549abd feat(fusion): integrate OAFA-lite feature-level engine with selectable result fallback
```

---

## 7. 已知限制 / 下一步

- 本机 A/B 只有单条有 IR 的验证视频，且没有逐帧 GT；精度结论引用服务器 AVID val 既有结果；
- 特征级只在 fusion 模式生效；显式 rgb/ir 模式不启用特征级；
- 特征级 273 帧任务比结果级慢约 2.6 s；首次加载另需约 3–4 秒；
- 模型是 OAFA-lite 原型（非官方 OAFA）；
- 设置是全局单份，无按用户/按任务配置档与审计历史；
- 保存前检查运行中任务与写入之间有极小竞态窗口。
