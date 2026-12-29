# 独立前端（frontend/app）

> 依据：`docs/登录界面.docx` 里你画的前端构想
> 状态：**已实现并通过实际渲染验证**（用无头 Edge 截图核对过四个页面）

---

## 1. 怎么跑

```powershell
docker compose up -d                       # 后端 17800 + 数据库
docker compose --profile web up -d         # 前端 17880
```

打开 **<http://localhost:17880/>**，用 `admin / Admin@12345` 登录。

### 多页结构（每个界面一个独立 URL）

```
http://localhost:17880/login.html         登录
http://localhost:17880/register.html      注册
http://localhost:17880/upload.html        上传素材 + 划定警戒区域
http://localhost:17880/tasks.html         检测任务列表
http://localhost:17880/task.html?id=17    检测详情
http://localhost:17880/alerts.html        报警情况
```

`index.html` 只是个跳转入口：有 token 去 `tasks.html`，否则去 `login.html`。
页面之间用普通 `<a href>` 跳转，没有 hash 路由。

前端是**纯静态站点、无需构建**：原生 JS，没有任何 npm 依赖。
`frontend/app` 通过 bind mount 挂进一个 `python:3.11-slim` 容器，
用 `python -m http.server` 托管（这个镜像本地已有，不用拉新镜像）。

> 以后前端组员要上 Vue，只需替换 `frontend/app` 的内容，
> 或者把 compose 的 `web` 服务换回 `docker/web.Dockerfile`（已留好）。

---

## 2. 页面与后端接口的对应

| 文档里的界面 | 实现页面 | 用到的接口 |
|---|---|---|
| 登录界面 1：常规登录 | `login.html` | `POST /api/auth/login`、`GET /api/auth/me` |
| 登录界面 2：常规注册 | `register.html` | `POST /api/auth/register`（**受开关控制**） |
| （文档外补充）上传 + 划区域 | `upload.html` | `POST /api/media`、`GET /api/media/{id}/poster`、`POST /api/regions`、`POST /api/detect-tasks` |
| 业务界面 1：检测任务列表 | `tasks.html` | `GET /api/detect-tasks` |
| 业务界面 2：检测详情 | `task.html?id=N` | `GET /api/detect-tasks/{id}`、`/frames`、`/detections`、`GET /api/media/{id}/video`、`GET /api/regions`、`GET /api/detect-tasks/{id}/render` |
| 业务界面 3：报警情况 | `alerts.html` | `GET /api/alerts`、`POST /api/alerts/{id}/confirm` |

### 界面 1 的字段（文档要求逐条对上）

文档要求「媒体名+扩展名、长、宽、帧率、总帧数、总时长」，表格列依次是：

```
ID | 媒体文件 | 分辨率 | 帧率 | 总帧数 | 总时长 | 模式 | 状态 | 处理帧数 | 耗时 | 创建时间
```

双击任意行进入界面 2（**只响应双击**，避免单击误跳）。

### 界面 2 的实现方式

- **自动播放**：进页面即播（见下面 §5.3，浏览器要求静音）
- **进度条 + 播放/暂停 + 跳看**：`<video>` 元素原生能力，后端 `/media/{id}/video` 支持 HTTP Range
- **逐帧**：`currentTime ± 1/fps`（用 `media.fps`）
- **报警帧醒目标记**：进度条上按 `frame_ts_ms / duration_ms` 定位红色竖标；下方另有「报警帧」快捷按钮，点击跳到该帧时间点并**自动恢复播放**
- **检测框叠加**：canvas 覆盖层，按当前播放时间选**最接近的已处理帧**绘制；绿色=区域外，红色=侵入

### 界面 3 的实现方式

缩略图卡片网格，每张卡显示：媒体名、帧号、时间、分数、出现次数、确认状态 + 确认按钮。
点卡片跳到界面 2 的对应任务。

---

## 2.1 上传素材 + 划定区域（`upload.html`）

一条龙三步，做完直接跳详情页：

```
选文件 → 上传 → 画面出现首帧预览 → 拖拽画矩形 → 保存区域 → 开始检测 → 跳 task.html
```

