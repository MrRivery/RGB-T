# 前端问题修复记录（2026-12-27 · 最终归并版）

- 分支：`feature/predictive-roi-tracking`
- 前端缓存版本：`v=20261229c`（修改静态资源后需 `Ctrl+F5`）
- 本地服务：Web `http://127.0.0.1:17880`，API `http://127.0.0.1:17800`
- 环境：本机 RTX 4050 + Docker

> **文档说明**
> 本文件是按最终实现状态归并后的版本，替代此前按时间逐条追加的中间记录。
> 被后续方案取代的过程（例如 canvas→SVG、箭头→虚线→B+C、手绘→Twemoji 素材等）不再逐条保留，完整历史见 git history。
>
> 相关文档：
> - `docs/trajectory-visualization-options-2026-12-27.md`：轨迹可视化调研、4 种方案对比与最终选型
> - `docs/trajectory-options-2026-12-27.html` / `.png`：对比图
> - `docs/feature-predictive-roi-tracking.md`：tracker / 轨迹门控与前端落地状态
> - `docs/api.md`：接口字段（含 8.3 报警展示附加字段）
> - `docs/frontend.md`：前端总体说明（第 8 节为本次增强）
> - `docs/advanced-settings.md`：管理员高级设置页、参数注册表与特征级 OAFA-lite 接入状态

---

## 1. 播放处理结束后不再黑屏刷新

**原现象**
上传视频流式处理时，处理完成的一刻页面黑屏并整页刷新，视频回到开头。

**最终实现**
- `task.js` 的 `finishLive()` 不再调用 `window.location.reload()`，改为原地收尾：
  - 重新拉取最终任务、frames、detections；
  - 原地更新状态、处理帧数、耗时、取消按钮、overlay、进度和帧区间；
  - 解除视频可播放边界，必要时恢复播放；
  - 清理轮询/定时器。
- 处理结束后视频保持在原位置，不黑屏、不刷新。

**验证**
任务 205（273 帧 / 25fps / 11 秒）：处理中为“执行中”，完成后原地变为“成功”，播放位置从 00:02 继续到 00:10，没有回到 00:00。

**关键提交**

```text
9d1186d fix(task): finalize live processing in place without reloading or black flash
```

---

## 2. 报警缩略图：区域/检测框/放大窗 + 点击定位报警帧

**原现象**
- 首页“报警情况”缩略图只有原始帧，没有警戒区域和识别框；
- 点击报警卡片进入任务页后视频自动播放，没有停在报警帧。

**最终实现**

### 2.1 报警缩略图

- 后端 `/api/alerts` 增加展示用字段（见 `api.md` 8.3）：
  - `region_name / region_shape_type / region_points`；
  - `bbox / bbox_score / bbox_class`；
  - `track_id / track_points / media_width / media_height`。
- `home.js` 的 `drawAlertThumb()` 在缩略图上绘制：
  - 橙色警戒区域（半透明填充 + 轮廓 + 区域名）；
  - 红色检测框、置信度、`侵入`标记；
  - 左上角 `2.0×` 无人机放大窗：从原始帧裁剪放大（不叠区域/框），红引线连接原检测框。
- 仍支持原有 `合并重叠框`、报警归并等逻辑。

### 2.2 点击报警卡片定位报警帧

- 卡片跳转：

```text
task.html?id=<task_id>&frame=<frame_index>
```

- `task.js` 读取 `frame` 参数后：
  - 视频 `loadedmetadata` 后暂停并跳到报警帧；
  - 显示“已定位到报警帧 N”；
  - 按钮显示“播放”；
  - 再点播放后按正常视频逻辑播放。

**验证**
任务 205，帧 5：
- 缩略图：橙色区域、红色检测框、`0.78 侵入`、`2.0×` 放大窗和引线；
- 点击卡片进入任务页后停在帧 5，角标“已定位到报警帧 5”；
- `region_points` 兼容多边形/矩形；无区域时仍有 bbox 兜底。

**关键提交**

```text
15cf64d fix(alerts): render region and detection on thumbnails; open task at alert frame paused
fca3cae feat(alerts): add drone zoom inset to alert thumbnails
```

---

## 3. 上一帧 / 下一帧长按加速

