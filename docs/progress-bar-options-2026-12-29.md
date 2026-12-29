# 视频播放进度条素材与选型（2026-12-29）

## 结论

用户选定 **02 / Plyr Clean**：5px 圆角轨 + 13px 白芯蓝边圆点；报警帧改为**按连续区间合并的红色区间带**，不再逐帧画红柱。

对比板：

- [progress-bar-options-2026-12-29.html](progress-bar-options-2026-12-29.html)
- [progress-bar-options-2026-12-29.png](progress-bar-options-2026-12-29.png)

## 素材来源

| 方向 | 参考 |
|---|---|
| 01 Hover Expand | YouTube 风格；[CodePen · Custom HTML5 Video Player](https://codepen.io/alexdevero/pen/KXdYKo)、[CodePen · Video Player](https://codepen.io/deepakkarki/pen/EREbrX) |
| **02 Plyr Clean（已选）** | [Plyr](https://github.com/sampotts/plyr) scrubber（MIT；仓库已标 deprecated，仅借鉴结构，[progress.scss](https://raw.githubusercontent.com/sampotts/plyr/master/src/sass/components/progress.scss)） |
| 03 Video.js YT Skin | [Video.js](https://github.com/videojs/video.js)（Apache-2.0）、[videojs-yt-style](https://github.com/paidless/videojs-yt-style) |
| 04 Capsule Gradient | [Uiverse · range slider](https://uiverse.io/Stavros2410/wet-duck-69)（MIT）、[Dribbble · DailyUI #057](https://dribbble.com/shots/14076634-DailyUI-057-Video-Player) |
| 05 Minimal Dual Rail | [Contra · Calm View Video.js skin](https://contra.com/p/rO2bobOo-calm-view-minimal-videojs-skin)、[Dribbble · Media Player1](https://dribbble.com/shots/1593941-Media-Player1/) |

> 对比板是按参考方案在项目配色下重绘的预览，未直接复制第三方代码。

## 已实现（任务页底部 seek）

- 轨道：5px、`border-radius: 100px`、`#dfe5ec`；
- buffer：5px、`#c9dcfa`；已播放：5px、`#3d7df4`；
- thumb：13px、白底 + 2px 蓝边 + 轻阴影；hover 加淡蓝 ring；
- 报警区间：`renderSeekMarks()` 用 `groupConsecutive(hot, stride)` 合并，每段一条 5px 红色圆角带；任务 207 的 8–63 为 1 段，任务 205 的 5–55 / 57 / 59–67 为 3 段；
- 保留：点击/拖动跳看、buffer 限制、报警帧标记、悬停预览、帧号/时间。

## 右侧帧数滑块同步

- “报警帧 / 全部处理帧”的 `<input type="range" class="frame-scrub">` 改为同款 5px 圆角轨 + 13px 白芯蓝边 thumb + 蓝色已选填充；
- `bindScrubbers()` 在初始化/`input` 时用 `--scrub-pct` 更新已选比例；WebKit 用渐变轨道，Firefox 用 `::-moz-range-progress`；保留原生 range 键盘/拖动/悬停预览；
- 实测报警帧条键盘 End：帧 8 → 帧 63，填充/当前帧号/底部进度同步。

## 验证

- 任务 207：报警区间 8–63 显示为 1 条红带；点击进度条 61% → 00:06 / 帧 169，圆点与蓝填充同步，悬停预览显示 00:06 / 帧 169；
- `node --check task.js` 通过；缓存 `v=20261229b`。

## 涉及文件

- `frontend/app/pages/task.js`（`renderSeekMarks`、`#seekMarks` 改为空容器）
- `frontend/app/style.css`（`.seek` 系列）
- `docs/progress-bar-options-2026-12-29.html` / `.png`
- 缓存：`frontend/app/*.html` 统一 `v=20261229b`