- **视频也能画框**：后端 `GET /api/media/{id}/poster` 会取视频首帧转 JPEG 返回，不落盘
- **图像类型**直接返回原图
- 画框逻辑与 MVP 控制台一致（`isDrawing` 驱动、单击丢弃、归一化到 `[0,1]`）
- 红外文件可选；上传成对后 `ir` / `fusion` 模式才可用

## 2.2 视频上叠加区域轮廓 + 导出标注视频

**页面内叠加**：`task.html` 把该媒体的所有区域画成**橙色半透明 + 轮廓 + 名称**，
叠在检测框下层。右上角有「显示警戒区域」开关。区域名用 canvas 渲染，
中文正常显示。

**导出标注视频**：右上角「下载标注视频」，后端 `GET /api/detect-tasks/{id}/render`
把区域轮廓 + 检测框**烧进画面**，输出可下载的视频。

| 行为 | 说明 |
|---|---|
| 输出格式 | **默认 MP4(H.264)** —— PPT/手机/浏览器都能放；没有 ffmpeg 时自动退回 **WebM(VP8)** |
| 区域轮廓 | **每一帧都画**，便于持续看出重点区域 |
| 检测框 | 只在「已处理帧」上更新；抽帧步长 >1 时沿用最近一个已处理帧 |
| 框的颜色 | 绿=区域外，红=区域内（带 `IN` 标记和置信度） |
| 角落标注 | 帧号，方便和页面上的时间轴对照 |
| 缓存 | 结果缓存在 `data/uploads/renders/`，加 `?refresh=true` 强制重渲染 |

> **视频里的区域名默认是英文 `Region 1`**：`cv2.putText` 只支持 ASCII。
> 想让导出视频显示中文，把一个**开源授权**的中文字体丢进
> `backend/app/assets/fonts/` 即可（不用重建镜像），详见该目录的 README。
> 页面上的中文名一直正常显示（canvas 渲染）。

---

## 3. 后端为这个前端补了什么

四件事，都很小但缺一不可：

| 补充 | 为什么需要 |
|---|---|
| **CORS**（放行 localhost 任意端口） | 前端和后端不同源，浏览器默认拦跨域请求 |
| `GET /api/media/{id}/video` | 播放和跳看需要原始视频；`FileResponse` 自带 Range → 可拖进度条 |
| 任务响应带 `media` 摘要 | 界面 1 要显示媒体名/分辨率/帧率/帧数/时长。放进任务响应里，20 条任务就省掉 20 次额外请求（避免 N+1） |
| 告警响应带 `snapshot_url` + `media_name` | 界面 3 的缩略图与媒体名。（媒体名是批量查的，同样避免 N+1） |

另外加了 `POST /api/auth/register`，**默认开放**——见下。

---

## 4. 注册：需求说明书那条已确认是笔误

`docs/登录界面.docx` 要求登录页有「注册」跳转。而**需求说明书 V1.0 的 FR-01** 原本写着
「管理员创建、禁用账户及重置密码，**不开放自主注册**」。

**这条已确认为笔误**：实际要支持用户在登录页自行注册。所以按需求文档的意图放开。

```python
# backend/app/core/config.py
allow_self_register: bool = True     # 默认为开启
```

- 注册成功后前端**直接自动登录**并跳转任务列表，省得再输一次密码
- 自主注册的用户**只能拿到 `user` 角色**，注册不出管理员
- 想临时锁定（比如答辩前不想让人乱注册）：把 compose 里
  `ALLOW_SELF_REGISTER` 设为 `"false"`，接口会返回 `403 REGISTER_DISABLED`，
  页面提示「管理员暂时关闭了自主注册」

> ⚠️ **需求说明书要跟着改**：它现在还是交付物之一，里面写着"不开放自主注册"。
> 请把 FR-01 改成支持自主注册，并升版本号 / 记一条变更
> （例如 V1.1），否则**文档和实现对不上，验收时会被问**。
> 登录后仍不允许自助改密/删号，这部分仍归管理员。

---

## 5. 两个技术上的坑（都已处理，别再踩）

