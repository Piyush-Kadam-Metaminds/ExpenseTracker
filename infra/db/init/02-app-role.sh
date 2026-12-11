#!/bin/sh
# Creates the API's restricted role in the dev and test databases on first start.
set -e
for db in expense_tracker expense_tracker_test; do
  psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$db" -f /app-role.sql
done
