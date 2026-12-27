# 高级设置页（管理员）与特征级模型接入状态（2026-12-27）

## 1. 先回答：特征级模型还没有接入

**是的，特征级模型（OAFA-lite）目前仍未接入系统。** 当前系统实际运行的是**结果级融合**：

```text
RGB YOLO11s 320 ─┐
                 ├─ 各自出检测框 → 结果级融合（匹配 / 分数聚合 / NMS）
IR  YOLO11s 320 ─┘
```

现状依据：

- `ml/weights/` 只有 4 个已部署/域权重：
  - `avid_rgb_single_y11s_320.pt`
  - `avid_ir_single_y11s_320.pt`
  - `rgb_yolo11s_960.pt`（UAV-CB 域）
  - `ir_yolo11s_640.pt`（UAV-CB 域）
- 没有 OAFA-lite / 特征级 checkpoint；
- `ml/` 下没有特征级模型定义或双流特征融合推理代码；
- `backend/app/services/fusion.py` 是**框结果级融合**，不是特征级；
- `docs/exp-oafa-lite-*.md`、`docs/exp-4050-actual-user-speed-2026-12-24.md` 明确记录：OAFA-lite 只在离线实验/微基准中验证，**没有接入当前系统**，当时也没有真实任务级 speed。

因此本轮**没有做假的“特征级开关”**：高级设置页会展示两个引擎位，结果级为“当前启用”，特征级 OAFA-lite 为“未接入（disabled）”，不提供可点击切换；当前结果级参数保持原有语义。

后续若要让特征级成为可切换引擎，至少需要：

1. 提供 OAFA-lite checkpoint / 可复现的训练产物；
2. 补齐双流特征级推理适配器，并接入 pipeline 的模态选择；
3. 用现有 AVID / UAV-CB 验证集评估后，再把 `feature` 从 disabled 引擎改为可选引擎，并开放其参数。

---

## 2. 页面入口

- 地址：`http://127.0.0.1:17880/settings.html`（`frontend/app/settings.html`）
- 仅 **admin** 可见/可保存：
  - 顶栏（首页静态导航 + 任务/报警/上传/设置页 topbar）对管理员显示“高级设置”；
  - 后端 `GET/PUT /api/settings/advanced` 都使用 `require_admin`。
- 非管理员访问页面会重定向回首页；直接请求 API 返回 403。

---

## 3. 页面结构

### 3.1 引擎位

顶部同时展示：

| 引擎位 | 状态 | 行为 |
|---|---|---|
| 结果级融合 | **当前启用** | 已接入 pipeline；下方参数分组作用于它 |
| 特征级融合 · OAFA-lite | **未接入** | 只读展示；无权重/适配器；不可切换 |

同时显示“运行环境（只读）”：检测后端、RGB/IR 权重文件名、推理尺寸、当前融合引擎、特征级状态。

### 3.2 参数分组（共 36 项）

| 分组 | 数量 | 内容 |
|---|---:|---|
| 结果级融合 | 9 | 候选置信度、最小 IoU、最大中心距、最大尺寸比、距离权重、分数模式、框几何、后 NMS、boost |
| 自适应模态选择 | 11 | 采样帧数、亮度/对比度/清晰度阈值、IR 可用阈值、段长度、最短保持、低/高置信阈值、连续段数 |
| 轨迹与运动门控 | 11 | 启用开关、命中/丢失帧数、关联门限、最小运动、高置信直通、motion 模式、recent K、ghost 去重、tentative/static 分数缩放 |
| 告警与区域 | 3 | 告警归并时间窗、归并距离、区域边界是否算命中 |
| 检测基础 | 2 | 输出置信度阈值、检测器 NMS IoU |

交互：

- 左侧分组切换；字段显示“默认值”和说明；
- 修改后出现“已修改”和“有 N 项未保存修改”，保存按钮启用；
- 输入错误实时标红；
- “恢复默认值”只把表单填回默认值，**不会自动保存**，需要再点“保存并应用”；
- 保存成功 toast，并原地刷新字段值/基线，不重载页面。

---

## 4. 后端行为

### 4.1 API

```http
GET /api/settings/advanced
PUT /api/settings/advanced
Content-Type: application/json

{"values": {"track_min_motion": 0.06, "track_motion_mode": "max"}}
```

