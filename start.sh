#!/usr/bin/env bash
# RGB-T one-click release starter (Windows wrapper: start.cmd).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
exec "$ROOT/scripts/start-release.sh" "$@"