**需求**
长按“上一帧/下一帧”时连续步进，并且越按越快；短按仍只走 1 帧。

**最终实现**
- `task.js` 的 `bindStepButton()`：
  - 短按 → 1 帧；
  - 长按按下即走 1 帧，330ms 后进入连续步进；
  - 初始间隔 230ms，每次 ×0.82，下限 45ms；
  - `pointerup / pointercancel / lostpointercapture` 停止；
  - `pointer capture` 支持触屏；长按期间按钮 `.is-holding` 高亮；
  - 到已处理边界时静默停在边界，不反复弹 toast；
  - 键盘 click 仍可单步。

**验证**
任务 205：
- 帧 5 长按“下一帧”约 2.2s → 帧 37；
- 短按“上一帧” → 帧 36；
- 视频保持暂停，按钮显示“播放”。

**关键提交**

```text
b8decab feat(task): long-press frame stepping with gradual acceleration
```

---

## 4. 进度条 + 侧边帧滑块：悬停带框预览

### 4.1 底部进度条 seek preview

**需求**
鼠标悬停在进度条上时，像视频网站一样显示待跳转位置的缩略图。

**最终实现**
- `task.js` 的 seek preview：
  - 悬停底部进度条时，在光标上方显示 `160×128` 预览窗；
  - 显示 `mm:ss` + 帧号；
  - 预览使用独立的静音 `<video>`（同一个 blob URL），不播放、不影响主播放器；
  - 预览帧上叠加：
    - 橙色警戒区域；
    - 检测框（confirmed 绿/侵入红、tentative 橙色虚线、static 灰色虚线）；
    - 状态/分数标签；
    - compact 版轨迹；
  - 播放中预览时间被限制在已处理边界内；
  - 35ms 防抖已去掉，改为**预加载 + latest-wins**：
    - 页面初始化时提前加载隐藏的预览视频；
    - 同一时刻只允许一个 seek 在途；
    - seek 期间移动只记录最新位置，`seeked` 后直接跳到最新位置；
    - 350ms seek guard 防止卡死；
  - 支持 pointer / mouse 事件，并对 window 坐标做兜底；
  - 鼠标离开立即隐藏。

**验证**
任务 205，进度条 56% 位置：
- 预览窗显示 00:06 / 帧 153；
- 区域、检测框、`暂定 0.64` 标签正常；
- 预览窗在进度条上方，不挡进度条拖动。

### 4.2 右侧“报警帧 / 全部处理帧”区间滑块

**最终实现**
- 右侧 `.frame-scrub` 滑块悬停时，按鼠标位置计算对应的帧；
- 复用同一个预览浮层和同一套渲染；
- 预览窗改为 `position: fixed` 并挂到 `body`，不会被侧边滚动面板裁掉；
- 从底部进度条移到右侧滑块、再移回，预览能正确切换/保持；
- 支持 pointer / mouse 事件。

**验证**
任务 205，“报警帧”滑块 55% 位置：
- 预览显示 00:01 / 帧 32；
- 区域、检测框、`0.67 侵入` 正常；
- 预览窗显示在滑块上方。

**关键提交**

```text
645c14a feat(task): add seek bar hover frame preview
4d474da feat(task): draw regions and detection boxes in seek preview
041e3f4 perf(task): preload seek preview and coalesce seeks to latest hover position
3730348 feat(task): show boxed hover previews on side frame sliders
761a6c7 chore(web): bump static asset cache for fixed preview positioning
```

---

## 5. 任务播放器：轨迹查看

**需求**
在播放器上查看目标运动轨迹，数据来自后端已有的 `track_id / track_state`，不新增接口。

**最终实现**

### 5.1 数据与切段

- 前端从 `/detect-tasks/{id}/detections`（或实时 WS 帧）的检测框重建轨迹；
- 轨迹按 `track_id` 聚合；
- 切段规则（避免 tracker reset 后复用 ID 把不同目标连错）：
  - 同一 `track_id` 断帧 > 4；
  - 状态从 `confirmed/static` 回退到 `tentative`；
  - 帧所属 `mode` 变化；
- 任务页主画面用 canvas overlay 绘制。

### 5.2 显示规则

- 工具区新增复选框：

