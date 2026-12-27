# 前端问题修复记录（2026-12-27）

- 分支：`feature/predictive-roi-tracking`
- 前端缓存版本：`v=20261224c`（修改前端静态资源后需 `Ctrl+F5`）
- 本地服务：Web `http://127.0.0.1:17880`，API `http://127.0.0.1:17800`
- 说明：从 2026-12-27 起，每条问题修复后在这里追加一条记录；所有记录均在本机 RTX 4050 环境验证。

---

## 1. 处理完成后黑屏并刷新页面

**现象**
上传视频流式处理时，处理结束的一刻页面黑屏并整页刷新，视频回到开头。

**原因**
`task.js` 的 `finishLive()` 在收到 `done` / 轮询终态后调用了 `window.location.reload()`，导致 `<video>`、canvas overlay、当前播放位置全部销毁重建。

**修改**
- `finishLive()` 改为原地收尾，不再刷新页面：
  - 重新拉取最终任务、frames、detections；
  - 原地更新顶部状态（执行中 → 成功）、处理帧数、端到端耗时、推理累计；
  - 移除“取消任务”按钮；
  - 更新报警帧、全部帧分组、进度条和 overlay；
  - 解除已处理边界限制，视频继续播放到结尾；
  - 如果结束前因为缓冲被暂停，自动恢复播放；
  - 清理轮询定时器，避免重复收尾。
- 涉及文件：
  - `frontend/app/pages/task.js`
  - `frontend/app/task.html`

**验证**
任务 205，媒体 135（273 帧 / 25fps / 11 秒）：

- 处理中：状态“执行中”，50/273 帧，视频播放中；
- 处理完：状态“成功”，273/273 帧，elapsed 8995ms，推理 7502ms；
- 视频播放位置从 00:02 继续到 00:10，没有回到 00:00；
- 没有黑屏、没有 reload。

**提交**
```text
9d1186d fix(task): finalize live processing in place without reloading or black flash
```

---

## 2. 报警缩略图缺警戒区域/识别框；点击不定位报警帧

**现象**
- 首页“报警情况”的缩略图只有原始帧，没有警戒区域和无人机识别框；
- 点击报警卡片进入任务页后，视频自动播放，没有停在报警帧。

**原因**
- 报警列表接口只返回 `snapshot_url` 原图，没有区域和检测框信息；
- 报警卡片链接只带 `task.html?id=`，没有带 `frame`；
- 任务页没有读取帧定位参数，`loadedmetadata` 后默认自动播放。

**修改**
- 后端 `/api/alerts` 新增输出（不新增数据库字段）：
  - `region_name`
  - `region_shape_type`
  - `region_points`
  - `bbox`（触发告警的检测框，归一化 xyxy）
  - `bbox_score`
  - `bbox_class`
- 前端首页 `home.js`：
  - 缩略图改为 canvas：原图 + 橙色警戒区域 + 红色检测框 + 检测分数标签；
  - 报警卡片链接带 `&frame=<frame_index>`。
- `task.js`：
  - 读取 `frame` 查询参数；
  - 在 `loadedmetadata` 后暂停、跳到该帧，显示该帧的框和区域，不自动播放；
  - 底部显示“已定位到报警帧 N”，按钮显示“播放”。
- 涉及文件：
  - `backend/app/api/alerts.py`
  - `backend/app/schemas/alert.py`
  - `frontend/app/pages/home.js`
  - `frontend/app/pages/task.js`
  - `frontend/app/style.css`
  - 各 HTML 静态资源版本统一 `v=20261224c`

**验证**
- 首页缩略图：区域 1 的橙色边框、检测框与 `0.78` 标签可见；
- 点击报警卡片，URL：`task.html?id=205&frame=5`；
- 任务页停在帧 5，显示检测框和警戒区域，按钮为“播放”，未自动播放。

**提交**
```text
15cf64d fix(alerts): render region and detection on thumbnails; open task at alert frame paused
```

---

## 3. 缩略图新增无人机放大图

**现象**
无人机在缩略图中体形很小，检测框和分数标签会遮住目标本体；原图中很难看清无人机。

**修改**
- 首页报警缩略图的 canvas 新增左上角放大窗：
  - 从**原始帧**裁剪无人机附近区域并放大，裁剪区域不叠加区域/检测框，避免再次遮挡；
  - 红色圆角边框；
  - 红色引线连接到原检测框；
  - 显示实际放大倍数（如 `2.0×`）；
  - 原有警戒区域、检测框和分数标签继续保留。
- 涉及文件：
  - `frontend/app/pages/home.js`
  - `frontend/app/home.html`（`pages/home.js?v=20261224d`）

