# OAFA-lite 在 UAV-CB 上的训练与测试报告（2026-12-27）

## 0. 结论摘要

在服务器 `10.246.3.3` 上用 **UAV-CB** 训练了 OAFA-lite 特征级融合模型，并完成了验证/测试和与同域 RGB 单模态的对照。

**主结果（frozen-head run，按 val mAP95 选 ep1）——UAV-CB test（682 帧 / 10 序列）：**

| 方法 | mAP50 | mAP50-95 | recall@.25 | precision proxy@.25 | boxes@.25 | 低阈值框数 |
|---|---:|---:|---:|---:|---:|---:|
| RGB-only（`rgb_yolo11s_960`，960×544） | 0.9664 | 0.6760 | 0.9370 | 0.9595 | 666 | 6122 |
| **OAFA-lite（frozen-head ep1）** | **0.9668** | **0.6790** | 0.9311 | 0.9724 | 653 | 2374 |

- OAFA-lite 在 mAP50（+0.04pp）、mAP95（+0.30pp）、precision proxy（+1.29pp）和输出框数（666→653）上略优于 RGB-only；
- recall 低 0.59pp（.9370→.9311）；
- **整体上与强 RGB 单模态基本持平，没有出现 AVID 上那种明显的 mAP 提升**；UAV-CB 域内 RGB 本身已很强（.9664 mAP50），特征级增益很小。
- 训练稳定性有明显的配置依赖：head+fusion 一起训（lr=1e-3，20 ep）在 ep10–13 出现崩溃/震荡；**frozen-head（只训 fusion，12 ep）稳定**。主结果取 frozen-head。

---

## 1. 环境与安全边界

- 服务器：`wcwz@10.246.3.3`（2×NVIDIA L20 49GB；训练时 GPU2 被其他用户占用，选择空闲的 **GPU0**）；
- 训练全部在独立目录：
  `/home/wcwz/uav-train/oafa_uavcb_exp_20261227/`
- 未修改：`/mnt/sda/wcwz/UAV-CB/` 原始数据、`/home/wcwz/uav-train/uavcb_exp_split/` 切分文件、任何已有权重/其他用户目录；
- 运行用 `CUDA_VISIBLE_DEVICES=0`、`nice -n 10`、`OMP_NUM_THREADS=4`、`MKL_NUM_THREADS=4`、`DataLoader workers=2`；
- 训练结束已确认进程退出，GPU0 回到 12 MiB / 0%（未占用其他用户资源）；没有改其他用户进程/数据。

---

## 2. 数据集与切分

- 数据：`/mnt/sda/wcwz/UAV-CB`（building / cloud / ground / powerline / vegetation；visible + thermal 成对）；
- 切分：沿用已有 `uavcb_exp_split`（图像级切分）：

| split | 对数 | 用途 |
|---|---:|---|
| train | 2032 | 训练 |
| val | 679 | 选 epoch（唯一选型依据） |
| test | 682 | 最终测试一次 |

- 输入：visible + thermal 都 resize 到 **960×544**，归一化到 [0,1]；训练集随机水平翻转；
- 标签：使用 visible 侧 JSON 标注（drone 单类）转 YOLO 归一化标签；OAFA 学习将 IR 特征对齐到 RGB 空间；
- 原始分辨率：visible 1920×1080，thermal 640×512（两者视场/标注坐标系并不完全一致）。因此**没有把 IR 单模态纳入同坐标对比**；本报告的对照是同一可见光标注空间、同一 960×544 输入的 RGB-only；
- 预置数据：`dataset_960x544/{train,val,test}/{rgb,ir,labels}`（由 `oafa_uavcb_prepare.py` 生成）。

**切分限制（重要）**：该 split 是帧级随机切分，同一段序列的不同帧会同时出现在 train/val/test；不是视频级/场景级划分，测得的 test 数值会偏乐观，不能等同于跨视频泛化。官方 AVID 实验那种 13-video 视频级划分在这里没有对应物。

---

## 3. 模型与训练配置

OAFA-lite（来自服务器已有 `oafa_exp/oafa_lite_train.py` 原型）：

```text
RGB YOLO11s -> P3/P4/P5 ─┐
                         ├─ 每尺度 offset 预测 → grid_sample 对齐 IR → 残差融合 → RGB Detect head
IR  YOLO11s -> P3/P4/P5 ─┘
```

- 初始化：UAV-CB 域权重 `rgb_yolo11s_960.pt` + `ir_yolo11s_640.pt`；
- backbone 冻结；channels=(128,256,512)；trainable 参数：
  - head+fusion：6,158,841；
  - frozen-head：仅 fusion；