```text
☑ 显示轨迹
```

- 默认开启，取消勾选即隐藏轨迹；
- 每条轨迹固定颜色（高饱和调色板），沿检测中心点绘制；
- 用二次贝塞尔中点平滑，减少逐帧抖动；
- 其他轨迹保留线条，**不给所有历史轨迹画箭头**；
- 仅“当前帧仍在活动”的轨迹：
  - 显示 `轨迹 N` 彩色圆角胶囊标签（不是 `#N`）；
  - 显示小的方向箭头；
- 标签用彩色胶囊，不用深色底/黑边；
- 轨迹终点：白色外圈 + 彩色圆点；
- 同时支持底部进度条 / 侧边滑块的 compact 预览轨迹；
- 轨迹不会修改检测框、告警或区域结果。

**验证**
任务 205，帧 153：
- 轨迹叠加显示，当前活动轨迹标签为 `轨迹 1`；
- 历史轨迹不再全部挂标签/箭头；
- 轨迹颜色、方向箭头、端点和检测框/区域均正常。

**关键提交**

```text
c3c10d2 feat(task): add trajectory overlay toggle from backend track fields
dce8d5f style(task): refine trajectory lines and replace #id labels with track pills
5642391 style(alerts): add trajectory arrows, strengthen alert track highlight, remove red box
89b38e0 style(alerts): declutter trajectory arrows to a single alert-track arrow
b549854 style(alerts): shrink trajectory arrowheads to a subtle solid marker
```

---

## 6. 报警卡片：轨迹分布图（最终方案 B+C）

### 6.1 位置与范围

- 不在缩略图上叠轨迹，放在缩略图**下方独立区域**；
- 使用**内联 SVG**（矢量，任意缩放/高分屏都清晰）；
- `viewBox="0 0 原视频宽 原视频高"`，坐标直接按完整画面归一化映射：
  - 原视频 640×512 → 5:4；
  - 不按路径包围盒缩放/居中；
  - 完整画面几何与原视频一致；
- 默认显示全部轨迹（一次请求任务全部 detections，按 task 去重）。

### 6.2 最终视觉（B+C）

- 其他轨迹：彩色细线（1.55px、opacity 0.82）作为上下文；
- 当前报警轨迹：
  - 整条淡红（1.8px、opacity 0.25）；
  - 告警帧之前亮红加粗（3px）；
- 起点：空心红边圆（被图钉盖住时虚化）；
- 时间珠：
  - 沿当前轨迹按约 4 段等间隔分布（`step = ceil((n-1)/4)`，最多约 3~4 个）；
  - 告警帧之前的时间珠更实，之后的更淡；
  - 说明：报警帧 5 时报警前只有 6 个点，只在告警前放珠子会挤成一团；因此沿全程分布，告警前仍保持红色高亮；
- 报警点位置标记：
  - 使用现成开源素材 **Twemoji Round Pushpin**（U+1F4CD，细脚针头）；
  - 文件：`frontend/app/assets/round-pushpin.svg`；
  - 来源：https://github.com/jdecked/twemoji/blob/main/assets/svg/1f4cd.svg ；
  - 许可：CC-BY 4.0（`round-pushpin.LICENSE.txt`）；
  - 针尖精确对齐报警点，**竖直不倾斜**；
  - 整体 `opacity: 0.8`，半透明圆头下仍可见轨迹；
- 碰撞处理：
  - 按素材圆头（半径 `8×s`）和针杆（胶囊，半径 `4.2×s`）做几何碰撞；
  - 与图钉重合的时间珠：`feGaussianBlur stdDeviation=3.2` + `fill-opacity 0.28` 虚化；
  - 与图钉重合的起点空心圆：同样虚化 + `fill-opacity 0.22`；
  - 不重合的珠子保持红色实心 + 白边；
- 地图内**无箭头、无虚线、无红色报警框、无深色描边**；
- 图例行（地图下方）：

```text
起点 ○   ● 时间珠   →   ● 报警点
```

- 标题行：

```text
● 轨迹分布                        全部 11 条 · 当前轨迹 1
```

- 报警点图例使用与地图一致的 Twemoji 素材。

### 6.3 数据字段

