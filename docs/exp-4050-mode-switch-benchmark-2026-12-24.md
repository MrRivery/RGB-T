# RTX 4050 Laptop：模式来回切换延时测试（2026-12-24）

## 1. 测试环境

```text
GPU: NVIDIA GeForce RTX 4050 Laptop GPU, 6141 MiB
测试前显存占用: 约 2.5 GB（桌面/其他进程）
容器: api 镜像 uav-alert-api:dev，GPU 透传
输入: AVID val 视频片段，320×256（原始 640×512 缩到 320×256）
帧数: 97 帧 × 重复 3 次 = 291 帧
播放帧率: 原始 AVID 片段为 25 fps → 单帧预算 40 ms
参考: 30 fps 单帧预算 33.3 ms
batch=1
```

测试只覆盖：

```text
image preprocess
+ detector/backbone forward
+ NMS
+ 结果级 fusion 的 fuse_boxes（仅 current 方案）
```

**不包含**：视频解码、DB 写入、JPEG 快照、tracker、selector 的段评估、WebSocket 推送。

因此数字比完整任务 pipeline 更乐观；用于判断“推理本身是否会低于播放速度”和相对开销。

## 2. 方案

### current

实际 `app.services.detector.get_detector` + `app.services.fusion.fuse_boxes`，使用当前部署的 AVID RGB/IR 权重和配置。

### OAFA-lite

使用上一轮独立 holdout 选出的 `oafa_holdout_s20261224_e8/ep1.pt`：

```text
RGB/IR 各一个 YOLO11s backbone/neck
+ fusion 5.34M
+ shared RGB Detect head
```

对比两种精度路径：

- `autocast`：FP32 权重 + AMP autocast；
- `half`：整个 wrapper `.half()` + FP16 输入（更接近当前部署的 FP16 推理）。

### 切换模式

```text
rgb       : 全程单 RGB
ir        : 全程单 IR
fusion    : 全程 fusion
switch50  : 50 帧 rgb → 50 帧 fusion → 50 帧 rgb ...
switch25  : 25 帧 rgb ↔ 25 帧 fusion（比 selector 实际更快）
switch10  : 10 帧 rgb ↔ 10 帧 fusion（压力测试）
```

`switch50` 接近当前 selector 的最短保持（50 帧）；`switch25`/`switch10` 比实际 selector 更激进。

每个模式先 warmup 3 次再计时；OAFA 的 `cold first` 单独记录。

---

# 3. 结果：current 结果级 fusion

| 模式 | mean | p50 | p95 | p99 | max | 平均 FPS | >40ms | >33.3ms |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| rgb | 10.65 | 9.24 | 18.64 | 19.22 | 22.98 | 93.9 | 0 | 0 |
| ir | 10.74 | 9.08 | 18.96 | 19.49 | 21.25 | 93.1 | 0 | 0 |
| fusion | 20.52 | 18.17 | 31.58 | 36.70 | 37.23 | 48.7 | 0 | 11/291 |
| **switch50** | **15.07** | 16.16 | 27.45 | 34.35 | 35.81 | **66.4** | **0** | 7/291 |
| **switch25** | **14.91** | 16.25 | 30.15 | 35.79 | 36.02 | **67.1** | **0** | 8/291 |
| **switch10** | **15.58** | 16.36 | 28.95 | 35.50 | 37.14 | **64.2** | **0** | 8/291 |

结论：

- 25 fps（40ms）下：**所有切换模式都没有任何一帧超过 40ms**，最大 35.8ms；
- 平均 FPS：**64–67 FPS**，远高于 25 fps；
- 30 fps（33.3ms）下：融合帧偶发超过 33ms（整体 7–11/291），但平均仍 64–67 FPS；
- 来回切换的均值比“全 fusion”低（15ms vs 20.5ms），比两模式简单加权（约 15.6ms）没有额外惩罚。

---

# 4. 结果：OAFA-lite（autocast）

| 模式 | mean | p50 | p95 | p99 | max | 平均 FPS | >40ms | >33.3ms |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| rgb | 16.39 | 15.49 | 22.21 | 28.08 | 29.53 | 61.0 | 0 | 0 |
| ir | 16.23 | 15.56 | 20.91 | 28.59 | 33.13 | 61.6 | 0 | 0 |
| fusion | 28.53 | 26.83 | 44.99 | 50.94 | 54.47 | 35.0 | 22/291 | 35/291 |
| **switch50** | 22.94 | 23.30 | 32.27 | 41.87 | 48.64 | 43.6 | 5/291 | 12/291 |
| **switch25** | 22.61 | 22.55 | 32.12 | 47.54 | 54.16 | 44.2 | 5/291 | 9/291 |
| **switch10** | 22.93 | 23.81 | 35.24 | 46.93 | 60.21 | 43.6 | 9/291 | 20/291 |

---

# 5. 结果：OAFA-lite（FP16 / half）

这是更接近正式接入的 OAFA-lite 版本。

| 模式 | mean | p50 | p95 | p99 | max | 平均 FPS | >40ms | >33.3ms |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| rgb | 17.04 | 16.10 | 25.21 | 29.92 | 41.92 | 58.7 | 1/291 | 2/291 |
| ir | 16.90 | 15.80 | 24.70 | 30.93 | 33.57 | 59.2 | 0 | 1/291 |
| fusion | 26.24 | 25.43 | 34.18 | 43.93 | 54.21 | 38.1 | 5/291 | 22/291 |
| **switch50** | **20.31** | 21.42 | 28.18 | 32.60 | 50.00 | **49.2** | **2/291** | 3/291 |
| **switch25** | **19.98** | 19.69 | 26.79 | 28.62 | 58.77 | **50.1** | **1/291** | 2/291 |
| **switch10** | **20.59** | 21.41 | 27.59 | 35.72 | 48.18 | **48.6** | **1/291** | 6/291 |

