#!/bin/sh
# 发布镜像入口：等库 -> 迁移 -> 确保初始管理员存在 -> 启动单 worker API。
# 只用于 release stage；开发用的 dev stage 仍直接 uvicorn --reload。
set -eu

if [ -z "${SEED_ADMIN_PASSWORD:-}" ]; then
  echo "[release] SEED_ADMIN_PASSWORD is required (set it in .env.release)" >&2
  exit 1
fi
case "${SEED_ADMIN_PASSWORD}" in
  *change-me*) echo "[release] SEED_ADMIN_PASSWORD is still the example placeholder; edit .env.release (or delete it and rerun start-release)" >&2; exit 1 ;;
esac
case "${SECRET_KEY:-}" in
  *change-me*) echo "[release] SECRET_KEY is still the example placeholder; edit .env.release (or delete it and rerun start-release)" >&2; exit 1 ;;
esac

echo "[release] applying database migrations..."
i=0
until alembic upgrade head; do
  i=$((i + 1))
  if [ "$i" -ge 20 ]; then
    echo "[release] alembic upgrade head failed after $i attempts" >&2
    exit 1
  fi
  echo "[release] database not ready, retry $i/20..."
  sleep 2
done

echo "[release] ensuring initial admin..."
python -m app.scripts.seed_admin

echo "[release] starting API on :8000 (single worker)..."
exec uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers 1