- 输入 960×544，batch 16，AdamW lr=1e-3，weight_decay=1e-4，flip；
- loss：Ultralytics `v8DetectionLoss`，AMP fp16，GradScaler；seed=0；
- 训练脚本/日志/结果全部在独立实验目录。

### 3.1 两个训练配置

| 配置 | 训练参数 | 结果 | 说明 |
|---|---|---|---|
| A. `oafa_uavcb_e20` | head+fusion 可训，20 ep，11.7 min | loss 42.61→33.29；val 从 ep9 后震荡/崩溃；最佳 val ep1 | 训练不稳定；仅作对照 |
| **B. `oafa_uavcb_frozen_e12`**（主结果） | 冻结 RGB head，仅训 fusion，12 ep，6.5 min | loss 41.33→38.84；val 稳定 | **主结果**；按 val mAP95 选 ep1 |

配置 A 的 val mAP50 轨迹（部分 epoch）：

```text
ep1  .9664   ep5 .9253   ep9 .9412   ep10 .7416   ep11 .9323
ep12 .6238   ep13 .5394  ep15 .9541  ep18 .9495  ep20 .9390
```

配置 B 的 val（frozen-head）：

```text
ep1  .9653/.6747/.9264   ep3  .9640/.6729/.9337   ep6  .9654/.6701/.9337
ep8  .9656/.6632/.9308   ep9  .9628/.6685/.9323   ep12 .9658/.6641/.9367
RGB  .9657/.6701/.9264   （mAP50 / mAP95 / recall@.25）
```

> 选择规则：只在 val 上选 checkpoint；主结果取 frozen-head 中 **val mAP95 最高**的 ep1。
> test 只用于最终报告；表里另外列出 frozen ep6 / ep12 和 A 的 ep1 作为敏感性/对照，不参与选择。
> 注意：主结果 ep1 是最佳 val 的早期 checkpoint；它不是“最后 epoch”模型。

---

## 4. 最终测试结果（UAV-CB test，682 帧）

评测口径与之前 OAFA/AVID 报告一致：

- NMS conf=0.001、IoU=0.45、max_det=100；
- mAP50 / mAP50-95：IoU 0.50–0.95、步长 0.05，all-point 插值 AP（单类 drone）；
- recall@.25：conf≥0.25、IoU≥0.5 的逐图贪心匹配 TP / GT；
- precision proxy@.25 = TP / boxes@.25（单类、操作点近似值，不是完整 PR 曲线的 precision）。

| 方法 | mAP50 | mAP50-95 | recall@.25 | precision proxy | boxes@.25 | 低阈值框数 |
|---|---:|---:|---:|---:|---:|---:|
| RGB-only（UAV-CB 域权重，960×544） | 0.9664 | 0.6760 | **0.9370** | 0.9595 | 666 | 6122 |
| **OAFA-lite frozen ep1（主结果）** | **0.9668** | **0.6790** | 0.9311 | **0.9724** | **653** | 2374 |
| OAFA-lite frozen ep6 | 0.9658 | 0.6773 | 0.9340 | 0.9755 | 653 | 2352 |
| OAFA-lite frozen ep12 | 0.9629 | 0.6772 | 0.9399 | 0.9482 | 676 | 3880 |
| OAFA-lite A-run ep1（高召回变体） | 0.9669 | 0.6645 | **0.9545** | 0.8600 | 757 | 36982 |

### 4.1 主结果细节

- 主结果：frozen-head ep1（val：mAP50 .9653 / mAP95 .6747 / recall .9264 / precision proxy .9632 / boxes 653）；
- test：mAP50 .9668 / mAP95 .6790 / recall .9311 / precision proxy .9724 / boxes 653；
- 相对 RGB-only：mAP50 +0.0004，mAP95 +0.0030，recall −0.0059，precision proxy +0.0129，boxes −13；
- 逐序列 recall（test）：

```text
cloud_visible_1      .9877   ground_visible_1     1.0000
powerline_visible_1  .9670   powerline_visible_2  .9500
building_visible_1   .9487   building_visible_2   .9318
vegetation_visible_2 .9318   cloud_visible_2      .9143
vegetation_visible_1 .8540   ground_visible_2     .8333
```

最低是 `ground_visible_2` .8333 与 `vegetation_visible_1` .8540；与 RGB-only 的弱项一致（RGB-only 对应 .8889 / .8613）。

### 4.2 对照/敏感性说明

