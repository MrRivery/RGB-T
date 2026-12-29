# OAFA-lite 独立 holdout 复评（2026-12-24）

## 1. 目的与结论

按“独立 train/val 划分 + held-out 选轮次 + 最终 test 只看一次”的规范重新评估：

- **OAFA-lite**：只在 inner-fit 上训练；只在 inner-val 上选 epoch；只在官方 AVID val 上测一次；
- **现行方案**：保持已部署的 RGB/IR 权重和结果级 fusion 配置不重新训练，直接在同一官方 val 上评估；
- **没有覆盖任何已部署模型权重**。

结论：

> **OAFA-lite 在独立 test 上仍然优于 RGB-only 和结果级 fusion：mAP50 0.8250 / mAP50-95 0.3067 / recall@.25 0.8672，bird FPR 0。**

但相比之前“在全部 val 上选轮次”的结果（0.8300 / 0.2995），独立选择后 mAP50 略降、mAP95 上升；同时 `DRONE_087197` 等视频的短板仍然存在。

## 2. 数据划分

AVID 原始：

```text
train：102 视频 / 28,790 对（35 BIRD + 67 DRONE）
val  ：13 视频 / 3,250 帧（4 BIRD + 9 DRONE）
```

本次按**视频 ID**划分，不按帧划分；seed=20261224，分层保持 BIRD/DRONE 比例：

```text
inner_fit：87 视频 / 24,573 对（30 BIRD + 57 DRONE） → 训练
inner_val：15 视频 /  4,217 帧（5 BIRD + 10 DRONE） → 选 epoch
test     ：13 视频 /  3,250 帧（4 BIRD + 9 DRONE） → 最终只评估一次
```

划分文件：

```text
/home/wcwz/uav-train/oafa_exp/heldout/split.json
```

inner_val 视频：

```text
BIRD_00665, BIRD_01372, BIRD_01574, BIRD_01675, BIRD_03089
DRONE_002112, DRONE_004114, DRONE_007117, DRONE_013123,
DRONE_047157, DRONE_053163, DRONE_067177, DRONE_069179,
DRONE_074184, DRONE_075185
```

## 3. 训练设置（与旧 OAFA-lite 相同，仅数据划分改变）

```text
训练：inner_fit 24,573 对
输入：320×256
batch：32
epochs：8（保存 ep1..ep8）
optimizer：AdamW，lr=5e-4，weight_decay=1e-4
grad clip：1.0
增强：RGB/IR/标签同步随机水平翻转
冻结：RGB/IR YOLO11s backbone、RGB Detect head
训练：仅 offset predictor + fusion ProjectConv
GPU：L20，约 8.9 分钟
```

新产物路径（只读加载已部署 best.pt，不写回）：

```text
/home/wcwz/uav-train/oafa_exp/runs/oafa_holdout_s20261224_e8/
  ep1.pt ... ep8.pt / last.pt
```

## 4. inner-val 选轮次（只看 inner-val）

| epoch | mAP50 | mAP50-95 | recall@.25 | bird FPR | boxes@.25 |
|---:|---:|---:|---:|---:|---:|
| RGB-only baseline | 0.9468 | 0.4381 | 0.9481 | 1 | 2709 |
| **ep1** | **0.9431** | **0.4834** | 0.9299 | **0** | 2714 |
| ep2 | 0.9397 | 0.4647 | 0.9437 | 0 | 2715 |
| ep3 | 0.9294 | 0.4560 | 0.9407 | 0 | 2700 |
| ep4 | 0.9077 | 0.4262 | 0.9277 | 1 | 2711 |
| ep5 | 0.9108 | 0.4256 | 0.9236 | 0 | 2717 |
| ep6 | 0.8890 | 0.4155 | 0.9136 | 0 | 2738 |
| ep7 | 0.8532 | 0.3886 | 0.8992 | 0 | 2708 |
| ep8 | 0.8601 | 0.3874 | 0.9114 | 0 | 2731 |

选择规则：**mAP50-95 最高**。  
→ 选中 **ep1**；ep1 的 mAP50 也是最高。之后明显过拟合。

注意：inner-val 上 RGB-only 的 mAP50/recall 略高于 OAFA ep1，但 OAFA 的 mAP50-95 明显更高（0.4381 → 0.4834），所以按 mAP50-95 选 OAFA；这里也说明 inner-val 只有 15 个视频，存在噪声和分布差异。

## 5. 最终 test（官方 AVID val 13 视频，只测一次）

OAFA-lite 测试流程：

```text
选定的 ep1.pt
→ 官方 AVID val（13 视频 / 3,250 帧）
→ NMS conf=0.001, iou=0.45
→ mAP50 / mAP50-95 / recall@.25 / bird FPR
```

| 方法 | mAP50 | mAP50-95 | recall@.25 | bird FPR | boxes@.25 |
|---|---:|---:|---:|---:|---:|
| RGB-only YOLO11s 320 | 0.7765 | 0.2690 | 0.8322 | 0/1104 | 2097 |
| IR-only YOLO11s 320 | 0.4951 | 0.1200 | 0.5433 | 0/1104 | 1721 |
| **现行结果级 fusion** | **0.7811** | **0.2745** | **0.8616** | 0/1104 | 2432 |
| **OAFA-lite（inner-val 选 ep1）** | **0.8250** | **0.3067** | **0.8672** | **0/1104** | 2140 |
| 旧 OAFA-lite（全部 val 选 ep4，非独立） | 0.8300 | 0.2995 | 0.8765 | 0/1104 | 2128 |