**验证**
首页报警缩略图：

```text
左上角 2.0× 放大窗，清晰可见无人机
红色引线指向原检测框
原橙色警戒区域 + 红色检测框 + 0.78 标签仍保留
```

**提交**
```text
`fca3cae feat(alerts): add drone zoom inset to alert thumbnails`
```

---

## 4. 上一帧 / 下一帧按钮支持长按并逐渐加速

**现象**
逐帧查看只能点击一次走一帧，长视频逐帧翻看效率低。

**修改**
- `task.js` 的 `btnPrevFrame` / `btnNextFrame` 改为指针事件处理：
  - 短按：仍然只走 1 帧；
  - 长按：按下立即走 1 帧，按住 330ms 后开始连续步进；
  - 速度渐变：步进间隔从 230ms 开始，每次乘 0.82，逐步缩短到 45ms；
  - 松开、pointercancel、lostpointercapture 时立即停止；
  - 支持鼠标/触屏（pointer capture，触屏无文本选中）；
  - 长按期间按钮高亮（`.is-holding`）；
  - 长按到已处理边界时静默停在边界，不反复弹 toast；
  - 键盘 click 仍然可以单步。
- 涉及文件：
  - `frontend/app/pages/task.js`
  - `frontend/app/style.css`
  - 所有 HTML 缓存版本 `v=20261224d`

**验证**
在任务 205 视频上实测：

```text
从报警帧 5 长按「下一帧」约 2.2 秒 → 前进到帧 37
短按「上一帧」→ 只回退 1 帧，到帧 36
视频保持暂停，按钮显示「播放」，角标同步为帧 36
```

**提交**
```text
`b8decab feat(task): long-press frame stepping with gradual acceleration`
```

---

## 5. 进度条悬停显示缩略图

**现象**
鼠标移到进度条上没有帧预览，无法先判断要跳到哪一帧。

**修改**
- `task.js` 为进度条增加视频网站式 seek preview：
  - 鼠标进入/移动到进度条上，在光标上方显示 160×128 预览窗；
  - 预览窗使用第二个静音 `<video>`（同一个 blob URL）按悬停位置 seek，再画到 canvas；
  - 显示 `mm:ss` 时间和对应帧号（如 `00:06 / 帧 153`）；
  - 35ms 防抖；预览视频不播放，不影响主播放器；
  - 播放中预览时间限制在已处理边界内；
  - 鼠标离开进度条立即隐藏；
  - 同时监听 pointer 与 mouse 事件，并按坐标兜底；
  - 预览窗 `pointer-events:none`，不挡住进度条拖动。
- 涉及文件：
  - `frontend/app/pages/task.js`（`pages/task.js?v=20261224i`）
  - `frontend/app/style.css`
  - `frontend/app/task.html`

**验证**
在任务 205 上验证预览窗渲染：

```text
光标在进度条 56% 位置
预览窗显示该位置的帧，时间 00:06，帧 153
预览图片正常，预览窗位于进度条上方
```

（验证用临时触发入口已移除；真实鼠标悬停会调用同一个 `showSeekPreview`。）

**提交**
```text
`645c14a feat(task): add seek bar hover frame preview`
```

---

## 6. 进度条悬停缩略图改为带框版本

**现象**
第 5 条的悬停预览只有原始帧，没有检测框和警戒区域，不能直接判断预览帧的检测情况。

**修改**
- `task.js` 的 `drawPreviewFrame` 在预览 canvas 上叠加：
  - 警戒区域：橙色半透明填充 + 橙色轮廓；
  - 检测框：confirmed 绿色/侵入红色，tentative 橙色虚线，static 灰色虚线；
  - 检测框分数/状态标签（如 `暂定 0.64`）；
  - 跟随 `showRegions` / `mergeGhosts` 显示开关；
  - 预览分辨率 160×128，线宽/字号按缩略图缩小。
- 涉及文件：
  - `frontend/app/pages/task.js`（`pages/task.js?v=20261224k`）
  - `frontend/app/task.html`

**验证**
在任务 205 上验证 00:06 / 帧 153 的悬停预览：

```text
预览帧上显示橙色警戒区域
无人机周围显示检测框
框上方显示状态/分数标签：暂定 0.64
```

（验证用临时触发入口已移除。）

**提交**
```text
`4d474da feat(task): draw regions and detection boxes in seek preview`
```

---

## 7. 进度条悬停预览迟滞优化

**现象**
鼠标移动时缩略图更新滞后，有迟滞感。

**原因**
- 预览视频在第一次 hover 才创建/加载，首次预览要等第二个视频的 metadata；
- 每次移动都有 35ms 防抖，连续移动时一直被推迟；
- seek 是异步的，快速移动时容易把中间位置也排进队列。

