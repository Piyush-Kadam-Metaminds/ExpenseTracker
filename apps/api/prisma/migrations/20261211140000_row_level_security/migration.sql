-- Row-level security: a second wall behind the API's tenant scoping.
-- The API sets two transaction-local settings before every query:
--   app.tenant_id  the signed-in caller's tenant
--   app.system     'on' only for the few flows that run before a tenant is known
--                  (register, sign-in, invite acceptance, password reset)
-- With neither set, every policy below matches no rows: the database fails closed.
-- Superusers bypass these policies, so the API must connect as a restricted role (infra/db/app-role.sql).

CREATE FUNCTION app_rls_allows(row_tenant uuid) RETURNS boolean
  LANGUAGE sql STABLE
  AS $$
    SELECT coalesce(current_setting('app.system', true), '') = 'on'
        OR row_tenant = nullif(current_setting('app.tenant_id', true), '')::uuid
  $$;

ALTER TABLE "Tenant" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Tenant" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "Tenant" USING (app_rls_allows("id")) WITH CHECK (app_rls_allows("id"));

ALTER TABLE "User" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "User" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "User" USING (app_rls_allows("tenantId")) WITH CHECK (app_rls_allows("tenantId"));

ALTER TABLE "Department" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Department" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "Department" USING (app_rls_allows("tenantId")) WITH CHECK (app_rls_allows("tenantId"));

ALTER TABLE "Project" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Project" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "Project" USING (app_rls_allows("tenantId")) WITH CHECK (app_rls_allows("tenantId"));

ALTER TABLE "ExpenseCategory" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ExpenseCategory" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ExpenseCategory" USING (app_rls_allows("tenantId")) WITH CHECK (app_rls_allows("tenantId"));

ALTER TABLE "Expense" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Expense" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "Expense" USING (app_rls_allows("tenantId")) WITH CHECK (app_rls_allows("tenantId"));

ALTER TABLE "Receipt" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Receipt" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "Receipt" USING (app_rls_allows("tenantId")) WITH CHECK (app_rls_allows("tenantId"));

ALTER TABLE "ExpenseEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ExpenseEvent" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ExpenseEvent" USING (app_rls_allows("tenantId")) WITH CHECK (app_rls_allows("tenantId"));

ALTER TABLE "Notification" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Notification" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "Notification" USING (app_rls_allows("tenantId")) WITH CHECK (app_rls_allows("tenantId"));

-- Lets the restricted role call the function; it is created by the owner.
GRANT EXECUTE ON FUNCTION app_rls_allows(uuid) TO PUBLIC;
