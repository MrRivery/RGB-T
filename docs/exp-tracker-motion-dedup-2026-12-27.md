# Tracker 选项 3 / 4 实验（2026-12-27）

针对任务 205 第 56、58 帧被判 `static` 的问题，尝试：

- **选项 3**：改进 motion 计算（不再只用 30 帧首尾净位移）；
- **选项 4**：tracker 关联前合并同一目标的重复/重影框。

并用本地可用的连续验证视频做效果对比。

> **已启用（2026-12-27 16:41 CST）**：用户确认采用候选配置后，已更新 `.env` / 配置默认值，重建 API，并重试任务 205。
> 实际结果：侵入帧 **61 → 63**（5–67 全覆盖），56、58 变为 `confirmed`；告警卡出现次数 63；轨迹 6 条；detections 348 → 281。

---

## 1. 结论先行

### 选项 3：motion 算法

- `path`（路径速度）和 `max`（net 与 recent 取大）在**相同阈值 0.08** 下都比原 `net` 更少把目标判成 static：
  - media129 confirmed 覆盖率 `0.350 → 0.401 (path) / 0.484 (max)`；
  - clip_rgb `0.629 → 0.680 (path) / 0.691 (max)`。
- `recent5` 不稳定：clip_rgb 覆盖率 `0.629 → 0.546`，**不建议单独用**。
- 要把任务 205 的 56、58 帧都纳入：
  - `max@0.06`：56、58 都 confirmed；
  - `path@0.05`：56、58 都 confirmed；
  - 到 `0.07`（max）时 56 仍 static；仅靠 `max@0.08` 只能补 58。

### 选项 4：ghost 去重

- 在任务 205（fusion，重复框多）：
  - 去掉 **67** 个 ghost 框；
  - 轨迹数 **15 → 6**；
  - 但**单独开去重**会把告警帧 61 → 56，丢掉 59、61–64 —— 因为去重后只留下了低分且 static 的 track 1，原来的 track 5（负责 59/61–64）没有被创建。
- 在 media129 / clip_rgb 上：ghost 框数都是 **0**，去重没有效果。
- 所以选项 4 **不是万能修复**，必须和 motion/阈值一起用，且需要更多 fusion 视频验证。

### 已启用的配置（2026-12-27 16:41 CST）

```text
TRACK_MOTION_MODE=max
TRACK_MOTION_RECENT_K=5
TRACK_MIN_MOTION=0.06
TRACK_DEDUP_GHOSTS=true
```

任务 205：

```text
告警帧 61 → 63（补上 56、58，恢复 5–67 连续）
没有丢失原 baseline 的告警帧
轨迹数 15 → 6
ghost 框 67 → 0
```

但注意：**本地没有 bird/背景负样本，阈值从 0.08 降到 0.06 的 FPR 影响尚未测**。
本次是用户确认后启用，后续仍需带标签负样本复核。

---

## 2. 实现

### 2.1 选项 3：motion 模式

`backend/app/services/tracker.py` 新增：

```text
net     原实现：最近 30 个历史点首尾净位移 / 时间
path    最近 30 个历史点逐帧路径长度之和 / 时间
recent  最近 K 个历史点首尾净位移 / 时间（K = TRACK_MOTION_RECENT_K，默认 5）
max     max(net, recent)
```

配置：

```text
TRACK_MOTION_MODE=max          # net/path/recent/max；2026-12-27 起启用 max
TRACK_MOTION_RECENT_K=5
```

### 2.2 选项 4：ghost 去重

`backend/app/services/tracker.py`：

```text
collapse_ghost_boxes(boxes, dist_ratio=0.30, size_ratio=3.0)
```

- 与前端“合并重叠框（演示）”同思路：
  - 按中心距离 / 最大框对角线归一化；
  - 中心距 ≤ 0.30 且尺寸比 ≤ 3 判为同一目标重影；
  - 保留高分/可告警框。
- `pipeline.py` 在 `tracker.update()` 之前调用（受 `TRACK_DEDUP_GHOSTS` 控制）。
- 2026-12-27 起默认 `TRACK_DEDUP_GHOSTS=true`（此前为 `false`）。

配置/文件：

- `backend/app/core/config.py`
- `.env` / `.env.example` / `docker-compose.yml`
- `backend/tests/test_tracker.py`（新增 4 个测试，共 11 个全部通过）

---

## 3. 验证素材说明

### 3.1 实际用于本轮实验的连续视频

| 素材 | 规格 | 用途 |
|---|---|---|
| 任务 205 `DRONE_086196_000001-000312_rgb.mp4` | 273 帧 / 640×512 / 25fps / fusion | 回放已有 detections + 区域判定真实告警帧；验证 56/58 问题 |
| media 129 `DRONE_085195_000001-000316_rgb.mp4` | 277 帧 / 640×512 / 25fps | AVID RGB 320 权重重新推理；continuous audit |
| `bench/clip_rgb.mp4` | 97 帧 / 320×256 / AVID val 片段 | AVID RGB 320 权重重新推理；continuous audit |

