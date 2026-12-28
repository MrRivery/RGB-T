# 模型与效果指标汇总（2026-12-24）

数据源：服务器 `/home/wcwz/uav-train/` 下各次训练的 `results.csv`（Ultralytics validation），以及 `fusion_exp/fusion_ab.json` 的 13 视频统一评测。  
注意：**训练日志 validation 与 fusion A/B 的统一缓存评测口径不同，不能直接混用数字**。

> **2026-12-27 更新**：补充 OAFA-lite 特征级融合（AVID holdout 评测、UAV-CB 训练/测试）和 tracker 变更。  
> 前 6 节保留 12-24 的原始单模态/结果级融合记录；最新结论见第 7 节。

## 1. AVID 数据与当前部署

- AVID：32,040 RGB-IR 对 / 115 视频；AVID val：3,250 对 / 13 视频；
- 320×256 原生分辨率，99% COCO small，68.1% 目标边长 8–16 px；RGB/IR 弱对齐；
- 当前部署：RGB YOLO11s 320 + IR YOLO11s 320 + 结果级融合 + tracker + 分段自适应。

当前 `.env` 部署权重：

```text
/home/wcwz/uav-train/runs/avid_rgb_single_y11s_320/weights/best.pt
/home/wcwz/uav-train/runs/avid_ir_single_y11s_320/weights/best.pt
```

本地副本：`uav-alert-system/ml/weights/avid_{rgb,ir}_single_y11s_320.pt`。

## 2. AVID 单模态训练结果（训练日志 validation）

best mAP50 与 best mAP50-95 分别取各自最佳轮；Ultralytics 的 best.pt 通常按综合 fitness 保存，可能对应 mAP50-95 最优轮。

| 实验 | 完成轮次 | best mAP50 | best mAP50-95 | 最后一轮 | 备注 |
|---|---:|---:|---:|---:|---|
| **AVID RGB YOLO11s 320** | 60/60 | **0.8376** (ep16) | 0.3353 (ep16) | 0.7646 / 0.2695 | 当前部署；P .8579 / R .8364 |
| **AVID IR YOLO11s 320** | 60/60 | 0.4955 (ep6) | 0.1248 (ep6) | 0.2096 / 0.0391 | 当前部署；P .6343 / R .5529；过拟合严重 |
| AVID RGB YOLO11s 640 | 15/15 | 0.8245 (ep7) | **0.3564** (ep9) | 0.7659 / 0.3056 | 640 输入；mAP50 降、mAP50-95 略升 |
| AVID RGB Ghost YOLO11s 320 | 30/30 | 0.8454 (ep14) | 0.3306 (ep5) | 0.7773 / 0.2598 | Ghost-only 实验；未替换 |
| EGD-lite YOLO11s 320 | 30/30 | 0.8297 (ep8) | 0.3424 (ep11) | 0.7219 / 0.2403 | YOLO11s + Ghost + EMA，无 DDetect |
| **EGD-full YOLOv8n 320** | **20/20** | 0.8131 (ep9) | 0.3360 (ep9) | 0.8039 / 0.2720 | 已完成；未超过 RGB 320 |
| EGD-full YOLOv8n 640 | **4/10** | 0.7387 (ep3) | 0.2989 (ep2) | 0.7011 / 0.2548 | 中途停止，未完成 |
| SpectraSentinel RGB YOLO11n 320 | 30/30 | 0.8202 (ep22) | 0.3382 (ep8) | 0.8040 / 0.2907 | 轻量模型；未替换 |
| 旧 AVID RGB YOLO11s 320（非 single） | 29 轮 | 0.8337 (ep14) | 0.3754 (ep9) | 0.8164 / 0.3657 | 旧数据 `AVID_yolo_2026-12-09/rgb.yaml`；口径不同，不直接比较 |
| smoke_rgb | 2 | 0.8129 | 0.3806 | — | 冒烟测试，不算正式模型 |

### 权重路径

