#!/usr/bin/env bash
# First installation on a server. Asks a few questions, makes the keys, then builds and starts everything.
set -euo pipefail
cd "$(dirname "$0")"
ENV_FILE="${COMPOSE_ENV_FILES:-.env}"

ask() { # name, question. Asks only for what the environment does not give.
  [ -n "${!1:-}" ] || read -rp "$2: " "$1"
  # Written between single quotes below, where $ and spaces mean nothing.
  case "${!1}" in "" | *\'* | *$'\n'*) echo "That is empty or has a quote in it" >&2; exit 1 ;; esac
}

# For a user name or password inside an address, where signs such as @ and # mean something else.
encoded() {
  local LC_ALL=C text=$1 i c
  for ((i = 0; i < ${#text}; i++)); do
    c=${text:i:1}
    case "$c" in [a-zA-Z0-9._~-]) printf %s "$c" ;; *) printf '%%%02X' "$(($(printf %d "'$c") & 255))" ;; esac
  done
}

docker compose version > /dev/null || { echo "Install Docker with the compose plugin first" >&2; exit 1; }
command -v openssl > /dev/null || { echo "Install openssl first. It makes the keys" >&2; exit 1; }

if [ -e "$ENV_FILE" ]; then
  echo "$ENV_FILE is there already, so its settings are used."
else
  ask DOMAIN "Address of the app, such as expenses.example.com"
  case "$DOMAIN" in *[!A-Za-z0-9.-]*) echo "Write only the name, without https:// or a path" >&2; exit 1 ;; esac
  ask MAIL_FROM "Sender of the emails, such as Expenses <no-reply@example.com>"
  if [ -z "${SMTP_URL:-}" ]; then
    ask MAIL_SERVER "Mail server, such as smtp.example.com"
    case "$MAIL_SERVER" in *[!A-Za-z0-9.-]*) echo "Write only the name of the mail server" >&2; exit 1 ;; esac
    ask MAIL_PORT "Its port, normally 587 or 465"
    case "$MAIL_PORT" in *[!0-9]*) echo "The port is a number" >&2; exit 1 ;; esac
    ask MAIL_USER "User name for the mail server"
    read -rsp "Password for the mail server (not shown while you type): " MAIL_PASSWORD
    echo
    login="$(encoded "$MAIL_USER"):$(encoded "$MAIL_PASSWORD")"
    # 465 is encrypted from the start; on any other port the app insists on switching to it.
    if [ "$MAIL_PORT" = 465 ]; then SMTP_URL="smtps://$login@$MAIL_SERVER:465"; else SMTP_URL="smtp://$login@$MAIL_SERVER:$MAIL_PORT?requireTLS=true"; fi
  fi
  db_owner=$(openssl rand -hex 24)
  db_app=$(openssl rand -hex 24)
  bank_key=$(openssl rand -base64 32)
  jwt=$(openssl rand -hex 48)
  umask 077
  cat > "$ENV_FILE.part" <<SETTINGS
# Settings of this installation. Keep a copy of this file somewhere safe, away from this server:
# without BANK_DETAILS_KEY nobody can read the saved bank details, not even from a backup.
DOMAIN='$DOMAIN'
PUBLIC_URL='${PUBLIC_URL:-https://$DOMAIN}'
MAIL_FROM='$MAIL_FROM'
# Signs in the user name and password are written as in web addresses, such as %40 for @.
SMTP_URL='$SMTP_URL'

# Daily exchange rates for bills in other currencies. Empty turns it off.
EXCHANGE_RATES_URL='${EXCHANGE_RATES_URL-https://api.frankfurter.dev/v2}'

# Signing in with Google or Microsoft: the pair of an app registered with each. Empty turns it off. See docs/SERVER.md.
GOOGLE_CLIENT_ID='${GOOGLE_CLIENT_ID:-}'
GOOGLE_CLIENT_SECRET='${GOOGLE_CLIENT_SECRET:-}'
MICROSOFT_CLIENT_ID='${MICROSOFT_CLIENT_ID:-}'
MICROSOFT_CLIENT_SECRET='${MICROSOFT_CLIENT_SECRET:-}'

# Reading receipts with Claude: off, or anthropic with a key from the Claude Console.
# With anthropic, receipt files are sent to the Claude API to fill in claims. See docs/SERVER.md.
RECEIPT_READING='${RECEIPT_READING:-off}'
ANTHROPIC_API_KEY='${ANTHROPIC_API_KEY:-}'

# Who can register a company: first (only the first company, then nobody), open (anyone) or closed (nobody).
COMPANY_REGISTRATION='${COMPANY_REGISTRATION:-first}'

# Where backups go, how often they are made and how long they stay.
BACKUP_DIR='${BACKUP_DIR:-./backups}'
BACKUP_EVERY_HOURS=6
BACKUP_KEEP_DAYS=35

# Made by setup.sh. Do not change the first three once the app has run; see docs/SERVER.md.
DB_OWNER_PASSWORD='$db_owner'
DB_APP_PASSWORD='$db_app'
BANK_DETAILS_KEY='$bank_key'
JWT_SECRET='$jwt'
SETTINGS
  mv "$ENV_FILE.part" "$ENV_FILE"
  echo "Settings and keys are in $ENV_FILE. Copy it somewhere safe."
fi

docker compose build
if ! grep -q '^VAPID_PUBLIC_KEY=' "$ENV_FILE"; then
  keys=$(docker compose run --rm --no-deps -T api node -e "const k = require('web-push').generateVAPIDKeys(); console.log('VAPID_PUBLIC_KEY=' + k.publicKey + '\nVAPID_PRIVATE_KEY=' + k.privateKey)")
  printf '\n# For notifications on phones and computers.\n%s\n' "$keys" >> "$ENV_FILE"
fi
docker compose up -d --wait --wait-timeout 300 proxy backup || { echo "The app did not start. See why with: docker compose logs migrate api web proxy" >&2; exit 1; }

url=$(sed -n "s/^PUBLIC_URL='\(.*\)'$/\1/p" "$ENV_FILE")
echo "The app runs. Looking whether $url can be reached"
# The certificate can take a minute.
for _ in $(seq 24); do
  if curl -fsS --max-time 10 "$url/api/health" > /dev/null 2>&1; then
    echo "Ready: $url"
    if grep -q "^COMPANY_REGISTRATION='first'" "$ENV_FILE"; then
      echo "Restore a backup now if you have one. Otherwise register your company right away: the first one is the only one"
    fi
    exit 0
  fi
  sleep 5
done
echo "$url cannot be reached yet. Check that the name points to this server and that ports 80 and 443 are open, then look at: docker compose logs proxy" >&2
exit 1