- `/api/alerts` 新增展示字段（无需迁移）：
  - `track_id`：告警检测的 track；
  - `track_points`：告警帧所在轨迹段、从开始到告警帧的中心点（兜底用）；
  - `media_width / media_height`：SVG 画布比例来源；
- 首页按 `task_id` 去重请求 `/detect-tasks/{id}/detections`，重建该任务全部轨迹段；
- 轨迹切段与任务播放器一致（断帧 > 4 / 状态回退）；
- 请求失败时退回 `track_points`，至少保留当前轨迹。

### 6.4 验证

任务 205，帧 5：

```text
标题：全部 11 条 · 当前轨迹 1
SVG 画布：220×176（对应 640×512，5:4）
其他轨迹：彩色细线
当前轨迹：告警前亮红加粗、之后淡红
时间珠：沿当前轨迹分布，起点空心
报警点：Twemoji 圆头图钉素材，竖直、半透明 0.8
与图钉重合的时间珠/起点圆：虚化
下方图例：起点 / 时间珠 / 报警点
无箭头、无虚线、无红框
```

**关键提交**

```text
3c118fd feat(alerts): draw all track distribution with highlighted alert track in original geometry
507790d style(alerts): redraw trajectory map as crisp inline SVG
f2f58be feat(alerts): implement B+C trajectory beads, legend and translucent lollipop marker
8b3f34b feat(alerts): use Twemoji round pushpin asset for alert marker and legend
379b264 feat(alerts): blur time beads overlapping the alert pin
bbd3771 fix(alerts): straighten alert pin and fade overlapped start marker
```

---

## 7. 视频页“采样帧与判定依据”改为可读面板

**原现象**
任务详情页展开“查看选择依据（采样帧统计 / 阈值）”后，直接显示 `decision_evidence` 的原始 JSON，字段多、层级深、可读性极差。

**最终实现**
- 不再用 `<pre>` 输出 JSON；改为结构化、中文化的展开面板：
  - 顶部：自动判定结果（模式胶囊）+ 摘要 chips：
    - 采样帧数；
    - RGB / IR 是否可用；
    - IR 质量是否可用；
  - 模式选择原因摘要；
  - **采样帧统计**表：
    - RGB / IR 的亮度、对比度、清晰度（中位数）；
  - **阈值判定**卡片：
    - 低照度、低对比、低清晰；
    - IR 对比度不足、IR 清晰度不足；
    - 每项显示实际值 vs 阈值，以及“正常 / 触发”徽标；
  - **分段评估**列表：
    - 每段摘要行：段号、当前模式 → 候选模式、最高分/平均分、是否切换；
    - 点击每段展开：帧数、有框帧、基准候选、待确认、置信阈值、最短保持、IR 可用、RGB/IR 统计等；
  - 如有 `confidence_feedback`，显示前 N 帧置信度反馈（帧数、平均/最高分、阈值、是否切换、说明）；
  - 未知字段用“其他依据字段”折叠区展示；无法解析时保留原文 fallback；
  - 图片任务同样适用（证据字段存在时）。
- 数据来源仍为 `task.decision_evidence`，**没有改后端接口/模型**。
- 涉及文件：
  - `frontend/app/pages/task.js`
  - `frontend/app/style.css`
  - HTML 静态资源统一 `v=20261227l`

**验证**
任务 205（视频）展开“查看采样帧与判定依据”：

```text
摘要：采样 5 帧 · 10 段评估 · 双模态协同
自动判定：双模态协同；RGB 可用 / IR 可用 / IR 质量可用
采样统计：RGB 亮度 124.0 对比度 27.9 清晰度 9.8；
          IR  亮度 98.8 对比度 43.1 清晰度 17.2
阈值：低清晰触发（RGB 清晰度 10 < 100）；其余正常
分段：10 段可展开；展开第 1 段显示帧数、候选/当前、阈值、RGB/IR 统计
不再是 JSON 文本
```

**关键提交**

```text
`d630439 feat(task): render sampling evidence as structured readable panel`
```

---

## 8. 任务页“返回列表”按钮：选用 02 Phosphor ArrowLeft Bold（蓝色主按钮）

**用户选择**
从返回按钮素材候选中最终选用 **02 · Phosphor ArrowLeft Bold（蓝色主按钮）**。