**修改**
- 页面初始化时提前创建并加载隐藏的预览视频（同一 blob URL），首次悬停直接 seek；
- 去掉 35ms 防抖，首次移动立即发起 seek；
- 同一时刻只允许一个 seek 在途（in-flight）：
  - seek 期间移动只记住**最新**目标位置；
  - 当前 seeked 后直接跳到最新位置，不逐个重放中间位置；
- 增加 350ms seek guard，避免极端情况下卡住；
- 预览仍保留带框缩略图（区域、检测框、状态/分数标签）。
- 涉及文件：
  - `frontend/app/pages/task.js`（`pages/task.js?v=20261224m`）
  - `frontend/app/task.html`

**验证**
- 预览视频预加载后，预览窗正常显示 00:06 / 帧 153 及 `暂定 0.64`；
- 无 JS 报错；
- 预览帧和带框叠画正常；临时验证入口已移除。

**提交**
```text
`041e3f4 perf(task): preload seek preview and coalesce seeks to latest hover position`
```

---

## 8. 侧边帧区间滑块也支持悬停带框缩略图

**现象**
右侧“报警帧 / 全部处理帧”的区间滑块只能拖动跳帧，悬停时没有帧预览。

**修改**
- 右侧区间滑块 `.frame-scrub` 增加悬停预览：
  - 根据鼠标在滑块上的位置计算对应帧；
  - 复用底部进度条的预览浮层和同一套带框渲染（区域、检测框、状态/分数标签）；
  - 预览窗固定在视口坐标，显示在当前滑块上方；`position: fixed` + `z-index:60`；
  - 从底部进度条移到右侧滑块、或从滑块移回进度条时都能正确保持/切换；
  - 支持 pointer 与 mouse 事件。
- 涉及文件：
  - `frontend/app/pages/task.js`（所有 HTML 静态资源统一 `v=20261224p`，含 `style.css`）
  - `frontend/app/style.css`
  - `frontend/app/task.html`

**验证**
在任务 205 的“报警帧”滑块 55% 位置触发悬停预览：

```text
预览显示 00:01 / 帧 32
橙色区域
检测框 + 0.67 侵入标签
预览窗显示在滑块上方
```

（验证用临时触发入口已移除。）

**提交**
```text
`3730348 feat(task): show boxed hover previews on side frame sliders`
```

---

## 9. 新增轨迹查看功能

**需求**
在播放器上查看目标的运动轨迹；后端已经提供检测的 `track_id` / `track_state`，无需新增接口。

**修改**
- 播放器工具区新增“显示轨迹”开关（默认开启）；
- 前端用现有 `/detect-tasks/{id}/detections` 的 `track_id` 重建轨迹：
  - 每个 `track_id` 按帧中心点连成路径；
  - 轨迹在 mode 变化、track 状态从 confirmed/static 回到 tentative、或断帧超过 4 帧时切段，避免 tracker reset 后复用 ID 把不同目标连在一起；
  - 颜色按轨迹段分配（青/粉/黄绿/紫/黄/蓝等），深色描边保证在天空和树林上都清楚；
  - 当前帧及之前的路径才显示，播放时轨迹逐步生长；
  - 每条轨迹末端显示 `#track_id` 标签和圆点；
  - 同时支持底部进度条 / 侧边滑块的悬停预览（compact 版本）。
- 涉及文件：
  - `frontend/app/pages/task.js`（`pages/task.js?v=20261224q`）
- 未新增/修改后端接口；使用已有 `track_id` / `track_state`。

**验证**
任务 205，帧 153：

```text
“显示轨迹”复选框出现并默认勾选
画面中显示多条彩色路径
显示 #1、#4、#6、#7、#9 等轨迹编号
红色/绿色检测框和橙色警戒区域仍然正常
```

**提交**
```text
`c3c10d2 feat(task): add trajectory overlay toggle from backend track fields`
```

---

## 10. 轨迹样式优化：去掉 `#数字` 和黑边

**现象**
轨迹旁用 `#1` 表示编号不直观；深色描边/深色标签底导致轨迹看起来有黑边、不够好看。

**修改**
- 轨迹线去掉深色描边，只保留彩色平滑曲线；
- 折线改为二次贝塞尔中点平滑，减少逐帧抖动造成的锯齿感；
- 轨迹末端改为“白色外圈 + 彩色内点”；
- 标签从 `#1` 改为 `轨迹 1`（更直观）；
- 标签从深色底/黑边改为与轨迹同色的圆角胶囊，深色文字，不再有黑边；
- 只给**当前帧仍活动**的轨迹显示标签，历史轨迹不堆叠编号；
- 预览缩略图里的 compact 轨迹同步去掉黑边。
- 涉及文件：
  - `frontend/app/pages/task.js`（所有 HTML 统一 `v=20261224r`）

