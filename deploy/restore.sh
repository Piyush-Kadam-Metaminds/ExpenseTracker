#!/usr/bin/env bash
# Puts a backup in place of what the app has now: ./restore.sh [file], or the newest one.
# Everything entered since that backup is gone from the app, so it asks first.
set -euo pipefail
cd "$(dirname "$0")"
if [ "${CONFIRM:-}" != yes ]; then
  read -rp "This replaces everything in the app with ${1:-the newest backup}. Type yes to go on: " CONFIRM
  [ "$CONFIRM" = yes ] || { echo "Nothing was changed"; exit 1; }
fi
docker compose build restore
docker compose stop proxy api web backup
docker compose run --rm -T restore backup restore "${1:-}"
# Also brings an older backup up to this version.
docker compose up -d --wait --wait-timeout 300 proxy backup
echo "The app runs again"
