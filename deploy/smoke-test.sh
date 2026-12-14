#!/usr/bin/env bash
# Tries out a whole installation on this computer, beside anything else that runs, and removes it again:
# setup, sign-up, a claim with a receipt, a backup, a restore and an update. CI runs it too.
set -euo pipefail
cd "$(dirname "$0")"

# Beside the scripts, because Docker Desktop shares only some folders with containers.
work=$(mktemp -d "$PWD/.smoke.XXXXXX")
export INSTALLATION=et-smoke HTTP_PORT=8081 HTTPS_PORT=8444 MAILPIT_PORT=8026
export COMPOSE_ENV_FILES="$work/env" COMPOSE_FILE=compose.yml:compose.smoke.yml
export DOMAIN=localhost PUBLIC_URL=https://localhost:8444 MAIL_FROM='Smoke <smoke@example.test>' SMTP_URL=smtp://mail:1025 EXCHANGE_RATES_URL='' BACKUP_DIR="$work/backups"
mkdir "$BACKUP_DIR"
# The certificate for localhost is not one that curl trusts.
export CURL_HOME="$work"
echo insecure > "$work/.curlrc"
# A change to the database that only the update brings.
new_version=../apps/api/prisma/migrations/29991231000000_smoke_test

finish() {
  status=$?
  [ "$status" -eq 0 ] || docker compose logs --tail 40 || true
  # The backups belong to root, so the container removes them.
  docker compose run --rm --no-deps -T backup sh -c "find /backups -mindepth 1 -delete; chown $(id -u):$(id -g) /backups" > /dev/null 2>&1 || true
  docker compose --profile tools down --volumes --remove-orphans > /dev/null 2>&1 || true
  docker image rm et-smoke-web et-smoke-api et-smoke-migrate et-smoke-backup > /dev/null 2>&1 || true
  rm -rf "$work" "$new_version"
  [ "$status" -eq 0 ] && echo "PASSED" || echo "FAILED"
}
trap finish EXIT

web="$PUBLIC_URL"
call() { curl -sS --fail-with-body --retry 3 --retry-connrefused -b "$work/jar" -c "$work/jar" "$@"; }
json() { local path=$1 body=$2; shift 2; call -H 'Content-Type: application/json' --data "$body" "$@" "$web/api$path"; }
field() { grep -oE "\"$1\":\"[^\"]*\"" | head -n 1 | cut -d'"' -f4; }
sql() { docker compose exec -T db psql -v ON_ERROR_STOP=1 -U expense -d expense_tracker -At -c "$1"; }
same() { [ "$2" = "$3" ] || { echo "$1: expected $3, got $2" >&2; exit 1; }; echo "ok: $1"; }

./setup.sh
docker compose up -d mail
same "settings are private" "$(stat -c %a "$work/env")" 600
same "the app answers over https" "$(call -o /dev/null -w '%{http_code}' "$web/login")" 200
same "the API answers" "$(call "$web/api/health")" '{"status":"ok"}'
same "http goes to https" "$(curl -sS -o /dev/null -w '%{http_code}' http://localhost:8081/login)" 308
same "the API's login cannot get around row-level security" "$(sql "SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = 'expense_app'")" f
same "the app is not root" "$(docker compose exec -T api id -u)$(docker compose exec -T web id -u)" 10001000

json /auth/register-company '{"companyName":"Smoke","adminName":"Asha","email":"asha@example.test","password":"correct-horse-battery"}' -H 'X-Forwarded-For: 6.6.6.6' > /dev/null
for _ in $(seq 20); do
  code=$(curl -sS "http://localhost:$MAILPIT_PORT/api/v1/search?query=subject:%22sign-in%20code%22" | grep -oE 'code is [0-9]{6}' | head -n 1 | grep -oE '[0-9]{6}') && break || sleep 1
done
json /auth/step "{\"code\":\"$code\"}" > /dev/null
same "signing in with a code by email works" "$(call "$web/api/auth/me" | field email)" asha@example.test
same "nobody else can register a company" "$(call -H 'Content-Type: application/json' -d '{"companyName":"Second","adminName":"Eve","email":"eve@example.test","password":"correct-horse-battery"}' "$web/api/auth/register-company" | field error)" Forbidden
same "the audit log has addresses" "$(sql "SELECT count(*) > 0 FROM \"AuditLog\" WHERE ip IS NOT NULL AND ip <> 'unknown'")" t
same "a browser cannot make up its address for the audit log" "$(sql "SELECT count(*) FROM \"AuditLog\" WHERE ip = '6.6.6.6'")" 0