**验证**
任务 205，帧 153：

```text
当前活动轨迹显示「轨迹 1」彩色圆角标签
不再是 #1
轨迹线无深色/黑色描边
历史轨迹不再全部挤着编号
```

**提交**
```text
`dce8d5f style(task): refine trajectory lines and replace #id labels with track pills`
```

---

## 11. 报警卡片增加独立轨迹小图（不叠在缩略图上）

**需求**
报警情况的缩略图也要体现目标运动轨迹；但缩略图尺寸小，直接画在缩略图上容易挡住目标和区域。

**方案**
在缩略图**下方增加独立的轨迹小图区域**，不覆盖缩略图本体。

**修改**
- 后端 `/api/alerts` 新增字段：
  - `track_id`：告警触发检测的轨迹 ID；
  - `track_points`：告警帧所在轨迹段、从开始到告警帧的归一化中心点 `[[cx,cy], ...]`；
  - 与前端一致：断帧 > 4、confirmed/static 回退到 tentative 时切段，避免 tracker reset 后 ID 复用把不同目标连在一起。
- 首页报警卡片在缩略图和信息之间新增：
  - 标题行：`● 轨迹 1` + `6 个点`；
  - 独立 `<canvas class="track-spark">`（220×44）：
    - 按路径包围盒等比缩放并居中；
    - 红色折线；
    - 起点白底红环、终点红点、终点方向箭头；
  - 不再把轨迹叠到原本的缩略图上；缩略图里的警戒区域、检测框、2.0× 放大窗保持原样。
- 涉及文件：
  - `backend/app/api/alerts.py`
  - `backend/app/schemas/alert.py`
  - `frontend/app/pages/home.js`
  - `frontend/app/style.css`
  - HTML 静态资源统一 `v=20261224s`

**验证**
首页报警卡片（任务 205，帧 5）：

```text
缩略图：区域、检测框、2.0× 放大窗正常
缩略图下方：● 轨迹 1   6 个点
轨迹小图：红色路径 + 起点/终点 + 方向箭头
缩略图本体没有被轨迹线遮挡
```

**提交**
```text
`a75604f feat(alerts): show separate trajectory sparkline under alert thumbnails`
```

---

## 12. 报警轨迹改为“全部轨迹分布 + 当前报警高亮”，并保持原视频几何方位

**用户反馈**
第 11 条只画当前报警轨迹，没有体现全部轨迹；而且按路径包围盒缩放，轨迹几何方位与原视频不匹配。

**修改**
- 首页加载报警时，按 `task_id` 去重请求 `/detect-tasks/{id}/detections`，用检测的 `track_id` 重建**该任务全部轨迹段**（同 task 只请求一次）；
- 轨迹地图画布：
  - 画布宽高比 = `media_width / media_height`（由 `/api/alerts` 新增字段提供）；
  - 坐标直接按完整画面 `[0,1]` 归一化映射，不再按路径包围盒缩放/居中，几何方位与原视频一致；
  - 画出完整画面边框，帮助理解轨迹在视频里的位置；
- 轨迹样式：
  - 其他轨迹：淡灰线（全部显示）；
  - 当前报警轨迹：整条淡红，告警帧之前实红；
  - 当前报警框：红色小框；
  - 当前报警点：白圈 + 红点；
- 标题行显示：
  ```text
  ● 轨迹分布    全部 11 条 · 当前轨迹 1
  ```
- 缩略图本体保持不变，轨迹仍放在缩略图下方独立区域，不遮挡目标。
- 涉及文件：
  - `backend/app/schemas/alert.py`（`media_width` / `media_height`）
  - `backend/app/api/alerts.py`
  - `frontend/app/pages/home.js`
  - `frontend/app/style.css`
  - HTML 统一 `v=20261224t`

**验证**
首页报警卡片（任务 205，帧 5）：

```text
标题：全部 11 条 · 当前轨迹 1
画布: 220×176（640×512 原视频 5:4 比例）
灰色：全部轨迹
红色：当前报警轨迹（含告警帧之前的实线 + 之后的淡线）
红框 + 白圈红点：当前报警位置
缩略图本体未叠加轨迹
```

**提交**
```text
`3c118fd feat(alerts): draw all track distribution with highlighted alert track in original geometry`
```

---

## 13. 轨迹加方向箭头、强化当前报警轨迹、去掉红框

**用户反馈**
轨迹需要箭头；当前报警轨迹要更醒目；报警地图里的红色框太难看了。

**修改**
- 去掉报警轨迹地图里的当前报警框 `strokeRect`；
- 保留当前报警点的白圈 + 红点标记；
- 给轨迹加方向箭头：
  - 所有非当前轨迹：末端箭头；较长的轨迹（≥8 点）中段再加一个箭头；
  - 当前报警轨迹：
    - 告警帧之前的部分：更粗的实红线 + 红色方向箭头；
    - 告警帧之后的部分：淡红线 + 末端方向箭头（长轨迹中段也加箭头）；
- 强化当前报警轨迹高亮：
  - 其他轨迹保持淡灰；
  - 当前轨迹整条淡红，告警帧之前实红，线宽增大到 3.2；
- 播放器主画面的轨迹同样加方向箭头（画在最后一段 86% 位置，避免被终点圆点盖住）。
- 涉及文件：
  - `frontend/app/pages/home.js`
  - `frontend/app/pages/task.js`
  - HTML 统一 `v=20261224v`

**验证**
首页报警卡片，任务 205 帧 5：

```text
红色报警框已去掉
当前报警点仍是白圈 + 红点
灰色全部轨迹带方向箭头
当前报警轨迹红色加粗，告警帧前实红、之后淡红
当前轨迹带红色方向箭头
```

**提交**
```text
`5642391 style(alerts): add trajectory arrows, strengthen alert track highlight, remove red box`
```

---

## 14. 轨迹地图配色重做：高饱和分轨迹配色 + 红色柔光高亮

**用户反馈**
第 13 条的轨迹地图颜色太淡，要求重做。

**修改**
- 其他轨迹不再用统一的淡灰色，改为**高饱和分轨迹配色**：
  - 按 `track_id` 取固定颜色（青、紫、琥珀、绿、粉、蓝、黄绿、橙、青绿、紫、深蓝等）；
  - 线宽 2.1、alpha 0.9，背景改为浅蓝灰 `#eef3f8`，对比更强；
  - 每条轨迹末端仍带方向箭头，长轨迹中段补方向箭头。