- **A-run ep1**：recall 最高（.9545，+1.75pp），但 precision proxy 跌到 .86、boxes@.25 757、低阈值框 36,982；说明 head+fusion 一起训虽然能拉高召回，但代价是大量低分框/精度下降，且训练不稳定；
- **frozen ep6**：precision proxy 最高（.9755），recall .9340；与主结果差别很小；
- **frozen ep12**：mAP50 略低（.9629）、recall .9399；
- 结论：OAFA-lite 在 UAV-CB 域内**没有稳定的显著增益**；frozen-head 版本更稳、精度略好/召回略低，和强 RGB 基线基本持平。

---

## 5. 与历史 AVID OAFA-lite 对照（仅参考，不可直接横比）

| 域 | 方法 | mAP50 | mAP95 | recall@.25 | 备注 |
|---|---|---:|---:|---:|---|
| AVID val（13 视频/3250 帧） | 结果级 fusion | 0.7811 | 0.2745 | 0.8616 | 旧报告 |
| AVID val | OAFA-lite ep1 | 0.8250 | 0.3067 | 0.8672 | 旧报告；独立 holdout 选型 |
| UAV-CB test（682 帧） | RGB-only | 0.9664 | 0.6760 | 0.9370 | 本报告 |
| UAV-CB test | OAFA-lite frozen ep1 | 0.9668 | 0.6790 | 0.9311 | 本报告 |

UAV-CB 本身比 AVID 容易得多（同域强 RGB .966 mAP50），OAFA-lite 的融合增益空间很小；两个数据集不能直接比较绝对值。

---

## 6. 产物与复现

服务器实验目录：

```text
/home/wcwz/uav-train/oafa_uavcb_exp_20261227/
├── dataset_960x544/                    # 3393 对 RGB/IR + YOLO labels
├── oafa_uavcb_prepare.py
├── oafa_uavcb_train.py
├── oafa_uavcb_eval.py
├── runs/oafa_uavcb_e20/                # A 配置（20 ep）
├── runs/oafa_uavcb_frozen_e12/         # B 配置（12 ep）
├── runs/oafa_uavcb_e20.log
├── runs/oafa_uavcb_frozen_e12.log
└── evals/                              # val sweep + test JSON
```

- 主 checkpoint：服务器
  `/home/wcwz/uav-train/oafa_uavcb_exp_20261227/runs/oafa_uavcb_frozen_e12/ep1.pt`
- 本地副本：`ml/weights/oafa_lite_uavcb.pt`（`*.pt` 被 gitignore，不进 git；93 MB）；
- 评测结果：`docs/exp-oafa-lite-uavcb-test.json`、`docs/exp-oafa-lite-uavcb-val.json`；
- 训练日志：`docs/oafa-lite-uavcb-train-main.log`、`docs/oafa-lite-uavcb-train-frozen.log`；
- 训练/评测脚本：`ml/oafa_uavcb_{prepare,train,eval}.py`。

复现（服务器，约 6.5 分钟 frozen-head）：

```bash
cd /home/wcwz/uav-train/oafa_uavcb_exp_20261227
CUDA_VISIBLE_DEVICES=0 nice -n 10 \
  /mnt/sda/wcwz/anaconda3/envs/uav-train/bin/python oafa_uavcb_train.py \
  --out runs/oafa_uavcb_frozen_e12 --epochs 12 --freeze-head

CUDA_VISIBLE_DEVICES=1 nice -n 10 \
  /mnt/sda/wcwz/anaconda3/envs/uav-train/bin/python oafa_uavcb_eval.py \
  --ckpt runs/oafa_uavcb_frozen_e12/ep1.pt --split test \
  --out evals/frozen_ep1_test.json
```

---

## 7. 限制与建议

1. **切分偏乐观**：`uavcb_exp_split` 是帧级随机切分，同序列帧跨 split；要得到严格泛化结论应做视频级划分（保留整段序列）并重跑。
2. **无 bird/背景负样本**：UAV-CB 全是 drone 帧，未测 FPR；本项目此前 AVID 的 bird FPR 不适用于 UAV-CB。
3. **IR 单模态未同坐标比较**：thermal 640×512 与 visible 1920×1080 视场/标注不同；本报告的对照是 RGB-only；IR-only 不能直接拿 visible 标签评。
4. **主结果与 RGB-only 基本持平**：mAP95 略升、recall 略降；没有足够证据说 OAFA-lite 在 UAV-CB 上稳定优于 RGB。若要继续，建议先做视频级切分 + 冻结 head/更低学习率 + 多随机种子复核，再考虑替代/并列默认引擎。
5. 本次未把 UAV-CB OAFA 权重接入系统高级设置页（当前系统已有 AVID OAFA-lite）；权重已落在本地 `ml/weights/oafa_lite_uavcb.pt` 供后续接入。