category=$(call "$web/api/categories" | field id)
claim=$(json /expenses "{\"expenseDate\":\"$(date -u -d yesterday +%F)\",\"merchant\":\"Cafe\",\"amount\":120,\"paymentMode\":\"CASH\",\"categoryId\":\"$category\"}" | field id)
{ printf '\x89PNG\r\n\x1a\n'; head -c 9000000 /dev/urandom; } > "$work/receipt.png"
call -F "file=@$work/receipt.png;type=image/png" "$web/api/expenses/$claim/receipts" > "$work/receipt.json"
receipt=$(sql 'SELECT id FROM "Receipt"')
receipt_sum() { call "$web/api/receipts/$receipt/file" | sha256sum; }
same "a receipt of 9 MB comes back as it was" "$(receipt_sum)" "$(sha256sum < "$work/receipt.png")"

same "an empty database is not backed up" "$(docker compose exec -T backup sh -c 'ls /backups/db | wc -l')" 0
docker compose exec -T backup backup once
docker compose exec -T backup backup check
docker compose exec -T backup backup healthy
first=$(docker compose exec -T backup ls /backups/db)
call -X DELETE "$web/api/receipts/$receipt" > /dev/null
sql "SET app.system = 'on'; UPDATE \"Expense\" SET merchant = 'Changed later'" > /dev/null
docker compose exec -T backup backup once
docker compose exec -T backup backup check "$first"
if CONFIRM=yes ./restore.sh mistyped.dump; then echo "A backup that is not there was restored" >&2; exit 1; fi
same "a mistyped name stops nothing" "$(call "$web/api/health")" '{"status":"ok"}'
CONFIRM=yes ./restore.sh "$first"
same "the restore brings the claim back" "$(call "$web/api/expenses/$claim" | field merchant)" Cafe
same "and its deleted receipt" "$(receipt_sum)" "$(sha256sum < "$work/receipt.png")"
same "the database from before is kept" "$(sql "SELECT count(*) FROM pg_database WHERE datname LIKE 'expense_tracker_before_%'")" 1
same "row-level security is still on" "$(sql "SELECT count(*) FROM pg_class WHERE relname IN ('Expense', 'User') AND relrowsecurity AND relforcerowsecurity")" 2

docker compose exec -T api sh -c "echo damaged > /data/receipts/$(sql 'SELECT "storageKey" FROM "Receipt"')"
CONFIRM=yes ./restore.sh "$first"
same "a restore repairs a damaged receipt" "$(receipt_sum)" "$(sha256sum < "$work/receipt.png")"

mkdir "$new_version"
echo 'CREATE TABLE "SmokeTest" ("id" integer PRIMARY KEY);' > "$new_version/migration.sql"
backups=$(docker compose exec -T backup sh -c 'ls /backups/db | wc -l')
./update.sh
same "the update changed the database" "$(sql "SELECT count(*) FROM pg_class WHERE relname = 'SmokeTest'")" 1
# The first one since then. The backup container makes another when it starts again.
before=$(docker compose exec -T backup ls /backups/db | sed -n "$((backups + 1))p")
same "and made its backup before that" "$(docker compose exec -T backup pg_restore --list "/backups/db/$before" | grep -c SmokeTest || true)" 0
same "the app runs after an update, still signed in" "$(call "$web/api/auth/me" | field email)" asha@example.test

call -X DELETE "$web/api/receipts/$receipt" > /dev/null
call -F "file=@$work/receipt.png;type=image/png" "$web/api/expenses/$claim/receipts" > /dev/null
docker compose exec -T backup backup once
echo "The server is lost: only the settings and the backups are left, which were on another computer"
docker compose exec -T backup chown -R 501:501 /backups
docker compose --profile tools down --volumes
./setup.sh
docker compose up -d mail
same "the new server is empty" "$(sql 'SELECT count(*) FROM "Tenant"')" 0
CONFIRM=yes ./restore.sh
same "the newest backup brings the claim to the new server" "$(call "$web/api/expenses/$claim" | field merchant)" Cafe
receipt=$(sql 'SELECT id FROM "Receipt"')
same "and the receipt" "$(receipt_sum)" "$(sha256sum < "$work/receipt.png")"
same "but not the one that was deleted" "$(docker compose exec -T api sh -c 'find /data/receipts -type f | wc -l')" 1
call -F "file=@$work/receipt.png;type=image/png" "$web/api/expenses/$claim/receipts" > /dev/null
docker compose exec -T backup backup check
echo "ok: new receipts can be added there"