- 当前报警轨迹高亮重做：
  - 加红色柔光外圈（宽 8px / 10px 的半透明红色）增强层次；
  - 整条轨迹淡红，告警帧之前的部分亮红实线加粗到 4px；
  - 箭头改为亮红色并放大；
  - 报警点标记加大到白圈 6px + 红点 3.2px；
  - 仍不画红色报警框。
- 涉及文件：
  - `frontend/app/pages/home.js`
  - HTML 统一 `v=20261224w`

**验证**
首页报警卡片，任务 205 帧 5：

```text
背景：浅蓝灰
全部 11 条轨迹：各自高饱和颜色，不再是一片灰
方向箭头清晰可见
当前报警轨迹：红色加粗 + 柔光，告警帧前亮红实线
报警点：白圈 + 红点
红框仍不存在
```

**提交**
```text
`69ab3a0 style(alerts): redo trajectory map with vivid per-track colors and red glow highlight`
```

---

## 15. 轨迹地图改用 SVG 矢量画法（解决糊的问题）

**用户反馈**
当前轨迹地图画出来很糊，要求换一种画法。

**原因**
- 固定 220×176 的 canvas 被浏览器缩放（页面缩放/HiDPI）后发虚；
- 红色柔光宽描边叠加在低分辨率 canvas 上进一步糊成一片。

**修改**
- 整张轨迹地图从 canvas 光栅重画为**内联 SVG 矢量图**：
  - `viewBox="0 0 原视频宽 原视频高"`，原始归一化坐标直接乘宽高；
  - 路径、箭头、圆点全部为矢量；
  - 线条使用 `vector-effect="non-scaling-stroke"`，任意缩放/高分屏下保持清晰；
  - 去掉 canvas 柔光，当前报警轨迹改用清晰的红色双描边（浅红外圈 + 亮红实线）；
  - 箭头改为 SVG polygon，缩放不糊；
- 保留：
  - 全部轨迹高饱和分轨迹配色；
  - 当前报警轨迹红色加粗、告警帧前实红/之后淡红；
  - 全部轨迹方向箭头、长轨迹中段箭头；
  - 白圈 + 红点报警标记；
  - 不画红色报警框；
  - 完整画面几何映射，不拉伸。
- 涉及文件：
  - `frontend/app/pages/home.js`
  - `frontend/app/style.css`
  - HTML 统一 `v=20261224x`

**验证**
任务 205 帧 5，报警卡片：

```text
轨迹地图为 SVG 矢量
彩色轨迹、方向箭头、报警点边缘清晰，无明显发糊
当前报警轨迹红色加粗
全部轨迹、几何方位保持不变
```

