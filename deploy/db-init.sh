#!/bin/sh
# Runs once, when the database is empty: makes the API's own login, which row-level security applies to.
set -e
psql -v ON_ERROR_STOP=1 -v password="$DB_APP_PASSWORD" -U "$POSTGRES_USER" -d "$POSTGRES_DB" <<'SQL'
CREATE ROLE expense_app LOGIN PASSWORD :'password' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
SQL
psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f /app-role.sql