### 3.2 为什么没有用 AVID val 13 视频和 UAV-CB val 做时序结论

- 本地没有挂载完整的 AVID val 13 视频及逐帧 GT，无法计算视频 recall/mAP；
- `data/uploads/uavcb_split/val.txt` 是**图片级验证集**（10 条序列中抽 679 张）。按文件名排序后，GT 中心在相邻帧之间大幅跳变（不是连续视频时序）；用它跑 tracker 得到 536 条轨迹 / 900 帧，且所有 motion/dedup 变体结果完全相同，无法反映时序跟踪差异；
- 因此时序实验改用本地**真正连续**的 AVID 视频片段（上表）。  
  `media129` / `clip_rgb` 没有逐帧 GT，只能报 **confirmed 覆盖率**（raw 有框帧中，至少有一个 `alert_allowed` 框的比例）和轨迹稳定性，不能报 mAP/recall。

---

## 4. 任务 205 回放结果

完整结果：[exp-tracker-task-variants-2026-12-27.json](exp-tracker-task-variants-2026-12-27.json)

| 变体 | 告警帧数 | 56 | 58 | 59 | 丢失 baseline 告警帧 | 轨迹数 | 去重 ghost |
|---|---:|---|---|---|---|---:|---:|
| baseline (net, 0.08) | 61 | ❌ | ❌ | ✅ | — | 15 | 0 |
| 3-path(0.08) | 61 | ❌ | ❌ | ✅ | 无 | 15 | 0 |
| 3-recent5(0.08) | 60 | ❌ | ✅ | ✅ | 30、37 | 15 | 0 |
| 3-max(0.08) | 62 | ❌ | ✅ | ✅ | 无 | 15 | 0 |
| 4-dedup(net,0.08) | 56 | ❌ | ❌ | ❌ | 59、61–64 | 6 | 67 |
| 3-path(0.05) | 63 | ✅ | ✅ | ✅ | 无 | 15 | 0 |
| 3-path+4-dedup(0.05) | 63 | ✅ | ✅ | ✅ | 无 | 6 | 67 |
| 3-max(0.06) | 63 | ✅ | ✅ | ✅ | 无 | 15 | 0 |
| **3-max+4-dedup(0.06)** | **63** | ✅ | ✅ | ✅ | **无** | **6** | **67** |
| 3-max+4-dedup(0.07) | 62 | ❌ | ✅ | ✅ | 无 | 6 | 67 |
| 3-recent5+4-dedup(0.05) | 62 | ✅ | ✅ | ✅ | 37 | 6 | 67 |

任务 205 的目标侵入区间为 5–67（63 帧）；baseline 为 61 帧，缺 56、58。

**关键观察**

- 单纯提高 motion（`max@0.06`）能补齐 56、58，但没有减少轨迹碎片（15 条）；
- 单纯去重能减少 ghost/碎片，但会丢告警；
- `max@0.06 + dedup` 同时补齐 56、58、不丢原告警，并把轨迹从 15 压到 6。

### 4.1 实际重跑结果（启用后）

```text
TRACK_MOTION_MODE=max
TRACK_MOTION_RECENT_K=5
TRACK_MIN_MOTION=0.06
TRACK_DEDUP_GHOSTS=true
```

API 重建后对任务 205 调用 retry 重跑（273 帧）：

```text
状态：succeeded，273 帧
侵入帧：63 帧（5–67 连续，包含 56、58）
帧 56：track 1 confirmed（score 0.5620）→ alert_allowed=true
帧 58：track 1 confirmed（score 0.5649）→ alert_allowed=true
detections：348 → 281
轨迹：6 条（track 1..6）
告警卡：occurrence_count=63（baseline 为 61）
耗时：端到端 8772 ms；推理累计 6499 ms；平均推理 23.81 ms
```

任务页“全部处理帧”现在为：正常 0–4、**报警 5–67**、正常 68–272；“报警帧”合并为 1 组 63 帧。

---

## 5. 连续视频审计（无 GT，指标为代理）

完整结果：[exp-tracker-video-audit-2026-12-27.json](exp-tracker-video-audit-2026-12-27.json)

指标：

- `conf_cov` = confirmed 帧 / raw 有框帧（无 GT，只是覆盖代理，不等于 recall）；
- `static` = 有 static 输出框的帧数；
- `tracks` = 整段视频创建的轨迹总数；
- 所有变体在两条视频上 `tracks=1`、最长轨迹=整段，未出现 fragmentation。

### 5.1 media129（277 帧）

