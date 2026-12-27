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

## 3. 待补充

（下一条问题修复后在此追加）