```text
AVID RGB 320  /home/wcwz/uav-train/runs/avid_rgb_single_y11s_320/weights/best.pt
AVID IR 320   /home/wcwz/uav-train/runs/avid_ir_single_y11s_320/weights/best.pt
AVID RGB 640  /home/wcwz/uav-train/runs/avid_rgb_single_y11s_640/weights/best.pt
Ghost 320     /home/wcwz/uav-train/runs/avid_rgb_single_ghost_y11s_320/weights/best.pt
EGD-lite 320  /home/wcwz/uav-train/egd_exp/runs/avid_rgb_single_egd_lite_y11s_320/weights/best.pt
EGD-full 320  /home/wcwz/uav-train/egd_full_exp/runs/avid_rgb_single_egd_full_yolov8n_320/weights/best.pt
EGD-full 640  /home/wcwz/uav-train/egd_full_exp/runs/avid_rgb_single_egd_full_yolov8n_640/weights/best.pt
Spectra 320   /home/wcwz/uav-train/spectra_exp/runs/spectra_rgb_y11n_320/weights/best.pt
```

## 3. 双模态融合评测（13 AVID val 视频）

来自 `fusion_exp/fusion_ab.json`；不是训练日志的 Ultralytics val，数字不要与上表直接混用。

| 方法 | mAP50（全量） | mAP50-95（全量） | recall@.25 | bird FPR | boxes@.25 |
|---|---:|---:|---:|---:|---:|
| RGB-only | 0.7755 | 0.2698 | — | 0 | — |
| IR-only | 0.4985 | 0.1205 | — | — | — |
| 旧 fusion | 0.7694 | 0.2584 | 0.8448 | 0/1104 | 2307 |
| **新 fusion** | **0.7811** | **0.2745** | **0.8616** | **0/1104** | 2432 |

操作点（输出 conf≥0.25）：

| 方法 | mAP50 | mAP50-95 | recall@.25 | bird FPR | boxes@.25 |
|---|---:|---:|---:|---:|---:|
| 旧 fusion | 0.7186 | 0.2369 | 0.8448 | 0/1104 | 2307 |
| **新 fusion** | **0.7404** | **0.2579** | **0.8616** | **0/1104** | 2432 |

当前新 fusion 流程：

```text
候选 conf 0.01
→ 弱对齐匹配（IoU / 中心距离 / 尺寸）
→ 匹配对 RGB 几何 + OR 置信度
→ 输出 conf≥0.25 → IoU NMS
```

融合结论：新 fusion 相对旧 fusion 全量 mAP50 +1.17、mAP50-95 +1.61；操作点 mAP50 +2.18、mAP50-95 +2.10、recall +1.68，bird FPR 保持 0。  
EGD-lite/EGD-full/Spectra/640 均未替换当前 320 方案。

## 4. UAV-CB 域权重（旧权重，单独 profile）

这些不是本次 AVID 训练产物，但当前仓库仍保留，不能与 AVID 权重混用：

| 权重 | 输入 | mAP50 | mAP50-95 | Precision | Recall |
|---|---:|---:|---:|---:|---:|
| `rgb_yolo11s_960.pt` | RGB 960 | 0.9390 | 0.6241 | 0.9551 | 0.8868 |
| `ir_yolo11s_640.pt` | IR 640 | 0.9230 | 0.5922 | 0.9628 | 0.8636 |

交叉域验证：AVID 权重在 UAV-CB test 上 mAP50 仅 0.006（RGB）/ 0.008（IR），说明必须保留两套域权重。

## 5. 自适应策略与系统验证（不是训练模型）

当前是规则 + 分段置信度反馈，不是学习式分类器：

- 初始：前 5 帧 RGB/IR 中位统计 + IR 质量门控；
- 每 25 帧分段：低置信 <0.35 升级 fusion，高置信 ≥0.60 才允许 fusion 降级，连续 2 段 + 最短保持 50 帧；
- 切换时重置 tracker。

验证：