冷启动（第一次调用，未 warmup）：

```text
OAFA half:
  rgb    : 1370.55 ms
  ir     :   21.89 ms
  fusion :   83.56 ms
```

第一次进入 fusion 有约 **84ms** 的冷启动尖峰；正式接入必须在启动时预热三种模式。

---

# 6. 关键对比

## 6.1 平均速度

| 方案 | switch50 平均 | 平均 FPS | 相对 25fps |
|---|---:|---:|---|
| current 结果级 fusion | 15.07ms | 66.4 | 256% |
| OAFA-lite half | 20.31ms | 49.2 | 197% |
| OAFA-lite autocast | 22.94ms | 43.6 | 174% |

平均都高于 25 fps；OAFA-lite 在 4050 上比 current 结果级 fusion 慢：

```text
switch50: 20.31ms vs 15.07ms（+5.24ms，约 +35%）
```

## 6.2 是否会低于播放速度

### 25 fps（40ms 预算）

- **current**：所有切换模式 **0 帧 >40ms**，最坏 35.8ms；不会低于播放速度；
- **OAFA half**：切换模式 **1–2/291 帧 >40ms**（约 0.3–0.7%），最坏 50–59ms；平均不低，但**偶发单帧**可能造成播放抖动/缓冲不足；
- **OAFA autocast**：5–9/291 >40ms，尾延迟更明显。

### 30 fps（33.3ms 预算）

- current：switch 7–8/291 帧 >33.3ms，平均 64–67 FPS；
- OAFA half：switch 2–6/291 帧 >33.3ms，平均 48–50 FPS；
- 两者都不是严格的“每帧 <33.3ms”，但平均足以超过 30fps；若播放器没有缓冲，偶发合帧会让 buffer 增长/回放抖动。

## 6.3 切换本身有没有额外惩罚

- current：
  ```text
  rgb 10.65ms，fusion 20.52ms
  50/50 加权平均约 15.59ms
  实测 switch50 15.07ms
  ```
  → 没有观察到切换额外开销；单模态帧会把平均拉低。

- OAFA half：
  ```text
  rgb 17.04ms，fusion 26.24ms
  50/50 加权平均约 21.64ms
  实测 switch50 20.31ms
  ```
  → 也没有明显切换惩罚；平均低于加权值，更多是 GPU 频率/测量波动。

**因此“反复切换”本身不是主要问题；主要问题是 OAFA-lite 的 fusion 帧比 current 结果级 fusion 更慢。**

---

# 7. 与 L20 结果的差异

之前在 L20 上单独测过：

```text
OAFA-lite: 17.3ms
current result: 20.4ms
```

当时 OAFA-lite 略快。但在 RTX 4050 Laptop 6GB 上复测：

```text
OAFA-lite fusion (half): 26.24ms
current result fusion:   20.52ms
```

结论反转，原因可能包括：

- 4050 算力/显存明显小于 L20；
- 测试时本机 2.5GB 显存已被占用；
- current 使用 `UAVDetector.predict` 的优化路径；OAFA-lite 是研究原型，自定义 `features`/wrapper 路径可能还没优化；
- OAFA-lite 的单模态路径也比 current 慢（17ms vs 10.7ms），说明不只是 fusion 的问题，而是原型实现/精度路径差异。

因此不能把 L20 的“无额外开销”结论直接推广到 4050。

---

# 8. 建议

## 如果继续使用 current 结果级 fusion

- 4050 上切换安全：25fps 无超预算帧；
- 30fps 偶发合帧但没有持续低于；
- 不需要因为切换限制模式切换。

## 如果要在 4050 上接 OAFA-lite

需要先优化，不建议直接替换：

1. **使用 FP16**：autocast 版本明显慢于 half（switch50 22.9ms → 20.3ms）；
2. **共享现有 RGB/IR 模型**，避免重复加载/重复预处理；
3. **启动时预热所有三种模式**，否则第一次 fusion 约 84ms；
4. **优化 wrapper 的 forward 路径**：
   - `features` 循环改为直接的 fused/埋点 forward；
   - 避免不必要的数据拷贝/同步；
   - 确认当前 `UAVDetector` 的 `quantize=16` 路径能否复用；
5. **加入小 buffer/阈值**：40ms 预算下，偶发 50ms 帧需要 buffer 吸收；
6. **保留 result fusion fallback**：如果 4050 端出现持续低于播放，可以回退到 current。
7. **以真实完整 pipeline 复测**：本测试不含视频解码、DB、JPEG、tracker；真实应用还需加这些开销。

---

# 9. 最终结论

> **在 RTX 4050 Laptop 上，当前结果级 fusion 的来回切换不会低于 25fps 播放速度：switch50 平均 15.1ms / 66.4 FPS，最坏 35.8ms，0 帧超过 40ms。**
>
> **OAFA-lite 原型在 4050 上比 current 更慢：switch50 平均 20.3ms / 49.2 FPS（half），平均仍高于 25fps，但有 1–2/291 帧超过 40ms、最坏约 50–59ms；全 fusion 更差（26.2ms，5/291 帧超 40ms）。切换本身不是瓶颈，OAFA-lite 的 fusion 帧开销和原型实现才是。**

复现脚本：

```text
.tmp/oafa_local/bench_local_switch.py
```

测试产物：

```text
uav-alert-system/data/uploads/bench/frames_rgb.npy
uav-alert-system/data/uploads/bench/frames_ir.npy
```

（只读权重；未修改已部署模型。）
