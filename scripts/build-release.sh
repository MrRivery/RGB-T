#!/usr/bin/env bash
# 构建 release 镜像并打 GHCR 标签。
# 用法：
#   ./scripts/build-release.sh                # GPU 版，本地构建
#   ./scripts/build-release.sh --push         # 构建并推送
#   ./scripts/build-release.sh --cpu          # CPU 版
set -euo pipefail
VERSION="v1.0.0"
REGISTRY="ghcr.io/susansoucia"
PUSH=0
TORCH_INDEX="cu126"
for arg in "$@"; do
  case "$arg" in
    --push) PUSH=1 ;;
    --cpu) TORCH_INDEX="cpu" ;;
    --version=*) VERSION="${arg#*=}" ;;
    --registry=*) REGISTRY="${arg#*=}" ;;
    *) echo "unknown arg: $arg" >&2; exit 2 ;;
  esac
done
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
API_TAG="$REGISTRY/rgb-t-api:$VERSION"
WEB_TAG="$REGISTRY/rgb-t-web:$VERSION"
echo "[release] build API ($TORCH_INDEX) -> $API_TAG"
docker build -f docker/backend.Dockerfile --target release --build-arg "TORCH_INDEX=$TORCH_INDEX" -t "$API_TAG" .
echo "[release] build web -> $WEB_TAG"
docker build -f docker/web.release.Dockerfile -t "$WEB_TAG" .
if [ "$PUSH" = "1" ]; then
  echo "[release] pushing..."
  docker push "$API_TAG"
  docker push "$WEB_TAG"
  echo "[release] pushed. Create GitHub Release $VERSION with docker-compose.release.yml and .env.release.example."
else
  echo "[release] local only: use scripts/start-release.sh with API_IMAGE=$API_TAG WEB_IMAGE=$WEB_TAG"
fi
