# UAV-CB → AVID IR 迁移 / 联合训练探索（2026-12-24）

## 结论先行

**这轮探索没有支持“用 UAV-CB 预训练 IR 后再迁移到 AVID”替换当前 IR。**

- **UAV-CB 初始化 + AVID 微调** 相比同数据同轮次的 COCO 初始化有提升，但仍明显低于当前已部署的 AVID IR；
- **UAV-CB + AVID 联合训练** 也没有超过当前 IR；
- 新 IR 的 **bird FPR 爆炸**（196–284 帧），是 UAV-CB 全部图像都有 drone、没有鸟类/空场景负样本导致的；
- 结果级 fusion 换用新 IR 后全部下降；**当前结果级 fusion 的 0.7815/0.2757 仍是最好**；
- 不替换已部署权重。当前线上继续使用原 `avid_ir_single_y11s_320` + 原 fusion。

## 1. 数据与训练设置

AVID 划分沿用上一轮的独立 split：

```text
AVID inner_fit：87 视频 / 24,573 对
AVID inner_val：15 视频 / 4,217 帧
AVID test：官方 val 13 视频 / 3,250 帧
```

UAV-CB：

```text
train：2,032 对（全部为 thermal IR）
val  ：679 对
test ：682 对
640×512；单类 drone；每张都有 drone，无背景/鸟负样本
```

UAV-CB 数据从服务器已有 `/mnt/sda/wcwz/data/dataset/UAV-CB.zip` 解压，临时转成 YOLO 格式；没有改动任何原始数据。

### 三个新 IR 实验

| 实验 | 初始化 | 训练数据 | 轮次 |
|---|---|---|---:|
| **control** | COCO `yolo11s.pt` | AVID inner_fit 24,573 | 20 |
| **transfer** | UAV-CB IR `ir_yolo11s_640.pt` | AVID inner_fit 24,573 | 20 |
| **joint** | UAV-CB IR `ir_yolo11s_640.pt` | AVID inner_fit + UAV-CB train（26,605） | 20 |

统一设置：

```text
imgsz=320, batch=32, Ultralytics YOLO 默认优化器, cos_lr=True, seed=0
save_period=1
UAV-CB 初始化/联合训练均只读加载，不写回原权重
```

训练产物：

```text
/home/wcwz/uav-train/ir_transfer_exp/runs/ir_control_inner_e20/
/home/wcwz/uav-train/ir_transfer_exp/runs/ir_uavcb_init_inner_e20/
/home/wcwz/uav-train/ir_transfer_exp/runs/ir_uavcb_init_joint_e20/
```

## 2. inner-val 选轮次（按 mAP50-95）

> 说明：本轮沿用前面 OAFA holdout 的规则，选轮次只使用 AVID inner-val；官方 val 只在选完后评估。

| 实验 | 最佳 mAP50-95 epoch | inner-val mAP50 | inner-val mAP50-95 | inner-val recall | mAP50 最佳 epoch |
|---|---:|---:|---:|---:|---:|
| control | ep6 | 0.6932 | **0.2698** | 0.7698 | ep7：0.7299 |
| transfer | ep4 | 0.6822 | **0.2672** | 0.6852 | ep6：0.7303 |
| joint | ep3 | 0.6606 | **0.2641** | 0.7895 | ep8：0.7327 |

- 三个实验的 inner-val mAP50-95 非常接近：0.2641–0.2698；
- 按事先定的 mAP50-95：选 **control ep6**、**transfer ep4**、**joint ep3**；
- 如果按 mAP50 选，会选 control ep7、transfer ep6、joint ep8；这两个指标给出的轮次差别很大，说明这些模型在 inner-val 上并不稳定。

## 3. AVID 官方 val test（严格只用于最终评估）

### 3.1 IR 单模态

