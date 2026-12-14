#!/usr/bin/env bash
# Puts the version in this folder into use. Get it first, with git pull. The app is away for about a minute.
set -euo pipefail
cd "$(dirname "$0")"
docker compose build
docker compose run --rm -T backup backup once
# The older API must not run beside the new database.
docker compose stop proxy api web
docker compose up -d --wait --wait-timeout 300 proxy backup
docker image prune -f > /dev/null
echo "Updated"
