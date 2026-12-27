# Feature: 预测辅助的轨迹门控

分支：`feature/predictive-roi-tracking`  
状态：tracker/gating 已实现；ROI 局部检测已实测后排除；轨迹字段落库、WS tracks、任务页轨迹叠加、报警卡片轨迹分布图均已实现。

> 分支名保留历史命名，但当前代码不再包含 ROI。

## 目标

把逐帧 YOLO 检测升级为：

```text
检测 → 轨迹关联 → 速度预测 → tentative/confirmed/static/lost
→ 只允许 confirmed 轨迹进入区域告警
→ 前端轨迹 UI 已实现（任务页叠加 + 报警卡片轨迹分布图）
→ 后续可做更细的轨迹评分/轨迹质量优化
```

当前解决的核心问题：单帧 IR 热斑落在区域内时，不再直接产生告警。

## 已实现

- `backend/app/services/tracker.py`
  - 贪心最近邻关联；
  - 常数速度预测；
  - `tentative / confirmed / static / lost` 状态；
  - 静止热斑（`static`）不允许告警；
  - 单帧目标（`tentative`）不允许告警；
  - 连续命中且运动的目标才 `confirmed`；
  - 高置信度目标允许低运动确认；
  - `snapshot()` 输出轨迹历史，供 WS/前端使用。
- `Box` 增加 `track_id / track_state / track_score / alert_allowed / source_modality`。
- `pipeline.py`
  - `TRACKING_ENABLED=false` 时行为完全不变；
  - 开启后在告警判定前执行 tracker；
  - 只有 `alert_allowed` 的框才参与区域命中；
  - WS `frame` 消息增加轨迹字段和 `tracks` 快照。
- `docker-compose.yml` / `.env.example`
  - 增加 `TRACKING_*` 环境变量，默认全部关闭。
- `backend/tests/test_tracker.py`
  - 7 个纯单元测试，不依赖 DB/模型。
- `backend/app/scripts/tracker_replay_task.py`
  - 回放任务 150 的真实检测，验证第 5 帧不再告警。
- `backend/app/scripts/tracker_eval_avid.py`
  - AVID val 13 个视频的离线 A/B。
- `backend/app/scripts/stride_experiment.py`
  - frame_stride 5 vs 3 的真实任务 A/B。
- 轨迹字段已落库：
  - `Detection.track_id / track_state / alert_allowed`；
  - migration：`backend/alembic/versions/a1f2c3d4e5f6_add_track_fields.py`；
  - 现有 `/api/detect-tasks/{id}/detections` 返回 `track_id / track_state / alert_allowed / ref_modality`。

## 回放结果：任务 150

```text
frame5 detection score=0.389 center=(0.2832, 0.6084)
state=tentative allowed=False track=4
raw_region_hits=1
confirmed_region_hits=0
```

原始规则第 5 帧会告警；tracker 后不再告警。

## 单视频 A/B（媒体 121 / 区域 33）

| 配置 | alerts | frame5 alerts | detections |
|---|---|---|---|
| baseline | 1 | 1 | 61 |
| tracker | **0** | **0** | **61** |

## AVID val 13 视频离线 A/B（新 AVID 单类权重）

指标为“逐视频 recall 的平均值”；bird FPR 为 4 条 bird 视频“有框帧/总帧”。

| 模态 | raw recall | tracker confirmed recall | 掉点 | bird raw FPR | bird confirmed FPR |
|---|---|---|---|---|---|
| RGB | 0.8308 | **0.8166** | -1.42 | 0/1104 | 0/1104 |
| IR | 0.5243 | **0.5013** | -2.30 | 0/1104 | 0/1104 |

主要弱点：

- IR 的 `DRONE_088198`、`DRONE_094204`、`DRONE_095205` 轨迹数为 0；
- IR `DRONE_094204` 从 0.4202 掉到 0.2819；
- RGB `DRONE_094204` 从 0.6862 掉到 0.6064。

结论：bird FPR 仍为 0；tracker 的代价是真实无人机 recall 下降 1.4（RGB）/ 2.3（IR）个点。当前 `TRACK_CONFIRM_HITS=2` 对弱模态偏严格。

## frame_stride 5 vs 3（媒体 121，真实任务）