### 5.1 取图取视频必须走 fetch + blob

`<img src>` 和 `<video src>` 发出的请求**带不了 `Authorization` 头**，
而媒体接口都要鉴权 → 直接 401，页面表现为白屏/黑屏。

所以 `app.js` 里统一用 `blobUrl(apiPath)`：带 token fetch → `res.blob()` →
`URL.createObjectURL()`。带 Map 缓存，避免重复拉同一张缩略图。

> 这是把接口全部加密后的必然代价。更"正规"的做法是签发短时效的签名 URL
> （token 不进 URL、也不进浏览器历史），后续可以升级。

### 5.2 演示视频必须能被浏览器解码

**Chromium 内核不支持 MPEG-4 Part 2（`mp4v`）编码。** 用 OpenCV 生成的
`mp4v` 视频在浏览器里表现为黑屏 + 解码失败。

本项目 api 镜像里的 OpenCV **没有 libx264 编码器**（实测 `avc1`/`H264` 都
`opened=False`），所以**不要用 OpenCV 造 H.264 演示视频**。两条可行路线：

| 路线 | 命令 / 做法 |
|---|---|
| 真实素材（推荐） | 手机/相机录的 mp4 通常是 H.264，直接可用；不确定就转一次：<br>`ffmpeg -i in.mp4 -c:v libx264 -pix_fmt yuv420p out.mp4` |
| 没有 ffmpeg 时造测试片 | 用 OpenCV 写 **WebM + VP8**（Chromium 原生支持）：<br>`cv2.VideoWriter('x.webm', cv2.VideoWriter_fourcc(*'VP80'), 25, (w, h))`<br>实测 `readyState=4 / 640×360 / duration=3.00 / err=none`，可正常播放 |

前端已做兜底：6 秒拿不到元数据或触发 `error` 时，直接在画面上写出
「浏览器无法播放该视频」+ 转码命令，不会一直转圈。

### 5.2.1 MP4 导出靠 pip 的 ffmpeg，不靠 apt

导出标注视频需要 H.264 编码，而 OpenCV 自带编码器没有 libx264。
镜像里**没有**用 apt 装 ffmpeg，而是用 pip 的 `imageio-ffmpeg`
（自带一份静态 ffmpeg，约 25MB）。

原因是实测出来的：apt 装 ffmpeg + 中文字体要拉 **269 个包 / 222MB**，
受限网络下代理会随机返回 502，构建反复失败（折腾了近一小时）。
换 pip 后一次成功，而且顺手把 `build-essential`/`libpq-dev` 去掉
（`psycopg[binary]` 是预编译 wheel，不需要编译器），镜像从 1.15GB 降到 **813MB**。

另外 apt 源已换成**阿里云 https**：容器内直连 `deb.debian.org` 只有 ~900 B/s，
走宿主代理会 502，阿里云 80 端口 404，只有 **阿里云 443** 稳定（6 秒拿到索引）。

### 5.3 自动播放需要静音

浏览器策略：**未静音的视频不允许自动播放**。所以 `task.html` 里：

```js
vid.muted = true;        // 静音是自动播放的前提
await vid.play();        // 被拦截则退回手动，并提示用户点「播放」
```

本项目的视频没有音轨，静音对体验没有影响。
如果自动播放被策略拦下（例如某些企业策略），页面会提示并保留播放按钮，
不会出现"点了没反应"。

> 实测：`play()` 返回 resolved，视频播到 `00:03/00:03`，画面与叠加框正常渲染。

---

## 6. 已知限制

| 限制 | 说明 |
|---|---|
| 叠加框只在"已处理帧"上更新 | 抽帧步长 5，所以框会每 5 帧跳一次（不是卡顿，是没有那些帧的数据） |
| 视频整段读进内存 | 为了鉴权走 blob；几分钟的演示视频没问题，长视频要改成签名 URL + Range |
| 逐帧步进依赖 `fps` | `fps` 缺失时按 25 兜底 |
| 报警框染色只标第一个框 | 前端不做几何判定，直接复用后端的 `intrusion_count`；精确到"哪个框侵入"以后端为准 |
| 没有上传入口 | 上传目前仍在 MVP 控制台（`/ui/`）；文档里的三个业务界面没提上传，如果需要可以加 |

