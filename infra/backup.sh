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

backup_once() {
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  mkdir -p /backups/db /backups/receipts/current /backups/receipts/removed
  rm -f /backups/db/*.part
  # On a new server the real backups are put back after the first start. An empty one must not be the newest then.
  if [ "$(psql -v ON_ERROR_STOP=1 -At -c 'SELECT count(*) FROM "Tenant"')" = 0 ]; then
    touch /backups/last-success
    echo "Nothing to back up: there is no company yet"
    return
  fi
  pg_dump --format=custom --file="/backups/db/$stamp.dump.part"
  # Reads the list of contents back, so a cut-off file is never kept as a backup.
  pg_restore --list "/backups/db/$stamp.dump.part" > /dev/null
  mv "/backups/db/$stamp.dump.part" "/backups/db/$stamp.dump"
  # After the database, so every receipt it knows is there. Files are never changed, only added and deleted.
  rsync -a --delete --backup --backup-dir="/backups/receipts/removed/$stamp" /receipts/ /backups/receipts/current/
  [ ! -d "/backups/receipts/removed/$stamp" ] || touch "/backups/receipts/removed/$stamp"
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

# Restores into a database of its own, beside the real one, and looks whether everything is there.
check() {
  chosen "${1:-}"
  trap 'dropdb --if-exists --force restore_check' EXIT
  load_into restore_check
  ask() { PGDATABASE=restore_check psql -v ON_ERROR_STOP=1 -At -c "$1"; }
  echo "Restored $(basename "$file") as a test: $(ask 'SELECT (SELECT count(*) FROM "Tenant") || $$ companies, $$ || (SELECT count(*) FROM "User") || $$ people, $$ || (SELECT count(*) FROM "Expense") || $$ claims, $$ || (SELECT count(*) FROM "Receipt") || $$ receipts$$')"
  ask 'SELECT "storageKey" || $$ $$ || "sizeBytes" FROM "Receipt"' > /tmp/wanted
  missing=0
  while read -r key size; do
    found=$(find /backups/receipts/current/"$key" /backups/receipts/removed/*/"$key" -size "${size}c" 2>/dev/null | head -n 1)
    [ -n "$found" ] || { echo "Missing receipt file: $key" >&2; missing=$((missing + 1)); }
  done < /tmp/wanted
  [ "$missing" -eq 0 ] || { echo "$missing receipt files are missing or damaged" >&2; exit 1; }
  echo "Every receipt has its file. The backup is good."
}

# Puts a backup in place of the real database. The app must be stopped. The old database stays under another name.
restore() {
  chosen "${1:-}"
  echo "Restoring $(basename "$file")"
  load_into restore_new
  export PGDATABASE=postgres
  old="${DB}_before_$(date -u +%Y%m%d%H%M%S)"
  # In one transaction, so there is always a database with the real name.
  psql -v ON_ERROR_STOP=1 -q -c "BEGIN; ALTER DATABASE \"$DB\" RENAME TO \"$old\"; ALTER DATABASE restore_new RENAME TO \"$DB\"; COMMIT"
  # Nothing is deleted: a file that no claim knows is harmless.
  for dir in /backups/receipts/removed/* /backups/receipts/current; do
    [ ! -d "$dir" ] || rsync -a --ignore-existing "$dir/" /receipts/
  done
  echo "Restored. The database from before is kept as $old"
}

case "${1:-}" in
  once) backup_once ;;
  check) check "${2:-}" ;;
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
  *) echo "Usage: backup once | loop | check [file] | restore [file] | healthy" >&2; exit 2 ;;
esac