| 权重 | stride | frames | alerts | frame5 alerts | detections | elapsed_ms | inference_ms |
|---|---|---|---|---|---|---|---|
| old IR 640 | 5 | 56 | 0 | 0 | 61 | 10053* | 2102 |
| old IR 640 | 3 | 93 | 0 | 0 | 109 | 4382 | 1414 |
| AVID IR 320 | 5 | 56 | 0 | 0 | 50 | 4673 | 1446 |
| AVID IR 320 | 3 | 93 | 0 | 0 | 79 | 4240 | 1295 |

`*` 第一组含冷启动，不能直接和后面比。

结论：

- stride 3 下告警仍为 0，frame 5 仍不误报；
- 处理帧数 56→93（+66%），AVID IR 的 elapsed 4673→4240 ms，差异在单次测量噪声内；不能据此断言“更快”，但至少没有出现 1.66 倍的耗时增长；
- 检测框数量 50→79，覆盖帧更多；
- 在当前 4050 + AVID IR 320 权重下，**stride 3 可行**；但这是单视频结果，长视频/多任务仍需再测。

## 配置

```yaml
TRACKING_ENABLED=true
TRACK_CONFIRM_HITS=3
TRACK_MAX_MISSES=3
TRACK_GATE_MIN=0.02
TRACK_MIN_MOTION=0.06         # 归一化坐标/秒
TRACK_HIGH_SCORE_CONFIRM=0.65
TRACK_TENTATIVE_SCORE_SCALE=0.5
TRACK_STATIC_SCORE_SCALE=0.3
TRACK_MOTION_MODE=max         # net / path / recent / max
TRACK_MOTION_RECENT_K=5
TRACK_DEDUP_GHOSTS=true       # tracker 前合并近邻重影框
FUSION_ENGINE=result          # result＝结果级；feature＝OAFA-lite 特征级（fusion 模式生效）
```

管理员还可以在 `settings.html`（高级设置页）里调整以上 tracker 参数、结果级融合参数、自适应模态阈值、告警归并参数、检测基础参数，并在“结果级融合 / 特征级 OAFA-lite”之间切换融合引擎；保存后写入 `/data/uploads/settings/advanced.json`，API 重启后自动恢复。默认仍为结果级；特征级已接入，仅在 pipeline 使用 fusion 模式时生效。详见 `docs/advanced-settings.md`。

开启：

```bash
# .env
TRACKING_ENABLED=true
docker compose up -d --force-recreate api
```

## 测试

```bash
docker compose exec -T api python -m unittest discover -s tests -p "test_tracker.py" -v
docker compose exec -T api python -m app.scripts.tracker_replay_task
docker compose exec -T api python -m app.scripts.stride_experiment
```

## 前端轨迹显示（2026-12-27 已落地）

- **任务播放器**
  - 工具区 `显示轨迹` 开关（默认开启）；
  - 前端按 `track_id` 重建轨迹并切段（断帧 > 4 / 状态回退）；
  - 彩色平滑路径；仅当前帧活动轨迹显示 `轨迹 N` 胶囊标签和小方向箭头；
  - 进度条/侧边滑块悬停预览中同步显示 compact 轨迹。
- **报警卡片**
  - 缩略图下方独立 SVG 轨迹地图，不覆盖缩略图；
  - 全部轨迹 + 当前报警轨迹红色高亮，原视频几何映射；
  - B+C 方案：时间珠 + 外置图例，无箭头/虚线/红框；
  - 报警点使用 Twemoji Round Pushpin 素材（细脚针头，半透明、竖直）；
  - 与图钉重合的时间珠/起点圆自动虚化。
- 后端为报警展示新增只读字段（无迁移）：
  - `region_*`、`bbox*`、`track_id`、`track_points`、`media_width`、`media_height`；
  - 全轨迹由前端请求 `/detect-tasks/{id}/detections` 重建，没有新增轨迹接口。
- 详细记录：
  - `docs/frontend-fix-log-2026-12-27.md`（第 5、6 节）；
  - `docs/trajectory-visualization-options-2026-12-27.md`（调研与最终选型）。

---

## Tracker 运动 / 去重实验（2026-12-27）

针对任务 205 第 56、58 帧被 static 的问题，实现并评估了两个可配置方向：

