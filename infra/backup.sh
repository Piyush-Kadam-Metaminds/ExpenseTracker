#!/bin/sh
# Runs in the backup container. Keeps copies of the database and the receipts in /backups:
#   db/<time>.dump              the whole database, one file for each backup
#   receipts/current/           the receipts as they are now
#   receipts/removed/<time>/    receipts that were deleted since the backup before
set -eu
umask 077

DB="$PGDATABASE"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-35}"
EVERY_HOURS="${BACKUP_EVERY_HOURS:-6}"
# The user of the API's container, who must be able to read and add receipts.
APP_USER=1000:1000

backup_once() {
  mkdir -p /backups/db /backups/receipts/current /backups/receipts/removed
  # One at a time: the next one waits here.
  exec 9> /backups/.lock
  flock 9
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  dump="/backups/db/$stamp.dump"
  rm -f /backups/db/*.part
  # On a new server the real backups are put back after the first start. An empty one must not be the newest then.
  if [ "$(psql -v ON_ERROR_STOP=1 -At -c 'SELECT count(*) FROM "Tenant"')" = 0 ]; then
    touch /backups/last-success
    echo "Nothing to back up: there is no company yet"
    return
  fi
  # The database may be on the same disk, and stops when that is full.
  if [ "$(df -Pk /backups | awk 'NR == 2 { print $4 }')" -lt 1048576 ]; then
    echo "Less than 1 GB is free for backups" >&2
    return 1
  fi
  pg_dump --format=custom --file="$dump.part"
  # Reads all of it back.
  pg_restore --file=/dev/null "$dump.part"
  # After the database, so every receipt it knows is there. Files are never changed, only added and deleted.
  # 24 means that someone deleted a receipt in the meantime, which is fine.
  code=0
  rsync -a --delete --backup --backup-dir="/backups/receipts/removed/$stamp" /receipts/ /backups/receipts/current/ || code=$?
  if [ "$code" -ne 0 ] && [ "$code" -ne 24 ]; then
    rm -f "$dump.part"
    return 1
  fi
  [ ! -d "/backups/receipts/removed/$stamp" ] || touch "/backups/receipts/removed/$stamp"
  mv "$dump.part" "$dump"
  # Only after a good backup, so old ones stay when new ones fail.
  find /backups/db -name '*.dump' -mtime "+$KEEP_DAYS" -delete
  find /backups/receipts/removed -mindepth 1 -maxdepth 1 -type d -mtime "+$KEEP_DAYS" -exec rm -rf {} +
  touch /backups/last-success
  echo "Backup $stamp.dump is ready"
}

newest() { ls /backups/db/*.dump 2>/dev/null | sort | tail -n 1; }

# The file to use: the one named, or the newest.
chosen() {
  if [ -n "${1:-}" ]; then file="/backups/db/$(basename "$1")"; else file=$(newest); fi
  [ -n "$file" ] && [ -f "$file" ] || { echo "There is no such backup${1:+: $1}" >&2; exit 1; }
}

load_into() {
  dropdb --if-exists --force "$1"
  createdb "$1"
  pg_restore --exit-on-error --dbname="$1" "$file"
}

ask() { PGDATABASE="$1" psql -v ON_ERROR_STOP=1 -At -c "$2"; }

intact() { [ -f "$1" ] && [ "$(sha256sum "$1" | cut -d' ' -f1)" = "$2" ]; }

# The backup's copy of a receipt, also when it was deleted later, if it is as it was when it was uploaded.
kept() {
  for copy in /backups/receipts/current/"$1" /backups/receipts/removed/*/"$1"; do
    if intact "$copy" "$2"; then echo "$copy"; return; fi
  done
}

# Restores into a database of its own, beside the real one, and looks whether everything is there.
check() {
  chosen "${1:-}"
  trap 'dropdb --if-exists --force restore_check' EXIT
  load_into restore_check
  echo "Restored $(basename "$file") as a test: $(ask restore_check 'SELECT (SELECT count(*) FROM "Tenant") || $$ companies, $$ || (SELECT count(*) FROM "User") || $$ people, $$ || (SELECT count(*) FROM "Expense") || $$ claims, $$ || (SELECT count(*) FROM "Receipt") || $$ receipts$$')"
  ask restore_check 'SELECT "storageKey" || $$ $$ || "sha256" FROM "Receipt"' > /tmp/wanted
  missing=0
  while read -r key sum; do
    [ -n "$(kept "$key" "$sum")" ] || { echo "Missing or damaged receipt file: $key" >&2; missing=$((missing + 1)); }
  done < /tmp/wanted
  [ "$missing" -eq 0 ] || { echo "$missing receipt files are missing or damaged" >&2; exit 1; }
  echo "Every receipt has its file. The backup is good."
}

# Puts a backup in place of the real database. The app must be stopped. The old database stays under another name.
# Until the names change nothing is lost, so after a failure the app can simply start again.
restore() {
  chosen "${1:-}"
  echo "Restoring $(basename "$file")"
  load_into restore_new
  ask restore_new 'SELECT "storageKey" || $$ $$ || "sha256" FROM "Receipt"' > /tmp/wanted
  missing=0
  while read -r key sum; do
    intact "/receipts/$key" "$sum" && continue
    copy=$(kept "$key" "$sum")
    if [ -z "$copy" ]; then echo "Missing or damaged receipt file: $key" >&2; missing=$((missing + 1)); continue; fi
    mkdir -p "/receipts/$(dirname "$key")"
    cp "$copy" "/receipts/$key.part"
    mv "/receipts/$key.part" "/receipts/$key"
  done < /tmp/wanted
  # Copies that were on another computer may have another owner.
  chown -R "$APP_USER" /receipts

  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  old="${DB}_before_$(date -u +%Y%m%d%H%M%S)"
  # In one transaction, so there is always a database with the real name.
  PGDATABASE=postgres psql -v ON_ERROR_STOP=1 -q -c "BEGIN; ALTER DATABASE \"$DB\" RENAME TO \"$old\"; ALTER DATABASE restore_new RENAME TO \"$DB\"; COMMIT"

  # Files that the restored database does not know go where deleted receipts go, and stay as long.
  cut -d' ' -f1 /tmp/wanted > /tmp/known
  (cd /receipts && find . -type f | sed 's|^\./||') | { grep -vxF -f /tmp/known || true; } | while read -r key; do
    mkdir -p "/backups/receipts/removed/$stamp/$(dirname "$key")"
    mv "/receipts/$key" "/backups/receipts/removed/$stamp/$key"
  done
  echo "Restored. The database from before is kept as $old"
  [ "$missing" -eq 0 ] || echo "$missing receipts could not be restored, because the backup has no good copy of them" >&2
}

case "${1:-}" in
  once) backup_once ;;
  check) check "${2:-}" ;;
  # Names the backup that restore would use.
  which) chosen "${2:-}"; basename "$file" ;;
  restore) restore "${2:-}" ;;
  # Fails when the last good backup is older than one that was skipped, and a bit.
  healthy) [ -n "$(find /backups/last-success -mmin "-$((EVERY_HOURS * 120 + 30))" 2>/dev/null)" ] ;;
  loop)
    trap 'exit 0' TERM INT
    while true; do
      if sh "$0" once; then pause=$((EVERY_HOURS * 3600)); else echo "The backup failed. Next try in 10 minutes" >&2; pause=600; fi
      # A new installation gets its first backup soon after the first company signs up.
      [ -n "$(newest)" ] || pause=600
      sleep "$pause" & wait $!
    done ;;
  *) echo "Usage: backup once | loop | check [file] | which [file] | restore [file] | healthy" >&2; exit 2 ;;
esac