- `GET`：返回当前 `engine`（结果级 / 未接入特征级）、5 个参数分组、只读环境、运行中任务数、`updated_at`。
- `PUT`：校验并保存**已接入参数**；`values` 可只传要改的字段，但页面会提交完整表单。
- 仅 admin；请求体未知字段/范围错误/交叉约束错误返回 `422 INVALID_SETTINGS`。
- 有 `pending/running` 任务时返回 `409 TASKS_RUNNING`，并说明当前运行中任务数。
- 交叉约束：
  - `selector_conf_threshold ≤ selector_conf_high`；
  - `fusion_candidate_confidence ≤ default_confidence`。

### 4.2 持久化

- 文件：`data/uploads/settings/advanced.json`（容器内 `/data/uploads/settings/advanced.json`）；
- 内容包含 `updated_at`、`updated_by`、完整 `values`；
- API 启动时 `load_saved_settings()` 自动恢复；
- 保存时先写临时文件再 `os.replace`，再应用到运行中的 `settings` 对象；
- 如果没有保存过，沿用 `.env` / 配置默认值。

### 4.3 何时生效

- **保存后对新任务 / 重跑任务生效**；
- 已完成任务不重算；
- 保存要求当前没有 pending/running 任务，避免一个任务执行中参数突变；
- 修改 `default_confidence`、`default_iou`、`fusion_candidate_confidence` 时，会清空检测器缓存，让下一任务按新阈值重建检测器；
- 其他参数在任务启动/逐帧读取时使用新值；
- 不会修改模型权重、数据库结构或历史任务结果。

### 4.4 文件

| 文件 | 职责 |
|---|---|
| `backend/app/services/advanced_settings.py` | 参数注册表、默认值、校验、JSON 持久化、启动加载、引擎/只读元数据 |
| `backend/app/api/settings.py` | admin API；`TASKS_RUNNING` / `INVALID_SETTINGS` |
| `backend/app/main.py` | 启动时恢复已保存高级设置 |
| `backend/tests/test_advanced_settings.py` | 注册表/校验/持久化/重载单测 |
| `frontend/app/settings.html` / `pages/settings.js` | 高级设置页 |
| `frontend/app/style.css` | 高级设置页样式 |
| `frontend/app/common.js`、`pages/home.js` | 管理员导航入口 |

---

## 5. 本轮验证

- 后端全量单测：**49 tests OK**（含新增 4 个高级设置单测）；
- 页面实际打开验证：
  - 顶栏“高级设置”管理员入口正常；
  - 结果级/特征级引擎位正常，特征级显示“未接入”，无切换按钮；
  - 5 个参数分组、36 个字段正常渲染；
  - 修改 `告警归并距离` `0.1 → 0.2` → 保存 → toast 成功，`data/uploads/settings/advanced.json` 写入 `0.2`；
  - “恢复默认值”填回 `0.1`（未自动保存）→ 保存后恢复 `0.1`；
  - 保存后按钮文案/禁用状态、未保存数量、字段“已修改”标记正常；
  - 强制把任务 206 临时置为 `running` 后调用 PUT → 返回 `409 TASKS_RUNNING`，设置值保持不变；随后恢复任务为 `succeeded`；
  - 测试后 `alert_merge_window_s=3.0`、`alert_merge_distance=0.1` 等均恢复到默认。
- 前端缓存统一更新为 `v=20261227v`；静态资源修改后需 `Ctrl+F5`。

> 说明：上述“运行中任务拦截”验证临时改过任务 206 的状态，已恢复为 succeeded；没有改动任务结果、告警或媒体。

---

## 6. 关键提交

```text
8367373 feat(settings): add admin advanced settings page with runtime overrides
```

后续文档提交见 git log。

---

## 7. 已知限制 / 下一步

- 特征级 OAFA-lite 仍不可用；本页只是预留了引擎位和“未接入”状态；
- 设置是**全局单份**（管理员统一配置），没有按用户/按任务配置档；
- 没有版本历史/审计日志（文件只记录最后修改时间与修改人）；
- 保存期间若有任务开始，存在极小的竞态窗口（先检查运行中任务，再写设置/应用）；
- 更细的权重选择、每任务参数覆盖、特征级融合参数，等特征级接入后再设计。