---

## 7. 交给前端组员的建议

1. **先跑一遍再改**：`docker compose --profile web up -d` → http://localhost:17880 看页面
2. **换 Vue 时接口不用动**：契约在 `docs/api.md`，本次新增的 video / media 摘要 /
   snapshot_url 已经写进该文档
3. **两个坑务必保留处理方式**：blob 取媒体、H.264 要求（见 §5）
4. **坐标是归一化的**：画框、画框叠加都基于 `[0,1]`，页面缩放要正确换算
   （需求 §3.2.1 是验收必查项）。MVP 里 `norm()` 的写法可以直接抄

### 文件结构

```
frontend/app/
├── index.html      入口，只做跳转（有 token → tasks，否则 login）
├── login.html      登录页
├── register.html   注册页
├── tasks.html      检测任务列表
├── task.html       检测详情（?id=N）
├── alerts.html     报警情况
├── common.js       公共逻辑：请求封装、鉴权、取 blob、格式化、顶栏注入
├── style.css       全部样式
└── pages/
    ├── login.js
    ├── register.js
    ├── tasks.js
    ├── task.js
    └── alerts.js
```

**加新页面**的做法：建一个 `xxx.html`（引入 `common.js` + `pages/xxx.js`），
在 `pages/xxx.js` 开头调 `await requireAuth(); mountTopbar('xxx');`，
再把入口加到 `mountTopbar` 的 `<nav>` 里。


---

## 附：上传页的模态选择（待做，2026-11-24）

上传页目前只有「可见光文件」和「红外文件（可选）」两个输入框，靠**文件槽位**推断模态：

- 传了红外文件 → `has_ir=True` → 可能走 `ir` / `fusion`
- 只传一个文件 → `has_ir=False` → 只能走 `rgb`

**问题**：单张热红外图传进第一个槽位，会被判成 rgb 模式，
用**可见光模型**去跑热红外图 → **0 检出**（接入真 RGB 模型后实测）。

**建议**：在上传页加一个下拉——

```
素材类型： 自动 / 可见光 / 热红外
```

- 选「自动」→ 保持现在的槽位推断
- 选「可见光」/「热红外」→ 直接指定 modality，不看槽位

后端配合：`TaskCreate` 接受显式的 `ref_modality`（字段已存在，值域 `rgb` / `ir`，默认 `rgb`），
`pipeline` 里优先用它、而不是靠 `has_ir` 推断。

详细的根因与复现命令见 `docs/architecture.md` 附录二。


---

## 附：演示视频与"黑屏"排查（2026-11-27）

### 两段可用的测试素材

用 UAV-CB 的连续帧合成（真实户外航拍，每帧都有无人机），可直接上传测试播放：

| 文件 | 规格 | 路径 |
|---|---|---|
| `uavcb_outdoor_30s.mp4` | H.264 / 1280×720 / 30fps / 900 帧 / 28.6 MB | `demo_videos/`、容器内 `/data/uploads/demo/` |
| `uavcb_outdoor_6s_360p.webm` | VP9 / 640×360 / 30fps / 180 帧 / 2.2 MB | 同上 |

生成方式：从 `uavcb/building/visible/building_visible_1_*.jpg` 取连续帧 →
`imageio-ffmpeg` 的 ffmpeg 编码（容器里没有系统 ffmpeg，用 pip 包自带的那份）。

### ⚠️ headless 截图判"黑屏"不可信

用 `msedge --headless=new --virtual-time-budget=N --screenshot` 验证播放时会踩一个坑：

**虚拟时间会快进定时器，但不会等网络**。所以 blob 还在下载时截图就发生了，
视频区显示黑底 + "加载中"。实测规律与**文件大小**相关，与编码无关：

| 素材 | 大小 | headless 截图 |
|---|---|---|
| patrol_demo.webm | 22 KB | ✅ 出画 |
| tiny_1s_160p.webm | 21 KB | ✅ 出画 |
| uavcb_outdoor_6s_360p.webm | 2.2 MB | ❌ 黑屏 |
| uavcb_outdoor_30s.mp4 | 28.6 MB | ❌ 黑屏 |
| uavcb_outdoor_6s_360p.mp4 | 2.0 MB | ❌ 黑屏 |