| IR 模型 | 训练数据 | 测试 mAP50 | 测试 mAP50-95 | recall@.25 | bird FPR | boxes@.25 |
|---|---|---:|---:|---:|---:|---:|
| **当前部署 AVID IR**（`avid_ir_single_y11s_320`，60ep full train） | 28,790 对 | **0.4951** | **0.1200** | **0.5433** | **0** | 1721 |
| control（COCO init, inner-fit, 20ep） | 24,573 | 0.2149 | 0.0385 | 0.4432 | 235 | 2287 |
| **transfer（UAV-CB init, inner-fit, 20ep）** | 24,573 | **0.3613** | **0.0655** | **0.5643** | 196 | 2241 |
| joint（UAV-CB init, AVID+UAV-CB, 20ep） | 26,605 | 0.3358 | 0.0582 | 0.5760 | 284 | 2454 |

解读：

1. **UAV-CB 初始化比 COCO 初始化好**：transfer 0.3613/0.0655 vs control 0.2149/0.0385；mAP50 +14.6 个点；
2. **但都没超过当前 AVID IR**：当前 0.4951/0.1200，明显更高；
3. **bird FPR 是新问题**：control/transfer/joint 分别为 235 / 196 / 284 个 bird 帧误报；当前是 0；
4. **joint 也没有救回来**：即使混合了 AVID 的 bird 负样本，bird FPR 仍 284，mAP50 0.3358。

### 3.2 按 mAP50 选出的轮次（仅作稳健性参考）

| 实验 | epoch | test mAP50 | test mAP50-95 | recall | bird FPR |
|---|---:|---:|---:|---:|---:|
| transfer | ep6 | 0.2254 | 0.0392 | 0.4804 | 315 |
| joint | ep8 | 0.2581 | 0.0431 | 0.4856 | 2 |
| control | ep7 | 0.1715 | 0.0288 | 0.3905 | 18 |

按 mAP50 选出的轮次测试也远低于 mAP50-95 选出的轮次，进一步说明 inner-val 选轮次很不稳定。

> 重要：当前 IR 是 **full train + 60 epoch**，新实验是 **inner-fit + 20 epoch**。这不是严格同预算对比，不能据此断言“UAV-CB 预训练永远无效”；但在当前已有方案面前，**没有证据支持替换**。

## 4. 结果级 fusion 对比

当前结果级 fusion 的新配置为 `wbf_or_geomrgb`（`geom="rgb"`；此前 `fusion_ab.json` 的 `new_all` 为 0.7811/0.2745；用现有缓存复算为 0.7815/0.2757）。

| IR detections | fusion mAP50 | fusion mAP50-95 | recall@.25 | bird FPR | boxes@.25 |
|---|---:|---:|---:|---:|---:|
| **当前 IR（部署缓存）** | **0.7815** | **0.2757** | **0.8597** | **0** | 2488 |
| control ep6 | 0.7326 | 0.2524 | 0.8947 | 235 | 3450 |
| transfer ep4 | 0.7436 | 0.2603 | 0.8756 | 197 | 3061 |
| joint ep3 | 0.7602 | 0.2658 | 0.8863 | 284 | 3194 |

结论：

- 新 IR 虽然 **recall@.25 更高**（0.875–0.895 vs 0.860），但 **mAP 更低、bird FPR 高**；
- 结果级 fusion 不会固定“更多框更好”：新 IR 带来的鸟误报和低质量框拖低了 fusion；
- **当前结果级 fusion 仍是最好**；
- 此前 `fusion_ab` 的 `new_all` 0.7811/0.2745 和本轮复算 0.7815/0.2757 是同一 cache/配置的小差异；结论一致。

## 5. 为什么 UAV-CB 预训练反而伤 AVID