**提交**
```text
`507790d style(alerts): redraw trajectory map as crisp inline SVG`
```

---

## 16. 精简轨迹箭头：只保留当前报警轨迹的一个方向箭头

**用户反馈**
箭头太多，不同轨迹的箭头叠在一起太杂。

**修改**
- 报警轨迹地图：
  - 其他轨迹只保留彩色线条，不再画箭头；
  - 去掉长轨迹的中段箭头；
  - 当前报警轨迹最多只保留**一个红色箭头**：
    - 告警之后还有后续轨迹时，放在整条轨迹末端；
    - 轨迹恰好结束在报警帧时，放在报警点前方，避免被圆点遮住；
  - 其他高亮保持：红色粗线、告警帧前实红、白圈红点、无红框。
- 播放器主画面轨迹：
  - 只给当前帧仍在活动的轨迹画方向箭头；
  - 不再给所有历史轨迹都画箭头。
- 涉及文件：
  - `frontend/app/pages/home.js`
  - `frontend/app/pages/task.js`
  - HTML 统一 `v=20261224z`

**验证**
首页报警卡片，任务 205 帧 5：

```text
灰色/彩色其他轨迹：只有线条，无箭头
当前报警轨迹：红色加粗，带 1 个红色方向箭头
箭头不再叠成一堆
白圈红点、无红框保持不变
```

**提交**
```text
`89b38e0 style(alerts): declutter trajectory arrows to a single alert-track arrow`
```

---

## 17. 当前报警位置标记改为小号定位图钉

**用户反馈**
轨迹上标注当前位置的标记太大，换个小一点、能明确标注位置的素材。

**修改**
- 去掉之前的大号“白圈 + 红点”（直径约 12px）；
- 换成小号 SVG 定位图钉：
  - 针尖精确定位在当前报警点；
  - 宽度约 7.5px、高度约 11px；
  - 红色填充 + 白色描边 + 白色中心小圆点；
  - `<title>当前报警位置</title>`，可悬停提示；
- 仍保留：
  - 当前报警轨迹红色加粗高亮；
  - 当前轨迹唯一的红色方向箭头；
  - 无红色报警框。
- 涉及文件：
  - `frontend/app/pages/home.js`
  - HTML 统一 `v=20261227a`

**验证**
首页报警卡片，任务 205 帧 5：

```text
位置标记变为小号红色定位图钉
针尖落在当前报警点
不再是大白圈
轨迹高亮和唯一箭头保持不变
```

**提交**
```text
`a0e47a9 style(alerts): replace large alert marker with compact location pin`
```

---

## 18. 缩小轨迹箭头尺寸，改为更小的实心箭头

**用户反馈**
箭头明显太粗，建议用小一点的实心或空心试试。

**修改**
- 报警轨迹地图：
  - 当前报警轨迹箭头尺寸从 `max(16, W×0.038)` 缩小到 `max(9, W×0.019)`，约为之前的一半；
  - 末端箭头乘 1.15 后仍明显小于原尺寸；
  - 箭头张角从 0.5 rad 收窄到 0.44 rad，整体更细长；
  - 保持红色实心小箭头，不再使用大三角。
- 播放器主画面轨迹箭头同步缩小：
  - 正常 5px → 3.5px；
  - close preview 3.2px → 2.4px；
  - 张角同样收窄为 0.44 rad。
- 涉及文件：
  - `frontend/app/pages/home.js`
  - `frontend/app/pages/task.js`
  - HTML 统一 `v=20261227b`

**验证**
首页报警卡片，任务 205 帧 5：

```text
当前报警轨迹红色箭头明显变小
箭头仍能看出方向
不再有大红三角压住轨迹
小号定位图钉保持不变
```

**提交**
```text
`b549854 style(alerts): shrink trajectory arrowheads to a subtle solid marker`
```

---

## 19. 方向指示移出轨迹线：起点旁短虚线 + 空心箭头

**用户反馈**
箭头放在轨迹线上效果仍不好；建议把箭头从轨迹线上拿下来，在轨迹旁另起一条虚线 + 箭头指示方向，并且只在开头一段显示。

**修改**
- 报警轨迹地图不再在轨迹线上画任何箭头；
- 新增 `svgDirectionGuide`：
  - 取轨迹开头约 5 个点估算起始方向；
  - 在起点旁偏移约 10px（`0.045 × 视频宽`）另起一条**红色短虚线**；
  - 虚线末端是一个**空心 V 形小箭头**（不是实心大三角）；
  - 虚线长度约 16–35px，只在轨迹开头一小段显示；
  - 自动在轨迹两侧中选择离其他轨迹更远、且在画面内的一侧；
  - 与轨迹线不接触、不重叠；