**最终实现**
- 引入现成图标素材：
  - `frontend/app/assets/back-arrow-bold.svg`（Phosphor Icons `arrow-left-bold`，MIT）；
  - 来源：https://icon-sets.iconify.design/ph/arrow-left-bold/ 、https://github.com/phosphor-icons/core ；
  - 许可说明：`frontend/app/assets/back-arrow-bold.LICENSE.txt`；
  - 不手绘图标。
- 任务详情页顶部返回链接改为按钮：
  - 蓝色渐变主按钮（`#0ea5e9 → #2563eb`）+ 圆角 12px + 蓝色投影；
  - 白色实心箭头 19px + 白色 `返回列表` 文字 14px / 700；
  - hover：加深渐变并轻微上浮；active 回弹；focus-visible 有描边；
  - 保持 `href="home.html#secTasks"` 不变。
- 涉及文件：
  - `frontend/app/pages/task.js`
  - `frontend/app/style.css`
  - `frontend/app/assets/back-arrow-bold.svg`
  - `frontend/app/assets/back-arrow-bold.LICENSE.txt`
  - HTML 统一 `v=20261227n`

**验证**
任务 205 详情页顶部：

```text
返回按钮：蓝色渐变胶囊 + 白色 Phosphor 实心箭头 + “返回列表”文字
在深色背景上第一眼醒目
与右侧标题/状态不换行冲突
图标来自现成素材，未手绘
```

**关键提交**

```text
`96441f7 style(task): switch return-list button to option 02 blue Phosphor arrow`
```

---

## 9. 任务页“基本信息”改为指标卡片 + 媒体参数条 + 判定区

**原现象**
“基本信息”把 8 个字段平铺成同权重的 `.kv` 网格，分辨率/帧率与端到端/推理耗时混在一起；处理指标不突出，模式和判定依据也缺少层级。

**最终实现**
- **处理概况**（3 列：处理帧数 / 时间指标 / 平均推理）：
  - 处理帧数：大号 `273` + `/ 273 帧` + 百分比徽标 + 进度条；
  - 时间指标：同一卡片内**上下结构**——上方端到端（`8.995 s`，`8995 ms`），下方推理累计（`7.502 s`，`7502 ms`），中间细分隔线；
  - 时间卡右侧利用空余位置放**环形饼图**：
    - 蓝色扇区 = 推理累计占端到端的比例（`83.4%`）；
    - 灰色扇区 = 其余耗时（`16.6%`）；
    - 圆心只保留数字 `83.4%`（去掉“推理占比”文字，字号 12.5px，不再拥挤）；
    - 原生 `title` 提示改为**自定义悬浮 tooltip**：
      - hover / 键盘 focus 都会显示；
      - 内容：`时间占比` + `推理 83.4%` + `其他 16.6%`（带蓝/灰圆点）；
      - tooltip `pointer-events:none`，不挡鼠标；圆心可 `tabindex=0` 聚焦；
    - 时间行不再撑满整张卡，整体更紧凑；
  - 平均推理：`27.48 ms`（派生：推理累计 ÷ 处理帧数）。
- **媒体参数**：只保留分辨率、帧率、总时长一行；按用户后续要求删去“总帧数”和“抽帧步长”（处理帧数卡仍以 `/ 总帧数 帧` 表示进度分母）；
- **判定区**：
  - 模式选择标签（如 `auto → fusion`）+ 模式选择原因；
  - 采样帧与判定依据的折叠面板保留，嵌在判定区内；
- **实时更新**：
  - `onLiveFrame` / 轮询时同步处理帧数、百分比和进度条；
  - `finishLive` 收尾时统一更新端到端、推理累计、平均推理和最终帧数；
  - 旧 `kvFrames / kvElapsed / kvInfer` id 继续保留，兼容原地收尾逻辑；
- 涉及文件：
  - `frontend/app/pages/task.js`
  - `frontend/app/style.css`
  - HTML 统一 `v=20261227t`

**验证**
任务 205 详情页：