1. **UAV-CB 没有负样本**：3,393 张图全部有 drone；没有 bird、没有空背景。模型学到“热红外里亮斑/轮廓 = drone”，AVID 的鸟也是热亮点，于是产生大量 bird 误报。
2. **域差异大**：UAV-CB 是 640×512、近景、有清晰旋翼形状的无人机；AVID 是 320×256、8–16 px 小目标，很多只是一个亮点。UAV-CB 的“形状/纹理线索”在 AVID 不成立。
3. **预训练正偏置**：从 UAV-CB 初始化后，模型先验偏向“有 drone”；在 AVID 上低 score 的鸟也更容易过阈值。
4. **inner-val 与官方 val 分布差异**：inner-val 是从 AVID train 里划的 15 个视频，mAP 明显高于官方 val；用 inner-val 选出的 20 epoch 模型在 test 上大幅掉点（例如 transfer inner .73 → test .36）。
5. **联合训练并不能完全抵消**：UAV-CB 只有 2,032 张，AVID 有 24,573 张；正样本偏置和域差异仍在；bird FPR 仍高。
6. **当前 IR 用了 full train + 60 epoch**；新实验 inner-fit + 20 epoch，训练预算不足也可能是原因之一。

## 6. 建议

**当前不建议替换 IR / fusion。**

若要继续探索，优先做：

1. **同预算对照**：用 full AVID train + 60 epoch 重训 control 和 transfer，才可公平判断 UAV-CB 预训练价值；
2. **加负样本**：从 AVID bird 帧或背景池，在 UAV-CB 预训练阶段/联合阶段加入空 label 或 hard negative，重点压 bird FPR；
3. **降低预训练影响**：更低学习率、冻结 backbone 若干轮，或只加载部分层；
4. **按 bird FPR 做多目标选型**：不能只看 mAP50/mAP95；当前新 IR 的 bird FPR 196–284 不可接受；
5. **检查阈值/校准**：新 IR recall 更高但 score 分布偏正，需要重新校准阈值后再比较 fusion；
6. 若最终追求 AVID IR 提升，**先在 full train 上把 COCO baseline 重训到 60 epoch**，再比较 UAV-CB init，而不是拿 20 epoch 结果和 60 epoch 线上模型比。

## 7. 权重安全与产物

- 已部署 `avid_rgb_single_y11s_320/weights/best.pt` 和 `avid_ir_single_y11s_320/weights/best.pt` 未覆盖；
- 新训练只写到 `ir_transfer_exp/runs/`；
- 未修改 `fusion_exp/det_ir.pkl`、`fusion_exp/det_rgb.pkl`、`fusion_ab.json`；
- 新生成 IR detections 写在 `ir_transfer_exp/det_ir_*.pkl`；
- 新 fusion 结果写在 `ir_transfer_exp/fusion_*.json`。

产物：

```text
/home/wcwz/uav-train/ir_transfer_exp/
  datasets/
    avid_ir_inner/
    uavcb_yolo_ir/
    joint_ir/
  runs/ir_control_inner_e20/
  runs/ir_uavcb_init_inner_e20/
  runs/ir_uavcb_init_joint_e20/
  test_ir_old_correct.json
  test_ir_control_ep6.json
  test_ir_transfer_ep4.json
  test_ir_joint_ep3.json
  fusion_old_cache_check.json
  fusion_control_ep6.json
  fusion_transfer_ep4.json
  fusion_joint_ep3.json
  control.log / transfer.log / joint.log
```

本地副本：

```text
.tmp/ir_transfer_exp/
```

## 8. 数据修正说明

此前 `oafa_lite_eval.py --baseline ir` 有一个 bug：加载新 IR 权重后仍用 **RGB 的 Detect head** 做预测，导致之前报告里的 IR-only 数字 0.4372/0.0819 偏低。现已修正为使用 IR 自己的 head；修正后旧 IR test 为 **0.4951/0.1200**（与 `fusion_exp` cache 的 0.4985/0.1205 接近）。

- 不影响 OAFA-lite（共享 RGB head，本来就是对的）；
- 不影响 RGB-only；
- 不影响结果级 fusion（使用的是原始 `det_ir.pkl`，原始 cache 是用 IR head 生成的）。
