#!/usr/bin/env bash
# First installation on a server. Asks a few questions, makes the keys, then builds and starts everything.
set -euo pipefail
cd "$(dirname "$0")"
ENV_FILE="${COMPOSE_ENV_FILES:-.env}"

ask() { # name, question, [secret]
  local value="${!1:-}"
  if [ -z "$value" ]; then
    if [ "${3:-}" = secret ]; then read -rsp "$2: " value; echo; else read -rp "$2: " value; fi
  fi
  # Written between single quotes below, where $ and spaces mean nothing.
  case "$value" in "" | *\'* | *$'\n'*) echo "That is empty or has a quote in it" >&2; exit 1 ;; esac
  printf -v "$1" %s "$value"
}

docker compose version > /dev/null || { echo "Install Docker with the compose plugin first" >&2; exit 1; }

if [ -e "$ENV_FILE" ]; then
  echo "$ENV_FILE is there already, so its settings are used."
else
  ask DOMAIN "Address of the app, such as expenses.example.com"
  case "$DOMAIN" in *[!A-Za-z0-9.-]*) echo "Write only the name, without https:// or a path" >&2; exit 1 ;; esac
  ask MAIL_FROM "Sender of the emails, such as Expenses <no-reply@example.com>"
  ask SMTP_URL "Mail server, such as smtps://user:password@smtp.example.com:465 (not shown while you type)" secret
  case "$SMTP_URL" in smtp://* | smtps://*) ;; *) echo "The mail server must start with smtp:// or smtps://" >&2; exit 1 ;; esac
  umask 077
  cat > "$ENV_FILE.part" <<SETTINGS
# Settings of this installation. Keep a copy of this file somewhere safe, away from this server:
# without BANK_DETAILS_KEY nobody can read the saved bank details, not even from a backup.
DOMAIN='$DOMAIN'
PUBLIC_URL='${PUBLIC_URL:-https://$DOMAIN}'
MAIL_FROM='$MAIL_FROM'
SMTP_URL='$SMTP_URL'

# Daily exchange rates for bills in other currencies. Empty turns it off.
EXCHANGE_RATES_URL='${EXCHANGE_RATES_URL-https://api.frankfurter.dev/v2}'

# Where backups go, how often they are made and how long they stay.
BACKUP_DIR='${BACKUP_DIR:-./backups}'
BACKUP_EVERY_HOURS=6
BACKUP_KEEP_DAYS=35

# Made by setup.sh. Do not change the first three once the app has run; see docs/SERVER.md.
DB_OWNER_PASSWORD='$(openssl rand -hex 24)'
DB_APP_PASSWORD='$(openssl rand -hex 24)'
BANK_DETAILS_KEY='$(openssl rand -base64 32)'
JWT_SECRET='$(openssl rand -hex 48)'
SETTINGS
  mv "$ENV_FILE.part" "$ENV_FILE"
  echo "Settings and keys are in $ENV_FILE. Copy it somewhere safe."
fi

docker compose build
if ! grep -q '^VAPID_PUBLIC_KEY=' "$ENV_FILE"; then
  keys=$(docker compose run --rm --no-deps -T api node -e "const k = require('web-push').generateVAPIDKeys(); console.log('VAPID_PUBLIC_KEY=' + k.publicKey + '\nVAPID_PRIVATE_KEY=' + k.privateKey)")
  printf '\n# For notifications on phones and computers.\n%s\n' "$keys" >> "$ENV_FILE"
fi
docker compose up -d --wait --wait-timeout 300 proxy backup
echo "Ready: $(sed -n "s/^PUBLIC_URL='\(.*\)'$/\1/p" "$ENV_FILE")"