相对 RGB-only：

```text
mAP50    +4.85
mAP50-95 +3.77
recall   +3.50
```

相对现行结果级 fusion：

```text
mAP50    +4.39
mAP50-95 +3.22
recall   +0.56
boxes    2140 vs 2432
```

相比“旧 OAFA-lite”（在官方 val 上选 ep4）：

```text
mAP50    0.8250 vs 0.8300（−0.50）
mAP50-95 0.3067 vs 0.2995（+0.72）
recall   0.8672 vs 0.8765（−0.93）
```

说明之前的 val-selected 报告确实有轻微乐观偏差，但 OAFA-lite 的总体优势仍然保留。

## 6. 逐视频 test recall

| 视频 | RGB-only | 现行 fusion | OAFA-lite ep1 |
|---|---:|---:|---:|
| DRONE_083193 | .9677 | 1.0000 | .9879 |
| DRONE_085195 | .9025 | .9025 | .9495 |
| DRONE_086196 | 1.0000 | 1.0000 | .9011 |
| DRONE_087197 | .5038 | .6880 | .4549 |
| DRONE_088198 | .8922 | .8879 | .9784 |
| DRONE_089199 | .8485 | .8485 | .8788 |
| DRONE_094204 | .6862 | .7234 | .8191 |
| DRONE_095205 | .7893 | .7893 | .9080 |
| DRONE_096206 | .8818 | .8818 | .9557 |

观察：

- OAFA-lite 在 `DRONE_085195`、`088198`、`094204`、`095205`、`096206` 等视频上明显提升；
- 在 `DRONE_087197` 上低于 RGB 和 fusion（.4549 vs .5038 / .6880）；
- 在 `DRONE_086196` 上低于 RGB/fusion（.9011 vs 1.0000）；
- 不能只看平均，正式上线/论文需报告 per-video 与 worst-case。

## 7. 对“现行方案”的口径说明

“现行方案”指当前部署的：

```text
AVID RGB YOLO11s 320 + AVID IR YOLO11s 320 + 结果级新 fusion
```

其 test 数字 0.7811/0.2745 来自 `fusion_exp/fusion_ab.json` 的 `new_all`，与 OAFA 评测使用同一个 `fusion_eval.eval_predictions` 口径。

但有一个必须说明的限制：

- 现行结果级 fusion 的阈值/匹配配置是在官方 AVID val 上选出来的；
- OAFA-lite 本轮没有用官方 val 选 epoch，而是在 inner-val 上选的；
- 所以现行方案的 test 数字本身也不是“从未接触过”的 test，可能偏乐观；即使如此，OAFA-lite 仍然更高。

另外：官方 AVID val 在更早的 fusion / EGAD / selector 实验中也已经被用于选型，所以严格意义上它不是全新的 blind test；本轮只能保证“OAFA-lite 新训练不接触 test”。要得到完全干净的 test，需要新的外部数据或提前锁定的 blind set。

## 8. 权重完整性

训练前后对已部署权重做 sha256：

```text
before:
43d74fa6443181e964ec19e8905fa0e32a296d48a6963ed5f28088def252ddb0  /home/wcwz/uav-train/runs/avid_rgb_single_y11s_320/weights/best.pt
dd968700af2139dff239be65152de9cb7165ef22a721253614b44e7241c221f5  /home/wcwz/uav-train/runs/avid_ir_single_y11s_320/weights/best.pt

after:
43d74fa6443181e964ec19e8905fa0e32a296d48a6963ed5f28088def252ddb0  (unchanged)
dd968700af2139dff239be65152de9cb7165ef22a721253614b44e7241c221f5  (unchanged)
```

结论：**已部署权重未被覆盖**。所有新权重只写入：

```text
/home/wcwz/uav-train/oafa_exp/runs/oafa_holdout_s20261224_e8/
```

## 9. 产物

```text
/home/wcwz/uav-train/oafa_exp/heldout/split.json
/home/wcwz/uav-train/oafa_exp/heldout/inner_val_ep1.json ... ep8.json
/home/wcwz/uav-train/oafa_exp/heldout/test_oaflite_ep1.json
/home/wcwz/uav-train/oafa_exp/heldout/baseline_rgb_inner_val.json
/home/wcwz/uav-train/oafa_exp/heldout/train.log
/home/wcwz/uav-train/oafa_exp/heldout/deployed_before.sha256
/home/wcwz/uav-train/oafa_exp/heldout/deployed_after.sha256
/home/wcwz/uav-train/oafa_exp/runs/oafa_holdout_s20261224_e8/ep1.pt
```

本地副本：

```text
.tmp/oafa_heldout/
```

## 10. 最终判断

按更严格的独立划分流程：

```text
OAFA-lite（独立选 ep1）：
  test mAP50      0.8250
  test mAP50-95   0.3067
  test recall25   0.8672
  bird FPR        0
```

对比：

```text
RGB-only：       0.7765 / 0.2690 / .8322
现行 fusion：    0.7811 / 0.2745 / .8616
旧 OAFA ep4：    0.8300 / 0.2995 / .8765（非独立选择）
```

**可以认为 OAFA-lite 的特征级融合在 AVID 上方向有效，但最终是否替换现行方案，还需要：**

1. 新外部 / 严格 blind test；
2. 修复或解释 `DRONE_087197` 的下降；
3. 多随机种子 + 多折交叉验证；
4. 完成端到端推理和告警链路验证；
5. 与现行结果级 fusion 的线上 A/B 对比。