**结论**：headless 里黑屏只代表"截图时还没加载完"，不代表真实浏览器放不了。
要判断编码是否真的不支持，看 `video.error`（`MediaError.code=4` 才是"不支持该编码"）。

### 顺带修掉的一个真 bug

原来详情页用了 6 秒看门狗：超时就断言"浏览器无法播放该视频，最常见原因是 mp4v"。
实际在慢网络 / 大文件下，**定时器会先于解码完成触发，误报"无法播放"**（本次就是被它误导）。

现在改成：

- 只有 `video` 的 `error` 事件才展示"无法播放"，文案按 `MediaError.code` 分别说明
- 超时只提示"视频加载较慢，仍在等待…"，不断言失败
- `loadedmetadata` 一到就清掉定时器

---

## 8. 2026-12-27 播放器与轨迹前端增强（最终归并）

本节汇总 2026-12-27 的前端修复最终状态；逐项细节见 `docs/frontend-fix-log-2026-12-27.md`，轨迹方案调研见 `docs/trajectory-visualization-options-2026-12-27.md`。

### 8.1 最终功能

- **处理完成原地收尾**：`finishLive()` 不再 `location.reload()`，视频不黑屏、不回到开头。
- **报警缩略图**：
  - 区域轮廓 + 检测框 + 分数/侵入标记；
  - 左上角 `2.0×` 无人机放大窗（原始帧裁剪）；
  - 点击卡片进入 `task.html?id=...&frame=...`，暂停在报警帧。
- **长按上一帧/下一帧**：330ms 后连续步进，间隔从 230ms 每次 ×0.82 加速到最低 45ms；到边界静默停止。
- **悬停预览**：
  - 底部进度条 + 右侧“报警帧/全部处理帧”滑块共用预览；
  - 160×128 预览，含区域、检测框、状态/分数、compact 轨迹、时间/帧号；
  - 预览视频预加载；latest-wins seek（不做 35ms 防抖）；350ms guard；不改主播放位置；
  - 固定定位挂到 body，不被侧边滚动容器裁切。
- **底部进度条（Plyr Clean 02）**：
  - 5px 圆角轨 + 5px 已处理/已播放 + 13px 白芯蓝边圆点（hover 加淡蓝 ring）；
  - 报警帧按连续区间合并为 5px 红色区间带，不再逐帧画 18px 红柱；
  - 右侧“报警帧 / 全部处理帧”原生 range 也改为同款 5px 轨 + 13px thumb + 蓝色已选填充；
  - 点击/拖动跳看、buffer 限制、悬停预览保持不变；选型与素材见 `docs/progress-bar-options-2026-12-29.md`。
- **上传素材提示语清理**：移除首页与独立上传页“选完文件会立刻用本地首帧做预览，不必等上传完成就能画框。”，首帧预览/上传中画框功能不变。
- **任务页轨迹查看**：
  - 工具区 `显示轨迹`（默认开）；
  - 按 `track_id` 重建并切段；彩色平滑路径；
  - 仅当前活动轨迹显示 `轨迹 N` 胶囊标签 + 小方向箭头；无深色描边；
  - 进度条/侧边滑块预览同步显示 compact 轨迹。
- **报警卡片轨迹分布图**：
  - 缩略图下方独立 SVG（不叠在缩略图上），`viewBox` 等于原视频宽高，几何不拉伸；
  - 全部轨迹彩色细线 + 当前报警轨迹红色高亮；
  - 最终视觉采用 **B+C**：时间珠（最多约 3~4 个）+ 外置图例；无箭头/虚线/红框；
  - 报警点使用 **Twemoji Round Pushpin** 现成素材（细脚针头），竖直、半透明 0.8；
  - 与图钉圆头/针杆重合的时间珠、起点圆自动虚化；
  - 报警卡片全轨迹由 `/api/detect-tasks/{id}/detections` 按 task 去重拉取后重建。
