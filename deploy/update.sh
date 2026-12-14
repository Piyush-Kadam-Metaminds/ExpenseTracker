#!/usr/bin/env bash
# Puts the version in this folder into use. Get it first, with git pull. The app is away for about a minute.
set -euo pipefail
cd "$(dirname "$0")"
# Also the latest security updates of what the app runs on.
docker compose build --pull
docker compose pull --quiet db proxy

docker compose stop proxy api web
# The older API must not run beside the new database, and the backup must be from before the change. So it is made
# now, and without the services it depends on: those would start the change first.
if ! docker compose run --rm --no-deps -T backup backup once; then
  docker compose start web api proxy
  echo "The backup failed, so nothing was changed. The app runs again" >&2
  exit 1
fi
# The newest now. The backup service makes another one when it starts with the new version.
before=$(docker compose run --rm --no-deps -T backup backup which)
if ! docker compose up -d --wait --wait-timeout 300 proxy backup; then
  echo "The new version did not start. See why with: docker compose logs migrate api web proxy" >&2
  echo "The backup from before the update is $before" >&2
  exit 1
fi
# The images of older versions of this installation only.
docker image prune -f --filter "label=com.docker.compose.project=$(docker compose config | sed -n 's/^name: //p')" > /dev/null
echo "Updated"
