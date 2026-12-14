#!/usr/bin/env bash
# Puts a backup in place of what the app has now: ./restore.sh [file], or the newest one.
# Everything entered since that backup is gone from the app, so it asks first.
set -euo pipefail
cd "$(dirname "$0")"
docker compose build --quiet restore
# Looked up before anything stops, so a mistyped name changes nothing.
file=$(docker compose run --rm --no-deps -T restore backup which "${1:-}")
if [ "${CONFIRM:-}" != yes ]; then
  read -rp "This replaces everything in the app with the backup $file. Type yes to go on: " CONFIRM
  [ "$CONFIRM" = yes ] || { echo "Nothing was changed"; exit 1; }
fi
docker compose stop proxy api web backup
restored=yes
docker compose run --rm -T restore backup restore "$file" || restored=no
# Also brings an older backup up to this version.
docker compose up -d --wait --wait-timeout 300 proxy backup || { echo "The app did not start. See why with: docker compose logs migrate api web proxy" >&2; exit 1; }
[ "$restored" = yes ] || { echo "The restore failed. The app runs again with the data it had" >&2; exit 1; }
echo "The app runs again"
