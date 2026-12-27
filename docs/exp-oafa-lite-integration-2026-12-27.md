# OAFA-lite 特征级融合接入与 A/B（2026-12-27）

## 1. 接入内容

从用户服务器 `wcwz@10.246.3.3` 取得 OAFA-lite 产物：

```text
/home/wcwz/uav-train/oafa_exp/oafa_lite_train.py
/home/wcwz/uav-train/oafa_exp/oafa_lite_eval.py
/home/wcwz/uav-train/oafa_exp/runs/oafa_holdout_s20261224_e8/ep1.pt  (93 MB)
/home/wcwz/uav-train/oafa_exp/heldout/test_oaflite_ep1.json
```

本地落地：

- 权重：`ml/weights/oafa_lite_ep1.pt`（**被 `.gitignore` 的 `*.pt` 忽略，不进 git**；部署时按下方命令从服务器取）；
- 推理模型/适配器：`ml/oafa_lite.py`（`OAFALiteFusion`、`OAFAWrapper`、`OAFALiteDetector`）；
- 后端适配：`backend/app/services/feature_detector.py`（懒加载、转成后端统一 `Box`）；
- pipeline：`FUSION_ENGINE=feature` 时，在 fusion 分支走 OAFA-lite；结果级路径原样保留；
- 高级设置：引擎卡片可切换 `result` / `feature`，`fusion_engine` 随高级设置持久化。

```bash
# 部署/复现时取权重
scp wcwz@10.246.3.3:/home/wcwz/uav-train/oafa_exp/runs/oafa_holdout_s20261224_e8/ep1.pt \
    uav-alert-system/ml/weights/oafa_lite_ep1.pt
```

模型输入：同一时刻 RGB + IR 帧，内部 resize 到 320×256、RGB/255；
输出：归一化检测框（class=drone）。融合阈值复用：

- 候选阈值：`fusion_candidate_confidence`
- 最终输出阈值：`default_confidence`
- NMS IoU：`default_iou`

---

## 2. 安全与回退

- 默认 `FUSION_ENGINE=result`（保留现有结果级行为）；特征级通过高级设置页/配置切换；
- 仅在 pipeline 实际使用 `fusion` 模式时生效（显式 `fusion`，或 `auto` 选中 fusion）；
- 若权重缺失/初始化失败：任务回落到结果级，不静默失败；`decision_evidence` 写入
  `fusion_engine` 与 `fusion_engine_fallback`；
- 任务 `decision_evidence.fusion_engine` 记录本次使用的引擎；任务 207 记录为 `feature`；
- 结果级和特征级共用 tracker、区域侵入、告警归并，不改变告警/轨迹数据结构。

---

## 3. 本机连续视频 A/B

素材：media 136（`DRONE_086196...`，273 帧，640×512，含 IR），同一区域/参数。

| 任务 | 引擎 | 模式 | 侵入帧 | 首/末侵入帧 | detections | 轨迹数 | 告警 occurrence | 告警 max score | elapsed | infer 累计 |
|---|---|---|---:|---|---:|---:|---:|---:|---:|---:|
| 206（既有结果级） | result | auto → fusion | 56 | 8–63 | 281 | 6 | 56 | 0.8410 | 9025 ms | 7450 ms |
| 207（本轮特征级） | feature | fusion（手动） | 56 | 8–63 | 274 | 2 | 56 | 0.7813 | 11622 ms | 8553 ms |

- 两次侵入帧集合**完全一致**（对比无差异）；
- 特征级 detections 更少（281→274），轨迹 6→2，告警最大分略低（0.841→0.781）；
- 特征级端到端比结果级慢约 **2.6 s（+28.8%）**，推理累计 +1.1 s；
- 任务 207 为保留的特征级样例；当前默认引擎已切回 `result`。

> 本机素材没有逐帧 GT，以上只比较告警/框/轨迹/耗时，不代表精度高低。

---

## 4. 服务器 AVID val 既有精度结果（独立 holdout，仅作参考）

来自 `docs/exp-oafa-lite-heldout-2026-12-24.md`（ep1 由 inner-val 选出；官方 AVID val 13 视频 / 3,250 帧）：

| 方法 | mAP50 | mAP50-95 | recall@.25 | bird FPR | boxes@.25 |
|---|---:|---:|---:|---:|---:|
| 现行结果级 fusion | 0.7811 | 0.2745 | 0.8616 | 0/1104 | 2432 |
| **OAFA-lite ep1** | **0.8250** | **0.3067** | **0.8672** | **0/1104** | 2140 |

OAFA-lite 在 mAP50 / mAP95 / recall 上高于结果级，box 更少；bird FPR 为 0。  
注意这是服务器离线评测口径，不是本次本地端到端任务实测。

---

## 5. 验证与限制

- 全量后端单测：**50 tests OK**；
- 实际任务：任务 207 特征级成功跑完 273 帧；真实告警帧 56，与结果级任务 206 相同；
- 高级设置页：特征级卡片显示“可切换”，点击 → 保存 → 当前引擎切换成功；再切回结果级成功；
- 特征级只在 fusion 模式生效；显式 rgb/ir 仍走单模态；
- 本机只有单条有 IR 的验证视频做 A/B；完整 AVID val 精度引用服务器离线结果；
- 特征级比结果级慢约 2.6 s/273 帧（4050）；第一次加载模型另有约 3–4 s 冷启动；
- 模型是 OAFA-lite 原型，不是官方 OAFA；训练脚本/权重来源见服务器 `oafa_exp`。
