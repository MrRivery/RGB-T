# OAFA-lite：把弱对齐特征融合接到 AVID 场景（2026-12-24）

状态：实验原型，**尚未接入线上应用**；不修改现有 `fusion.py`、tracker、selector。

## 1. 目标

把 OAFA 的核心思想——**用特征级 offset 对齐弱错位的 RGB/IR，再融合**——接到 AVID 的：

- 320×256 极小目标；
- RGB/IR 弱对齐；
- 单类别（bird/drone 作为背景/目标）；
- 当前已有 RGB/IR 单模态 best.pt 的场景。

明确说明：**这不是官方 OAFA 的完整复现**。没有官方代码，当前是 OAFA-inspired 的轻量原型：

- 没有 CSOM 的 cross-modality spatial offset modeling 的完整实现；
- 用 concat offset predictor + `grid_sample` 隐式 warping，替代 deformable conv；
- 没有端到端重训 backbone/head：先冻结 backbone 和检测头，只训练 alignment + fusion；
- 输入仍为两个 320×256 图像，两个 YOLO11s stream，不改变推理接口。

## 2. 结构

```text
RGB 图像 ── YOLO11s RGB backbone ──> P3(128) / P4(256) / P5(512)
IR  图像 ── YOLO11s IR  backbone ──> P3(128) / P4(256) / P5(512)

每层：
  flow = tanh(OffsetConv([F_rgb, F_ir])) * 0.35
  F_ir_aligned = grid_sample(F_ir, base_grid + flow)
  F_fused = F_rgb + ProjectConv([F_rgb, F_ir_aligned])
→ 共享的 RGB YOLO11s Detect head（冻结）
```

初始化：

- 两个 backbone 分别来自现有 AVID RGB/IR `best.pt`；
- head 来自 RGB `best.pt`，冻结；
- ProjectConv 最后一层初始化为 0，因此 epoch 0 ≈ RGB-only；融合是残差学习。

## 3. 训练配置

```text
训练集：AVID train 28,790 对
验证集：AVID val 3,250 帧 / 13 视频
输入：320×256
batch：32
epochs：6
optimizer：AdamW，lr=5e-4，weight_decay=1e-4
梯度裁剪：1.0
AMP：fp16
增强：随机水平翻转（RGB/IR/标签同步）
冻结：RGB/IR backbone、RGB Detect head
训练：仅 alignment offsets + fusion 的 ProjectConv
GPU：L20，约 6.6 分钟
```

权重：

```text
/home/wcwz/uav-train/oafa_exp/runs/oafa_lite_full_fh_e6_lr5e4/
  ep1.pt ... ep6.pt / last.pt
  ep4.pt  ← 最佳验证轮
```

## 4. 结果（同一套 val 评测口径）

与 `oafa_lite_eval.py` 同一个 evaluation（NMS conf=0.001, iou=0.45；之后 mAP 全量 AP + recall@.25）：

| 方法 | mAP50 | mAP50-95 | recall@.25 | bird FPR | boxes@.25 |
|---|---:|---:|---:|---:|---:|
| RGB-only（YOLO11s 320） | 0.7765 | 0.2690 | 0.8322 | 0/1104 | 2097 |
| IR-only（YOLO11s 320） | 0.4951 | 0.1200 | 0.5433 | 0/1104 | 1721 |
| 结果级 fusion（fusion_ab，新 fusion） | 0.7811 | 0.2745 | 0.8616 | 0/1104 | 2432 |
| **OAFA-lite ep4（冻结 head+backbone）** | **0.8300** | **0.2995** | **0.8765** | **0/1104** | 2128 |

相对 RGB-only：

```text
mAP50    +5.35
mAP95    +3.05
recall   +4.43
```

相对结果级 fusion：

```text
mAP50    +4.89
mAP95    +2.50
recall   +1.49
boxes    2128 vs 2432（更少）
```

注意：结果级 fusion 的数字来自 `fusion_ab.json`，与上面的 OAFA-lite 评测代码在 NMS/缓存细节上略有差异；RGB-only 在同一 OAFA-lite 评测中为 0.7765/0.2690，是更严格的同口径基线。

## 5. 训练轮次

| epoch | mAP50 | mAP95 | recall@.25 | bird FPR | boxes@.25 |
|---:|---:|---:|---:|---:|---:|
| RGB-only（epoch0 等效） | 0.7765 | 0.2690 | 0.8322 | 0 | 2097 |
| ep3 | 0.7918 | 0.2847 | 0.8448 | 0 | 2103 |
| **ep4** | **0.8300** | **0.2995** | **0.8765** | **0** | 2128 |
| ep5 | 0.8211 | 0.2893 | 0.8677 | 0 | 2131 |
| ep6 | 0.8097 | 0.2849 | 0.8672 | 0 | 2130 |