```text
处理帧数 273 / 273 帧，100%，蓝色进度条满
端到端 8.995 s（8995 ms）↕ 推理累计 7.502 s（7502 ms）上下堆叠
右侧饼图：圆心只显示 83.4%；悬停/聚焦显示“时间占比：推理 83.4% / 其他 16.6%”
平均推理 27.48 ms
媒体参数一行：640×512 · 25.00 fps · 11 秒（已删去总帧数 / 抽帧步长）
判定区：auto → fusion + 选择原因
展开采样帧依据仍正常
```

**关键提交**

```text
`797ee27 feat(task): redesign basic info as metric cards and media parameter strip`
```

---

## 10. 报警“确认”原地更新，不刷新列表

**原现象**
点击报警卡片上的“确认”后，页面重新请求 `/alerts` 以及所有关联任务的 detections，整块报警列表先变成“加载中…”再重绘；表现为页面刷新、列表闪动、缩略图/轨迹重新加载，滚动位置也可能丢失。

**原因**
`home.js` 和 `alerts.js` 的确认成功后都执行了 `await load()`，而 `load()` 会重拉列表、为每条报警所属任务拉取全部 detections、重建轨迹地图并重新加载缩略图。

**最终实现**
- 点击确认只调用 `POST /alerts/{id}/confirm`；
- 成功后**只更新当前卡片**：
  - 同行 `.row2` 原地改为“已确认”标签，确认按钮消失；
  - 不调用 `load()`；
  - 不重新请求 `/alerts`、各任务 detections、缩略图或轨迹；
  - `home.js` 同步更新内存 `alertById` 的 `status`；
- 当前筛选为“未确认”时：仅从列表移除刚确认的那张卡片；若列表为空，显示“暂无未确认报警。”；
- 当前筛选为“全部状态”时：卡片保留在原位置并变为“已确认”；
- 失败时恢复确认按钮并 toast 报错；
- 涉及文件：
  - `frontend/app/pages/home.js`
  - `frontend/app/pages/alerts.js`
  - HTML 静态资源统一 `v=20261229c`

**验证**
- 临时将报警 238 置为未确认，打开 `home.html?v=20261229c#secAlerts`，卡片显示“未确认 + 确认”按钮；
- 点击确认后约 180ms：出现 toast“已确认”，卡片原地显示“已确认”，无“加载中…”，没有整块列表重绘；
- 页面地址保持 `home.html?v=20261229c#secAlerts`；测试后报警 238 恢复为已确认（与测试前一致）；
- `alerts.js` 使用同样的原地更新逻辑。

**关键提交**

```text
`9cba8c4 fix(ui): confirm alerts in place without reloading the list`
```

---

## 11. 高级设置页去除描述性文案

**原现象**
高级设置页常驻大量说明：页顶副标题、引擎卡片长描述与底部说明、只读运行环境条、页脚两行提示、每个分组的描述、每个字段的帮助与默认值说明，页面信息密度低、显得冗长。

**最终实现**
- 删除页顶副标题和页脚说明；
- 引擎卡片只保留名称 + 当前状态；特征级仅保留“仅 fusion 模式”这一项操作提示；
- 删除只读运行环境条、引擎位数量/侧注、分组描述；
- 字段只保留标签、输入控件和单位；参数说明 + 默认值收进 element 的 hover `title`，不占版面；
- 校验错误仍会在字段下方标红显示；
- 侧栏只保留“运行中任务 N”；有任务运行时附“暂不可保存”；
- 修改后仍显示“已修改”和“未保存修改”数量；保存/恢复默认/引擎切换/错误校验行为不变；
- 涉及：`frontend/app/settings.html`、`frontend/app/pages/settings.js`、`frontend/app/style.css`；
- 缓存统一 `v=20261229c`。

**验证**
- 打开 `settings.html?v=20261229c`：页顶无副标题、无页脚说明、无只读运行环境条、无分组描述、无字段帮助/默认值常驻文字；
- 字段 hover 可看到说明 + 默认值；
- 引擎切换、保存、恢复默认、运行中任务提示仍正常。

**关键提交**

```text
`b3d9a82 fix(ui): remove redundant descriptive copy from advanced settings`
```

---

## 12. 任务页播放进度条采用 Plyr Clean（02）

