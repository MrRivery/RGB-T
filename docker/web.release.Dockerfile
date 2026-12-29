# 主前端发布镜像：纯静态站点（无构建步骤，不需要 Node/npm）。
# 构建：docker build -f docker/web.release.Dockerfile -t rgb-t-web:v1.0.0 .
FROM python:3.11-slim AS release
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    TZ=Asia/Shanghai
WORKDIR /site
COPY frontend/app/ /site/
EXPOSE 5173
# 沿用项目 serve.py：统一 Cache-Control: no-store，避免发布后浏览器拿旧 HTML/JS。
CMD ["python", "/site/serve.py", "5173", "/site"]