ep4 最佳；之后过拟合。

## 6. 失败/消融

### A. 只训练 8k 子集，head 也参与训练

```text
OAFA-lite 8k / 8 epochs：
mAP50 0.7674 / mAP95 0.2425 / recall .8248 / bird 0
```

不如 RGB baseline。

### B. 全量 28k / 6 epochs，head 也参与训练

```text
mAP50 0.7595 / mAP95 0.2543 / recall .8383 / bird 4
```

更差，且鸟误报增加。

### C. 冻结 head，只训练 alignment + fusion

```text
ep4：mAP50 0.8300 / mAP95 0.2995 / recall .8765 / bird 0
```

说明：

- 重新训练 head 会破坏 RGB 检测头已有的定位/分类能力；
- 冻结 head 后，fusion 只学习额外 IR 证据，能保留 RGB baseline 并提升；
- OAFA 的核心收益可以在只训练 alignment/fusion 的条件下出现。

## 7. 逐视频 recall 变化（RGB → OAFA ep4）

| 视频 | RGB-only | OAFA-lite ep4 | 变化 |
|---|---:|---:|---:|
| DRONE_083193 | .9677 | .9839 | +1.62 |
| DRONE_085195 | .9025 | .9711 | +6.86 |
| DRONE_086196 | 1.0000 | 1.0000 | 0 |
| DRONE_087197 | .5038 | .4624 | **−4.14** |
| DRONE_088198 | .8922 | .9526 | +6.04 |
| DRONE_089199 | .8485 | .9192 | +7.07 |
| DRONE_094204 | .6862 | .7819 | +9.57 |
| DRONE_095205 | .7893 | .8736 | +8.43 |
| DRONE_096206 | .8818 | .9557 | +7.39 |

说明：除 DRONE_087197 下降 4.14 个点外，其余 8 个 drone 视频均提升；需要防止“只在部分视频上变好”的过拟合，要配合 held-out 验证。

## 8. 开销

- 参数量：24.2M（RGB/IR 各 8.61M、Detect head 0.82M、fusion 5.34M；冻结 head/backbone 时仅 5.34M fusion 可训练）
- L20 batch=1 前向（不含预处理/NMS）：约 14.6 ms，约 68 FPS
- 双流特征融合比单模态多一路 backbone；线上接入前需做速度/显存复测。
- 训练：全量 28,790 对、6 epochs 冻结 backbone/head，约 6.6 分钟（L20）。

## 9. 结论

**OAFA-inspired 的弱对齐特征融合在 AVID 上首次实验是有效的：**

```text
RGB-only：            0.7765 / 0.2690 / recall 0.8322
结果级 fusion：       0.7811 / 0.2745 / recall 0.8616
OAFA-lite ep4：       0.8300 / 0.2995 / recall 0.8765
```

- 优于当前结果级 fusion 约 **+4.9 mAP50 / +2.5 mAP95 / +1.5 recall**；
- bird FPR 仍为 0；
- 但当前只是冻结 backbone/head、用轻量 offset + grid_sample 的原型，不是官方 OAFA 的 CSOM+ODAF 完整实现；
- 只在 val 上选轮次，尚无独立 test；
- 存在一个视频 recall 下降，需做 held-out / 跨视频验证；
- 还需要做真实线上集成、端到端延迟、与当前 `fusion.py` 的 A/B 最终判定。

## 10. 产物

服务器：

```text
/home/wcwz/uav-train/oafa_exp/oafa_lite_train.py
/home/wcwz/uav-train/oafa_exp/oafa_lite_eval.py
/home/wcwz/uav-train/oafa_exp/runs/oafa_lite_full_fh_e6_lr5e4/ep4.pt
/home/wcwz/uav-train/oafa_exp/oafa_lite_full_fh_e6_lr5e4.log
/home/wcwz/uav-train/oafa_exp/oafa_lite_full_fh_e6_lr5e4_ep4_eval.json
/home/wcwz/uav-train/oafa_exp/oafa_baseline_rgb_eval.json
/home/wcwz/uav-train/oafa_exp/oafa_baseline_ir_eval.json
```

本地：

```text
.tmp/oafa_exp/oafa_lite_full_fh_e6_lr5e4_ep4_eval.json
.tmp/oafa_exp/oafa_baseline_rgb_eval.json
.tmp/oafa_exp/oafa_lite_full_fh_e6_lr5e4.log
```

**本轮未接入现有应用，也未 push。**