**原现象**
播放器底部进度条由 6px 粗轨 + 6px 填充 + 6px buffer + 14px 圆点组成；每个报警帧各画一根 3×18px 红柱（任务 205/207 为 56–63 根），密集叠成“红尺”，层次吵。

**选型**
- 用户选中 **02 / Plyr Clean**；
- 参考素材：[Plyr](https://github.com/sampotts/plyr) scrubber 结构（MIT，仓库已标 deprecated，仅借鉴结构）；对比板见 `docs/progress-bar-options-2026-12-29.html` / `.png`。

**最终实现**
- 轨道：6px → **5px**，圆角 `100px`；
- 颜色：轨道 `#dfe5ec`、已处理 `#c9dcfa`、已播放 `#3d7df4`；
- 圆点：14px → **13px**，白芯 + 2px 蓝边 + 轻阴影；hover 加一圈淡蓝 ring；
- **报警标记按连续区间合并**：不再每个报警帧一根红柱，而是每段 `[first_frame_ts_ms, last_frame_ts_ms]` 画一条 5px 红色圆角区间带；任务 205 的 5–55 / 57 / 59–67 变为 3 段，任务 207 的 8–63 变为 1 段；
- `renderSeekMarks(hot)` 使用现有 `groupConsecutive(hot, stride)` 归并；区间带保留 `title`（如“报警帧 8–63（56 帧）”）；
- 保留：点击/拖动跳看、已处理 buffer 限制、报警帧区间标记、悬停帧预览、当前时间/帧号。
- **右侧帧数跳转条同步**：
  - “报警帧 / 全部处理帧”的原生 `<input type="range" class="frame-scrub">` 改为同款视觉：5px 圆角轨、蓝色已选填充、13px 白芯蓝边 thumb、hover/focus 光圈；
  - 通过 CSS 变量 `--scrub-pct` 在 `input` 时更新已选比例（WebKit 用渐变轨道；Firefox 用 `::-moz-range-progress`）；
  - 保留原生 range 的键盘/拖动/悬停预览能力；右侧当前帧号 `帧 N` 同步。

**验证**
- 任务 207：报警帧 8–63 合并成 1 段红色区间带，不再有 56 根红柱；
- 点击进度条 61%：跳到 00:06 / 帧 169，圆点移动、蓝填充到圆点、红色区间仍准确；悬停预览仍显示 00:06 / 帧 169；
- 右侧报警帧滑条键盘 End：从帧 8 → 帧 63，蓝色填充跟随、右侧当前帧号更新为“帧 63”，底部进度同步跳到 00:02 / 帧 63；
- `node --check task.js` 通过；缓存 `v=20261229c`。

---

## 13. 上传素材页移除首帧提示语

**原需求**
删除上传素材区域里的说明：“选完文件会立刻用本地首帧做预览，不必等上传完成就能画框。”

**实现**
- 删除 `home.html` 与 `upload.html` 中两处 `<p class="muted-small">…</p>` 提示；
- 本地首帧预览、上传中画框功能保持不变，仅去掉可见文案；
- HTML 缓存统一 `v=20261229c`。

**验证**
- 全项目搜索“选完文件 / 本地首帧 / 不必等上传完成”无 UI 残留；
- 首页上传区与独立上传页均不再显示该提示。

**关键提交**

```text
`ce1fce6 fix(ui): remove first-frame preview tip from upload UI`
```

---

## 14. 最终文件与接口状态

### 14.1 前端文件

| 文件 | 最终职责 |
|---|---|
| `frontend/app/pages/task.js` | 原地收尾、长按步进、进度条/侧边滑块 seek preview、任务轨迹叠加、轨迹切段、采样帧依据面板、基本信息指标 |
| `frontend/app/pages/home.js` | 报警缩略图区域/框/放大窗、报警卡片轨迹 SVG 地图、图钉与虚化、轨迹小图数据、确认原地更新 |
| `frontend/app/pages/alerts.js` | 报警页卡片、确认原地更新 |
| `frontend/app/pages/settings.js` + `settings.html` | 管理员高级设置页（36 项参数、保存/默认值、引擎状态） |
| `frontend/app/common.js` | 顶栏；对 admin 显示“高级设置”入口 |
| `frontend/app/style.css` | seek preview 浮层、Plyr Clean 进度条、轨迹图、图例、长按态、报警卡片轨迹区域 |
| `frontend/app/assets/round-pushpin.svg` | Twemoji 圆头图钉素材（细脚针头） |
| `frontend/app/assets/round-pushpin.LICENSE.txt` | Twemoji 素材 CC-BY 4.0 许可说明 |
| `frontend/app/assets/back-arrow-bold.svg` | Phosphor ArrowLeft Bold 返回按钮图标（MIT） |
| `frontend/app/assets/back-arrow-bold.LICENSE.txt` | Phosphor 素材 MIT 许可说明 |
| `frontend/app/*.html` | 静态资源缓存统一 `v=20261229c` |

### 14.2 后端接口最终增量

| 接口 | 字段 | 用途 |
|---|---|---|
| `GET /api/alerts` / `GET /api/alerts/{id}` | `region_name` `region_shape_type` `region_points` | 缩略图绘制警戒区域 |
| 同上 | `bbox` `bbox_score` `bbox_class` | 缩略图框 + 卡片信息；无区域时兜底 |
| 同上 | `track_id` `track_points` | 当前报警轨迹兜底；轨迹切段 |
| 同上 | `media_width` `media_height` | 报警卡片轨迹 SVG 的比例 |
| `GET /api/detect-tasks/{id}/detections` | `track_id` `track_state` `alert_allowed` `ref_modality` | 任务轨迹/报警卡片全轨迹重建（`track_score` 仅内部/WS 使用，不在该接口返回） |

- 轨迹字段落库已存在（`backend/alembic/versions/a1f2c3d4e5f6_add_track_fields.py`）；
- 本次前端增强**没有改模型、没有加迁移、没有改已部署模型权重**；
- 报警卡片全轨迹使用现有 detections 接口在前端重建，没有新增轨迹接口。

### 14.3 最终验证用例

| 用例 | 结果 |
|---|---|
| 任务 205 处理完成 | 原地成功，不黑屏、不刷新 |
| 首页报警卡片点击确认 | 原地变“已确认”，不重拉列表/缩略图/轨迹，不刷新页面 |
| 首页报警卡片（任务 205 帧 5） | 区域/框/2× 放大窗/轨迹地图/图钉/图例正常 |
| 任务页定位报警帧 | 暂停在报警帧，角标“已定位到报警帧 5” |
| 长按下一帧 2.2s | 帧 5 → 37；短按上一帧 → 36 |
| 进度条 56% / 报警帧滑块 55% | 00:06 帧 153 / 00:01 帧 32 带框预览 |
| 任务页帧 153 轨迹 | 当前活动轨迹标签 `轨迹 1`，无 `#N`、无黑边 |
| 报警卡片轨迹（任务 205） | 全部 11 条 + 当前轨迹 1、原视频几何、B+C、Twemoji 图钉、重合虚化 |
| 视频页“采样帧与判定依据” | 结构化面板：采样统计/阈值判定/10 段评估；可展开分段；非 JSON |
| 任务页“返回列表”按钮 | 02 方案：蓝色渐变胶囊 + Phosphor ArrowLeft Bold + 白色文字 |
| 任务页“基本信息” | 4 指标卡 + 进度条 + 媒体参数行 + 判定区；处理中/收尾同步更新 |
| 任务页底部进度条 | Plyr Clean（02）：5px 圆角轨 + 13px 圆点；报警帧按连续区间合并成红色区间带；点击/拖动跳看、悬停预览正常 |

### 10.4 设计调研

轨迹卡片方案调研与对比：

- `docs/trajectory-visualization-options-2026-12-27.md`
- `docs/trajectory-options-2026-12-27.html`
- `docs/trajectory-options-2026-12-27.png`

调研参考：open-nvr 的短渐隐尾迹、Supervision `TraceAnnotator`、deck.gl `TripsLayer`、visionstyle、ADS-B tar1090、Mapbox ant path、QGroundControl、Metrica Field Radar 等。最终选型为 **B（时间珠）+ C（极简路径 + 外置图例）**，报警点使用现成 Twemoji 素材。

---

*本文件已按最新实现归并。后续如继续修改，请直接更新对应最终章节，不再追加过程版本。*
