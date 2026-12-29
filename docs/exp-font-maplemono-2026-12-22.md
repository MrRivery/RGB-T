# 画框字体切换为 MapleMono

日期：2026-12-22

## 改了什么

项目原本网页 Canvas 画框使用系统字体栈：

```text
ui-monospace, Consolas, monospace
```

导出的标注视频由 `render.py` 用 PIL 绘制，按候选顺序查找中文字体；当前仓库只有 MapleMono，所以后端回退到它。

现在统一为 **Maple Mono NF CN Regular**：

```text
MapleMono-NF-CN-Regular.ttf
```

## 前端

1. 把字体复制到静态资源：

```text
frontend/app/fonts/MapleMono-NF-CN-Regular.ttf
```

大小约 20.5 MB。

2. `frontend/app/style.css` 顶部新增：

```css
@font-face {
  font-family: "MapleMono";
  src: url("fonts/MapleMono-NF-CN-Regular.ttf") format("truetype");
  font-weight: 400;
  font-style: normal;
  font-display: swap;
}
```

3. `task.js` 的三处 Canvas `ctx.font` 改为：

```js
ctx.font = '12px MapleMono, ui-monospace, Consolas, monospace';
```

覆盖：

- 检测框标签；
- 区域标签；
- 轨迹相关文字。

4. `upload.js` 的预览区域标签改为：

```js
ctx.font = `${...}px MapleMono, ui-monospace, Consolas, monospace`;
```

5. `task.js` / `upload.js` 在初始化时先等待字体：

```js
await document.fonts.load('12px MapleMono');
```

避免 Canvas 第一次绘制时字体还没加载。

6. 缓存版本：

```text
style.css / task.js / upload.js / task.html / upload.html → v=20261222c
```

## 后端

`render.py` 的字体候选顺序把 MapleMono 放到最前：

```python
_FONT_CANDIDATES = (
    str(_REPO_FONT_DIR / "MapleMono-NF-CN-Regular.ttf"),
    ...
)
```

当前容器验证：

```text
/app/app/assets/fonts/MapleMono-NF-CN-Regular.ttf
```

因此导出标注视频也会使用 MapleMono。

## 验证

- `frontend/app/fonts/MapleMono-NF-CN-Regular.ttf` HTTP 200，大小 20564436；
- `style.css` 已包含 `@font-face`；
- `node --check task.js` / `upload.js` 通过；
- 用 PIL 加载该字体渲染中文/英文/数字 sample 成功；
- 后端 `cjk_font_path()` 返回 MapleMono 路径；
- Docker API/Web/DB 启动成功。

## 注意

- 字体 20.5 MB，首次打开任务页/上传页会多一次字体加载；`document.fonts.load` 会等待；
- 该字体是 CJK 等宽字体，标签可能比原来 `Consolas` 略宽；Canvas 背景按 `measureText` 计算，正常不会截断；
- 当前只改了网页 Canvas 和导出视频的字体；页面正文仍使用 `Segoe UI / Microsoft YaHei` 系统字体；
- 本轮提交在本地，**未 push 到远程**（按前一轮“先看看效果”）。
