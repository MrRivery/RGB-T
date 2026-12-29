#!/usr/bin/env bash
# 启动 release 编排；首次会从 .env.release.example 生成 .env.release 并随机填密钥。
# 用法：./scripts/start-release.sh
# 本地自建镜像：API_IMAGE=rgb-t-api:v1.0.0 WEB_IMAGE=rgb-t-web:v1.0.0 ./scripts/start-release.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
ENV_FILE="${ENV_FILE:-.env.release}"
if [ ! -f "$ENV_FILE" ]; then
  cp .env.release.example "$ENV_FILE"
  hex() { if command -v openssl >/dev/null 2>&1; then openssl rand -hex "$1"; else od -An -N"$1" -tx1 /dev/urandom | tr -d ' \n'; fi; }
  SECRET="$(hex 32)"
  DBPW="$(hex 12)"
  ADMINPW="$(hex 8)"
  sed -i "s|^SECRET_KEY=.*|SECRET_KEY=$SECRET|; s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$DBPW|; s|^SEED_ADMIN_PASSWORD=.*|SEED_ADMIN_PASSWORD=$ADMINPW|" "$ENV_FILE"
  echo "[release] generated $ENV_FILE with random secrets."
  echo "[release] admin username: admin"
  echo "[release] admin password: $ADMINPW   <-- save this"
fi
# 防止直接复制 .env.release.example 后未改占位密码就启动
if grep -q 'change-me-' "$ENV_FILE"; then
  echo "[release] ERROR: $ENV_FILE still contains change-me-* placeholders." >&2
  echo "  Delete it and rerun this script (random secrets are generated), or edit all placeholders." >&2
  echo "  If already started with placeholders: docker compose -f docker-compose.release.yml --env-file $ENV_FILE down -v" >&2
  exit 1
fi
docker compose -f docker-compose.release.yml --env-file "$ENV_FILE" up -d
docker compose -f docker-compose.release.yml --env-file "$ENV_FILE" ps
echo
echo "[release] API:  http://localhost:17800  (docs: http://localhost:17800/docs)"
echo "[release] Web:  http://localhost:17880"
