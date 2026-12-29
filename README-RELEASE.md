# RGB-T v1.0.0 — Release 附件说明

推荐下载 **`rgb-t-v1.0.0-release-assets.zip`**（完整保留 `.env.release.example` 等文件名）。
解压后推荐直接双击根目录 **`start.cmd`**，无需手动编辑配置。

详细中文步骤见压缩包根目录的 **`使用说明.txt`**；下面是简版。

## 运行前提

- Windows 10/11 + Docker Desktop（WSL2 后端），Docker 已启动
- NVIDIA GPU + 驱动 + Docker GPU 透传（`nvidia-smi` 正常）
- 可联网拉取 GHCR 镜像（API 约 13GB，首次启动需要时间）
- 17800 / 17880 端口空闲

## 一键启动（Windows）

1. 解压 zip 到任意目录；
2. 双击 **`start.cmd`**；
3. 首次启动会自动生成 `.env.release`（随机密钥、数据库密码、管理员密码），窗口会打印：

   ```text
   admin username: admin
   admin password: <随机密码>
   ```

   请保存这个密码；
4. 健康检查通过后自动打开 <http://localhost:17880>；
5. 再次双击 `start.cmd` 只会打开页面；停止用 **`stop.cmd`**（保留数据）。

Linux/macOS：`chmod +x scripts/*.sh start.sh stop.sh && ./start.sh`。

## 手动启动（不用根目录脚本时）

```powershell
Copy-Item .env.release.example .env.release
# 至少修改 SECRET_KEY / POSTGRES_PASSWORD / SEED_ADMIN_PASSWORD
docker compose -f docker-compose.release.yml --env-file .env.release up -d
```

## 附件内容

- `start.cmd` / `stop.cmd` / `start.sh` / `stop.sh`：根目录一键入口
- `使用说明.txt`：中文使用/排障
- `docker-compose.release.yml`
- `.env.release.example`（复制为 `.env.release` 后修改；zip 内保留原名）
- `scripts/`：构建/启动脚本（`build-release.cmd -Push` 可构建并推 GHCR）
- `docs/`：发布指南、Release notes、验收记录
- `SHA256SUMS.txt` / zip 的 `.sha256`

## 镜像（Public，无需登录）

```text
ghcr.io/susansoucia/rgb-t-api:v1.0.0
ghcr.io/susansoucia/rgb-t-web:v1.0.0
```

默认管理员账号 `admin`，密码见首次运行 `start.cmd` 的输出或 `.env.release` 的 `SEED_ADMIN_PASSWORD`。
管理员密码只在首次初始化数据库时生效；修改 `.env.release` 后如果数据库已存在，需要 `down -v` 重置（会清空 release 数据）。