- **视频页采样帧与判定依据**：
  - 任务详情页的 `decision_evidence` 不再展开原始 JSON；
  - 改为结构化面板：判定结果/摘要 chips、采样帧统计表（RGB/IR 亮度/对比度/清晰度）、阈值判定卡片（正常/触发）、可展开的分段评估列表、置信度反馈；
  - 未知字段折叠展示；解析失败保留原文 fallback。
- **任务页“返回列表”按钮**：
  - 选用 02 Phosphor ArrowLeft Bold 图标（`assets/back-arrow-bold.svg`，MIT）；
  - 蓝色渐变胶囊 + 白色图标/文字，hover/active/focus 状态，深色背景上第一眼醒目。
- **任务页“基本信息”**：
  - 处理概况三列：处理帧数（进度条/百分比）、端到端 + 推理累计的上下堆叠时间卡（右侧环形饼图圆心只显示百分比，悬停/聚焦有自定义占比 tooltip）、平均推理；
  - 媒体参数一行：分辨率、帧率、总时长（总帧数/抽帧步长已按要求移除）；
  - 判定区：模式标签 + 选择原因 + 采样帧依据折叠面板；
  - 处理中 / 收尾时实时同步帧数、进度、耗时和推理指标。
- **报警确认原地更新**：
  - `home.js` / `alerts.js` 点击“确认”后只更新当前卡片为“已确认”，不再重新拉取报警列表、detections、缩略图或轨迹；
  - 不再表现为整页刷新/列表闪动；未确认筛选下仅移除该卡片。
- **高级设置页（管理员）**：
  - 入口 `settings.html`；首页/顶栏对 admin 显示“高级设置”；
  - 顶部引擎位：结果级融合（默认）与特征级 OAFA-lite 均已接入，可在卡片间切换；保存后对 fusion 模式的新任务生效；
  - 5 个分组 / 36 项参数：结果级融合、自适应模态选择、轨迹与运动门控、告警与区域、检测基础；
  - 文案精简：无页顶副标题/页脚说明/引擎长描述/只读运行环境条/分组说明；字段说明与默认值收进 hover title；
  - 保存到 `/api/settings/advanced`，持久化 `/data/uploads/settings/advanced.json`；支持恢复默认值、字段修改标记、运行中任务拦截；
  - 详细说明见 `docs/advanced-settings.md`。

### 8.2 最终缓存版本

所有 HTML 静态资源统一：

```text
v=20261229c
```

### 8.3 最终涉及的主要文件

| 文件 | 职责 |
|---|---|
| `frontend/app/pages/task.js` | 原地收尾、长按步进、seek preview、任务轨迹叠加 |
| `frontend/app/pages/home.js` | 报警缩略图、轨迹 SVG 地图、Twemoji 图钉/虚化、确认原地更新 |
| `frontend/app/pages/alerts.js` | 报警列表、确认原地更新 |
| `frontend/app/pages/settings.js` + `settings.html` | 管理员高级设置页（参数分组、保存/默认值、引擎状态） |
| `frontend/app/common.js` | 管理员“高级设置”导航入口 |
| `frontend/app/style.css` | seek preview、轨迹图/图例、长按态 |
| `frontend/app/assets/round-pushpin.svg` + LICENSE | Twemoji 细脚针头素材（CC-BY 4.0） |
| `backend/app/schemas/alert.py` / `api/alerts.py` | 报警展示附加字段（只读、无迁移） |
| `backend/app/schemas/task.py` / `api/tasks.py` | 检测框 track 字段（既有） |

### 8.4 数据/接口要点

- `/api/alerts` 新增只读展示字段：`region_name`、`region_shape_type`、`region_points`、`bbox`、`bbox_score`、`bbox_class`、`track_id`、`track_points`、`media_width`、`media_height`；
- 全轨迹不新增接口：前端复用 `GET /api/detect-tasks/{id}/detections`；
- 轨迹切段：断帧 > 4、状态从 confirmed/static 回退到 tentative、mode 变化；
- 没有改模型、没有加迁移、没有动已部署模型权重。
