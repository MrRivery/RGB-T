#!/usr/bin/env bash
# Stop RGB-T release containers; data volumes are kept.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"
if [ ! -f .env.release ]; then
  echo ".env.release not found. Nothing to stop."
  exit 1
fi
docker compose -f docker-compose.release.yml --env-file .env.release down