- 保留：
  - 当前报警轨迹红色加粗高亮；
  - 小号定位图钉；
  - 无红色报警框；
  - 其他轨迹只有线条，无方向标。
- 涉及文件：
  - `frontend/app/pages/home.js`
  - HTML 统一 `v=20261227c`

**验证**
首页报警卡片，任务 205 帧 5：

```text
轨迹线上没有箭头
当前轨迹起点旁出现一条红色短虚线
虚线末端是空心小箭头
虚线只在开头一小段
小号定位图钉、红色轨迹高亮、无红框保持不变
```

**提交**
```text
`6e81b39 style(alerts): replace inline arrows with dashed direction guide at track start`
```

---

## 20. 按用户选择实现 B+C：时间珠 + 外置图例，并换成半透明棒棒糖定位标记

**用户选择**
采用方案 B（时间珠）+ C（极简路径 + 外置图例）；位置标记从图钉换成棒棒糖版本，并加透明度，避免挡住下面的轨迹。

**修改**
- 报警轨迹地图：
  - 去掉所有箭头和虚线；
  - 其他 10 条轨迹：彩色细线（1.55px，opacity 0.82）作为上下文；
  - 当前轨迹：整条淡红，告警帧之前亮红 3px；
  - 起点：白色空心圆（红边）；
  - 时间珠：
    - 沿当前轨迹按约 4 段等间隔放置（`step = ceil((n-1)/4)`，最多约 3~4 个）；
    - 告警帧之前的时间珠实心较强，告警之后的时间珠降低透明度；
    - 说明：本次报警帧 5 只有 6 个点，若只在告警前放珠子会全部挤在一起；因此全轨迹分布，告警前路径仍保持红色高亮；
- 位置标记换成“棒棒糖”：
  - 半透明红色圆头（`fill-opacity: 0.58`）+ 白色描边 + 白色中心；
  - 细红杆连接到精确的报警点；
  - 圆头略向右上方偏移，避免和起点/时间珠重叠；
  - 报警点保留小红点；
  - 半透明圆头和细杆让下方被挡住的轨迹仍然可见；
- 地图下方新增外置图例：
  ```text
  起点 ○  ● 时间珠  →  ● 报警点
  ```
- 仍不画红框；不把轨迹画回缩略图本体。
- 涉及文件：
  - `frontend/app/pages/home.js`
  - `frontend/app/style.css`
  - HTML 统一 `v=20261227e`

**验证**
任务 205 帧 5 报警卡片：

```text
当前轨迹：红色高亮
时间珠：沿轨迹可见，起点空心
定位标记：半透明红色棒棒糖圆头 + 细杆 + 准确落点
圆头下仍能看到部分轨迹
下方图例：起点 / 时间珠 / 报警点
无箭头、无虚线、无红框
```

**提交**
```text
`f2f58be feat(alerts): implement B+C trajectory beads, legend and translucent lollipop marker`
```

---

## 21. 报警点标记改为细脚针头

**用户澄清**
报警点要用“细脚的针头”那个素材，不是图钉，也不是粗杆的棒棒糖。

**修改**
- 报警点标记重新画成细脚针头：
  - 针杆：1px 细红线，长约 6.6px；
  - 针头：小圆头，半径约 3px；
  - 圆头为半透明红色（`fill-opacity: 0.56`）+ 白色描边 + 白色中心；
  - 针尖：最下方小红点，精确落在当前报警点；
  - 针头略向右上方偏移，避免和起点、时间珠挤在一起；
- 圆头半透明 + 细针杆，被遮住的轨迹仍然可见；
- 图例里的报警点图标同步改为“小圆头 + 细针脚”的针头；
- B+C 其他内容保持不变：时间珠、起点空心圆、外置图例、无箭头/虚线/红框。
- 涉及文件：
  - `frontend/app/pages/home.js`
  - `frontend/app/style.css`
  - HTML 统一 `v=20261227f`

**验证**
任务 205 帧 5：

```text
报警点变成细脚针头：小圆头 + 1px 细针杆 + 落点小红点
圆头半透明，下方轨迹可见
图例也显示细脚针头
时间珠、B+C 图例保持不变
```

**提交**
```text
`1bac401 style(alerts): use thin-stem needle marker for alert point`
```

---

## 22. 报警点改用现成图标素材（Twemoji Round Pushpin）

**用户反馈**
不要再自己画，去找一个现成素材；要“细脚的针头”那个。

