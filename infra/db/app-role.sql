-- The API connects as expense_app: not a superuser, not the table owner, cannot bypass
-- row-level security. Migrations and the seed connect as the owner (DIRECT_URL).
-- Idempotent: run it against every database the API uses (dev and _test). The row_level_security
-- migration repeats the grants, so a database reset does not lose them.
-- The password here is for local development only; production sets its own.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'expense_app') THEN
    CREATE ROLE expense_app LOGIN PASSWORD 'expense_app' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
END $$;

DO $$ BEGIN EXECUTE format('GRANT CONNECT ON DATABASE %I TO expense_app', current_database()); END $$;
GRANT USAGE ON SCHEMA public TO expense_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO expense_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO expense_app;
-- Tables created by later migrations (run as the owner) are granted automatically.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO expense_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO expense_app;
-- The audit log is written by triggers only (also revoked by its migration).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'AuditLog') THEN
    REVOKE ALL ON "AuditLog" FROM expense_app;
    REVOKE ALL ON SEQUENCE "AuditLog_id_seq" FROM expense_app;
    GRANT SELECT ON "AuditLog" TO expense_app;
  END IF;
END $$;
-- Prisma's bookkeeping table is for migrations only (also revoked by the migration, for fresh databases).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = '_prisma_migrations') THEN
    REVOKE ALL ON "_prisma_migrations" FROM expense_app;
  END IF;
END $$;