- **选项 3 — motion 模式**：`net` / `path` / `recent` / `max`；
- `TRACK_MOTION_MODE`（2026-12-27 起默认 `max`；可回退 `net`）；
  - `TRACK_MOTION_RECENT_K=5`。
- **选项 4 — ghost 去重**：`collapse_ghost_boxes()` 在 tracker 关联前合并近邻重复框；
- `TRACK_DEDUP_GHOSTS=true`（2026-12-27 起默认开启）。

实验结果（本地连续验证视频 + 任务 205 回放）：

- `path` / `max` 在阈值 0.08 下比 `net` 提高 confirmed 覆盖率；
- `recent5` 不稳定，不建议单独使用；
- ghost 去重只在 fusion 任务 205 明显生效：67 个 ghost、轨迹 15→6；单独开启会丢告警（61→56）；
- 组合 `max + recent_k=5 + min_motion=0.06 + dedup=true`（已启用）：
  - 任务 205 实际重跑：告警 61→63（补 56、58，覆盖 5–67），不丢原告警；轨迹 15→6；
  - detections 348 → 281；告警 occurrence_count 63；
  - media129 / clip_rgb confirmed 覆盖率上升；无 gt / 无负样本，FPR 尚未验证。
- 完整实验、指标限制与复现命令见 `docs/exp-tracker-motion-dedup-2026-12-27.md`。
- 2026-12-27 16:41 CST 已按用户确认启用候选配置、重建 API，并 retry 任务 205；
- 仍建议后续用带 bird/背景负样本与逐帧 GT 的迭代验证。

---

## 暂不推荐 / 尚未实现

1. **ROI 局部检测已排除**
   - 实测没有额外告警收益，部分配置还会丢检测（61→40、61→6）；
   - 当前 4050 + 旧/新权重下 ROI 也不快；
   - 代码已移除，分支名仅保留历史。
2. **更多 stride 组合**
   - 长视频、RGB、fusion 模式下的 stride 3 还没系统化测。
3. **轨迹质量/评分细化**
   - 当前 tracker 会把一些目标拆成多条短轨迹；
   - 前端已按断帧/状态回退切段，但尚未做跨段重关联或轨迹评分。
4. **motion / 去重启用后的负样本复核**
   - 组合已在任务 205 和两条连续视频上表现正向，且已启用；
   - 但缺少负样本 FPR 与更多 fusion 任务验证，后续需要带 bird/背景的独立测试；
   - 回退方法：`TRACK_MOTION_MODE=net`、`TRACK_MIN_MOTION=0.08`、`TRACK_DEDUP_GHOSTS=false`。
5. **特征级 OAFA-lite 已接入，待更多端到端验证**
   - 已从服务器取得 `oafa_holdout_s20261224_e8/ep1.pt` 与训练/评测代码，适配为 `ml/oafa_lite.py`，接入 pipeline 与高级设置页的引擎切换；
   - 默认仍为结果级 `result`，特征级 `feature` 仅在使用 fusion 模式时生效；权重缺失/初始化失败会回落结果级并记入 `decision_evidence`；
   - 本机 A/B 只有单条视频（任务 206 result vs 207 feature，侵入帧均 56、detections 281→274、轨迹 6→2、elapsed 9025→11622 ms）；
   - 服务器 AVID val 既有精度：OAFA-lite mAP50 0.8250 / recall 0.8672，对比结果级 0.7811 / 0.8616；bird FPR 均为 0；
   - 后续仍需多视频/负样本端到端复核；详见 `docs/exp-oafa-lite-integration-2026-12-27.md`。

## 下一步

- 对 IR 单独试更宽松的确认参数（`confirm_hits=1`、`max_misses=5`），重新测 bird FPR；
- RGB 可以直接保留 `confirm_hits=2`；
- 继续用 stride 3 做长视频/多任务压测，再决定是否默认改 `frame_stride`；
- 视需要再调轨迹颜色/断段/跨段重关联，或增加轨迹详情大图。
- 用带逐帧 GT 的 AVID val 13 视频 + bird/背景负样本复核 `max@0.06 + dedup`，再决定是否切换默认配置。
- 特征级 OAFA-lite 已可切换；后续用多视频 / 负样本做端到端 A/B，再决定是否将其设为默认。