**修改**
- 不再手绘针头，引入现成开源图标：
  - 素材：Twemoji `Round Pushpin`（U+1F4CD，圆头图钉/细脚针头）；
  - 文件：`frontend/app/assets/round-pushpin.svg`；
  - 来源：`https://github.com/jdecked/twemoji/blob/main/assets/svg/1f4cd.svg`；
  - 许可：CC-BY 4.0（见 `frontend/app/assets/round-pushpin.LICENSE.txt`）。
- 轨迹地图中使用 SVG `<image>` 引用该素材：
  - 按素材自身的针尖坐标 `(18, 35)` 对齐当前报警点，确保针尖落在位置点上；
  - 大小 `max(38, W × 0.068)`，约为卡片上的 15px 高；
  - 顺时针倾斜 10°，让圆头避开起点时间珠；
  - 整体 `opacity: 0.8`，圆头下被遮住的轨迹仍然可见；
- 地图下方图例里的报警点图标也改用同一个素材 `<img>`，不再用 CSS 手绘；
- 删除之前手绘的针头/棒棒糖路径和 CSS 图例伪元素；
- B+C 的时间珠、起点空心圆、外置图例、无箭头/虚线的其余部分不变。
- 涉及文件：
  - `frontend/app/pages/home.js`
  - `frontend/app/style.css`
  - `frontend/app/assets/round-pushpin.svg`
  - `frontend/app/assets/round-pushpin.LICENSE.txt`
  - HTML 统一 `v=20261227g`

**验证**
任务 205 帧 5：

```text
报警点：现成 Twemoji 红圆头细脚针头图标
针尖对齐报警点，半透明圆头下可见轨迹
图例中的报警点也使用同一图标
时间珠、无箭头/虚线/红框保持不变
```

**提交**
```text
`8b3f34b feat(alerts): use Twemoji round pushpin asset for alert marker and legend`
```

---

## 23. 图钉与时间珠重合时虚化时间珠

**用户需求**
如果报警点图标与时间珠重合，就把时间珠虚化。

**实现**
- 在 `buildTrackMapSvg` 中做几何碰撞检测：
  - 按 Twemoji 图钉素材的实际几何取两段：
    - 圆头：半径 `8 × iconScale`；
    - 针杆：从针尖到圆头下方的胶囊线段，半径 `4.2 × iconScale`；
  - 考虑图钉顺时针倾斜 10°；
  - 时间珠半径 + 1.2 单位容差参与碰撞；
  - 只要珠子与圆头或针杆相交，即判为重合。
- 重合的时间珠：
  - 不再绘制白描边；
  - `fill-opacity` 降到 0.28；
  - 加 SVG `feGaussianBlur`（`stdDeviation="3.2"`）虚化；
  - 每个报警卡片使用独立 filter id，避免多卡片冲突。
- 不重合的时间珠保持原样式：红色实心 + 白边。
- 涉及文件：
  - `frontend/app/pages/home.js`
  - HTML 统一 `v=20261227i`

**验证**
任务 205 帧 5：

```text
与图钉圆头/针杆重合的时间珠：变为淡红色虚化光晕
其他时间珠：保持清晰红点
图钉仍使用 Twemoji 素材、半透明 0.8
B+C 图例、起点、轨迹高亮不变
无 JS 报错
```

**提交**
```text
`379b264 feat(alerts): blur time beads overlapping the alert pin`
```

---

## 24. 报警点图钉扶正；被压住的起点空心圆同步虚化

**用户反馈**
报警点是歪的。

**修改**
- 去掉报警点图钉的 10° 顺时针旋转，恢复**竖直**针头；
  - 针尖仍然精确对齐当前报警点；
  - 图钉仍使用 Twemoji 素材、`opacity: 0.8`；
- 图钉碰撞检测的倾斜角同步改为 0，圆头/针杆的位置与实际图钉一致；
- 图钉扶正后会和起点空心圆重叠，新增处理：
  - 起点空心圆与图钉圆头/针杆重合时，同样用虚化 + 低透明度（0.22）处理；
  - 不再出现“针头里面套一个圆环”的双层圆环；
  - 不重合时起点仍是空心红边圆；
- 与图钉重合的时间珠仍保持第 23 条的虚化逻辑。
- 涉及文件：
  - `frontend/app/pages/home.js`
  - HTML 统一 `v=20261227k`

**验证**
任务 205 帧 5：

```text
报警点图钉竖直、不歪
针尖对齐报警点
与图钉重叠的起点空心圆变虚化，不再叠成双层圆环
重叠的时间珠保持虚化
其他时间珠仍清晰
```

**提交**
```text
`bbd3771 fix(alerts): straighten alert pin and fade overlapped start marker`
```

---

## 25. 待补充

（下一条问题修复后在此追加）