```text
任务 195：277 帧 / 11 段 / 全 fusion；elapsed 7945ms，34.9 FPS
任务 196（临时强制）：rgb 50 帧 → fusion 227 帧，first fusion frame=50；已删除
任务 198（单张图片）：score 0.6729 → confirmed → alert 235
backend tests：41 个通过
```

## 6. 结论

- AVID 上最稳单模态：**RGB YOLO11s 320**（mAP50 0.8376 / mAP50-95 0.3353）；
- IR 明显弱，当前主要用于补充证据；融合提升有限但稳定，bird FPR=0；
- 640、Ghost、EGD-lite、EGD-full、Spectra 均未超过当前 320；
- 目前只有 **AVID 320 单模态权重 + 新 fusion** 部署；UAV-CB 权重单独保留；
- 训练普遍过拟合，应使用 `best.pt`，不要用 `last.pt`；
- 12-24 当时尚未做：正式 held-out/test、自适应策略的多场景系统级对比、结果统计/对比页面；其中 OAFA-lite held-out 与 UAV-CB 测试已在 12-27 补充（见第 7 节）。

---

## 7. 2026-12-27 更新：OAFA-lite 特征级融合 / tracker

### 7.1 OAFA-lite 特征级融合（AVID）

独立 holdout 选 ep1，官方 AVID val 13 视频 / 3,250 帧；NMS conf=0.001，IoU=0.45：

| 方法 | mAP50 | mAP50-95 | recall@.25 | bird FPR | boxes@.25 |
|---|---:|---:|---:|---:|---:|
| RGB-only YOLO11s 320 | 0.7765 | 0.2690 | 0.8322 | 0/1104 | 2097 |
| IR-only YOLO11s 320 | 0.4951 | 0.1200 | 0.5433 | 0/1104 | 1721 |
| 现行结果级 fusion | 0.7811 | 0.2745 | 0.8616 | 0/1104 | 2432 |
| **OAFA-lite ep1（独立 holdout）** | **0.8250** | **0.3067** | **0.8672** | **0/1104** | 2140 |

详细：`exp-oafa-lite-2026-12-24.md`、`exp-oafa-lite-heldout-2026-12-24.md`；接入与 A/B：`exp-oafa-lite-integration-2026-12-27.md`。

### 7.2 OAFA-lite 特征级融合（UAV-CB）

UAV-CB `uavcb_exp_split`：train 2032 / val 679 / test 682 对；960×544；UAV-CB 域 RGB/IR 权重初始化。主结果 frozen-head ep1（val 选型）：

| 方法 | mAP50 | mAP50-95 | recall@.25 | precision proxy | boxes@.25 |
|---|---:|---:|---:|---:|---:|
| RGB-only（`rgb_yolo11s_960`，960×544） | 0.9664 | 0.6760 | **0.9370** | 0.9595 | 666 |
| **OAFA-lite frozen ep1** | **0.9668** | **0.6790** | 0.9311 | **0.9724** | 653 |

结论：UAV-CB 域内 OAFA-lite 与强 RGB 基本持平，没有 AVID 上那种明显提升；帧级随机切分偏乐观、无 bird/负样本 FPR。详细：`exp-oafa-lite-uavcb-2026-12-27.md`。

### 7.3 系统当前状态

- **结果级融合（默认）+ OAFA-lite 特征级融合（可切换）**：高级设置页 `settings.html` 可选择引擎；特征级仅 fusion 模式生效，权重缺失/初始化失败回落结果级；
- tracker：`max(net,recent5)`、`TRACK_MIN_MOTION=0.06`、ghost 去重开启；实验见 `exp-tracker-motion-dedup-2026-12-27.md`；
- OAFA-lite AVID checkpoint 已部署；UAV-CB OAFA 权重在 `ml/weights/oafa_lite_uavcb.pt`（本地，未接入高级设置页）；
- 其他实验记录：`exp-avid-rgb-640-2026-12-17.md`、`exp-dual-fusion-2026-12-21.md`、`exp-ir-uavcb-transfer-2026-12-24.md`、`exp-4050-*.md` 等。