| 变体 | conf_cov | static 帧 | tracks | 去重 ghost |
|---|---:|---:|---:|---:|
| baseline (net,0.08) | 0.350 | 178 | 1 | 0 |
| 3-path(0.08) | 0.401 | 164 | 1 | 0 |
| 3-recent5(0.08) | 0.419 | 159 | 1 | 0 |
| 3-max(0.08) | 0.484 | 141 | 1 | 0 |
| 4-dedup(0.08) | 0.350 | 178 | 1 | 0 |
| 3-path(0.05) | 0.729 | 73 | 1 | 0 |
| **3-max(0.06)** | **0.668** | **90** | 1 | 0 |
| 3-max+4-dedup(0.06) | 0.668 | 90 | 1 | 0 |

### 5.2 clip_rgb（97 帧）

| 变体 | conf_cov | static 帧 | tracks | 去重 ghost |
|---|---:|---:|---:|---:|
| baseline (net,0.08) | 0.629 | 34 | 1 | 0 |
| 3-path(0.08) | 0.680 | 29 | 1 | 0 |
| 3-recent5(0.08) | 0.546 | 42 | 1 | 0 |
| 3-max(0.08) | 0.691 | 28 | 1 | 0 |
| 4-dedup(0.08) | 0.629 | 34 | 1 | 0 |
| 3-path(0.05) | 0.845 | 13 | 1 | 0 |
| **3-max(0.06)** | **0.742** | **23** | 1 | 0 |
| 3-max+4-dedup(0.06) | 0.742 | 23 | 1 | 0 |

**观察**

- `path` / `max` 在阈值不变时都提高覆盖、减少 static 帧；
- `recent5` 在 clip_rgb 上反而下降（0.629 → 0.546），单独使用有风险；
- 去重在两条视频上都无 ghost 可去，效果为 0；
- 阈值降到 0.05/0.06 后覆盖明显上升，但**没有负样本验证是否会增加误报**。

---

## 6. 推荐与限制

### 6.1 已启用配置（2026-12-27 16:41 CST）

```text
TRACK_MOTION_MODE=max
TRACK_MOTION_RECENT_K=5
TRACK_MIN_MOTION=0.06
TRACK_DEDUP_GHOSTS=true
```

任务 205 结果：63 帧全覆盖（5–67）、补 56/58、不丢原告警、轨迹 15→6、ghost 67→0。

更保守的选项：

```text
TRACK_MOTION_MODE=max
TRACK_MIN_MOTION=0.08
TRACK_DEDUP_GHOSTS=true
```

- 任务 205：62 帧，只补 58，不补 56；不丢原告警；轨迹 6；ghost 67；
- 不降低现有阈值，风险更低。

### 6.2 必须说明的局限

- **没有负样本 FPR**：本地没有 AVID bird/背景负样本，无法验证 0.06/0.05 是否增加静态热斑或鸟误报；
- **没有逐帧 GT**：media129 / clip_rgb 的 confirmed 覆盖率只是代理；
- **fusion 重复框证据只有任务 205**：选项 4 在其他 task 上的收益还不确定；
- 轨迹碎片率在 AVID 单视频上 baseline 也已是 1 条轨迹；选项 4 的价值主要体现在 fusion 任务 205 这类重复框场景。

### 6.3 当前默认值

已切换为候选配置（`.env`、`backend/app/core/config.py`、`.env.example`、`docker-compose.yml` 均已更新）：

```text
TRACK_MOTION_MODE=max
TRACK_MOTION_RECENT_K=5
TRACK_MIN_MOTION=0.06
TRACK_DEDUP_GHOSTS=true
```

- API 已重建；
- 任务 205 已 retry 并重算；
- 其他历史任务（203、204）不会自动重算，需要时单独 retry；
- 后续如复核发现 FPR 问题，可把配置回退到 `net / 0.08 / dedup=false`。

---

## 7. 复现

```bash
# 任务 205 回放（读取已有 detections，不跑模型）
docker compose exec -T api python -m app.scripts.tracker_task_variants \
  --task-id 205 --api-base http://127.0.0.1:8000 \
  --out /data/uploads/bench/exp_tracker_task_variants_2026-12-27.json

# 连续视频审计（AVID RGB 320 权重；约 6 秒）
docker compose exec -T api python -m app.scripts.tracker_video_audit \
  --weights /app/ml/weights/avid_rgb_single_y11s_320.pt --imgsz 320 \
  --video media129=/data/uploads/media/69bb0f202182478dbfab41fa3eb18623.mp4 \
  --video clip_rgb=/data/uploads/bench/clip_rgb.mp4 \
  --out /data/uploads/bench/exp_tracker_video_audit_2026-12-27.json

# 单测
docker compose exec -T api python -m unittest discover -s tests -p "test_tracker.py" -v
```
