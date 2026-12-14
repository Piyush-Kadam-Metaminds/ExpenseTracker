-- The audit log (ADM-06): every created, changed and deleted record, with person, time and address.
-- Triggers write it, so no code path can forget to, and a change that cannot be logged is not made.

ALTER TABLE "User" ADD COLUMN "lastSignInAt" TIMESTAMP(3);

CREATE TABLE "AuditLog" (
    "id" BIGSERIAL NOT NULL,
    "tenantId" UUID NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "tx" BIGINT NOT NULL,
    "actorId" UUID,
    "ip" TEXT,
    "entity" TEXT NOT NULL,
    "entityId" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "was" JSONB,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AuditLog_tenantId_at_tx_idx" ON "AuditLog"("tenantId", "at", "tx");
CREATE INDEX "AuditLog_tenantId_actorId_at_tx_idx" ON "AuditLog"("tenantId", "actorId", "at", "tx");
CREATE INDEX "AuditLog_tenantId_entity_at_tx_idx" ON "AuditLog"("tenantId", "entity", "at", "tx");

ALTER TABLE "AuditLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AuditLog" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "AuditLog" USING (app_rls_allows("tenantId")) WITH CHECK (app_rls_allows("tenantId"));

-- The API reads the log and nothing else. infra/db/app-role.sql repeats this.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'expense_app') THEN
    REVOKE ALL ON "AuditLog" FROM expense_app;
    REVOKE ALL ON SEQUENCE "AuditLog_id_seq" FROM expense_app;
    GRANT SELECT ON "AuditLog" TO expense_app;
  END IF;
END $$;

-- Nobody edits it by accident either, the owner included.
CREATE FUNCTION audit_is_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'The audit log cannot be changed';
END $$;
CREATE TRIGGER final_rows BEFORE UPDATE OR DELETE ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION audit_is_final();
CREATE TRIGGER final_table BEFORE TRUNCATE ON "AuditLog" FOR EACH STATEMENT EXECUTE FUNCTION audit_is_final();

-- Arguments: the column that names the record, then the columns to leave out, then the secret ones,
-- whose changes are logged without their values. A change to left-out columns alone is not logged.
-- It runs as the owner, because the API's role may not write to the log.
CREATE FUNCTION audit_row() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
  AS $$
DECLARE
  skipped text[] := string_to_array(TG_ARGV[1], ',') || ARRAY['tenantId', 'createdAt', 'updatedAt'];
  raw jsonb := to_jsonb(CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END);
  data jsonb := raw - skipped;
  was jsonb;
  field text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    SELECT jsonb_object_agg(o.key, o.value) INTO was
      FROM jsonb_each(to_jsonb(OLD) - skipped) o WHERE o.value IS DISTINCT FROM data -> o.key;
    IF was IS NULL THEN RETURN NULL; END IF;
  END IF;
  FOREACH field IN ARRAY string_to_array(TG_ARGV[2], ',') LOOP
    -- Whether there is one may be known, and an empty list is none.
    IF data ? field THEN data := jsonb_set(data, ARRAY[field], CASE WHEN data -> field IN ('null', '[]') THEN 'null' ELSE '{"hidden": true}' END::jsonb); END IF;
    IF was ? field THEN was := jsonb_set(was, ARRAY[field], CASE WHEN was -> field IN ('null', '[]') THEN 'null' ELSE '{"hidden": true}' END::jsonb); END IF;
  END LOOP;
  INSERT INTO "AuditLog" ("tenantId", "at", "tx", "actorId", "ip", "entity", "entityId", "action", "data", "was")
  VALUES (
    coalesce(raw ->> 'tenantId', raw ->> 'id')::uuid, -- a company is its own tenant
    timezone('UTC', now()),
    pg_current_xact_id()::text::bigint,
    nullif(current_setting('app.actor_id', true), '')::uuid,
    nullif(current_setting('app.ip', true), ''),
    TG_TABLE_NAME,
    (raw ->> TG_ARGV[0])::uuid,
    coalesce(raw ->> 'action', CASE TG_OP WHEN 'INSERT' THEN 'CREATED' WHEN 'UPDATE' THEN 'CHANGED' ELSE 'DELETED' END),
    data,
    was
  );
  RETURN NULL;
END $$;
-- Or the API's role could hang it on a temporary table of its own and log things that never happened.
REVOKE EXECUTE ON FUNCTION audit_row() FROM PUBLIC;

CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON "Tenant" FOR EACH ROW EXECUTE FUNCTION audit_row('id', 'lastBatchNumber', '');
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON "User" FOR EACH ROW EXECUTE FUNCTION audit_row('id', 'failedLoginCount,passwordChangedAt,inviteExpiresAt,resetExpiresAt,resetRequestedAt', 'passwordHash,inviteTokenHash,resetTokenHash');
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON "Department" FOR EACH ROW EXECUTE FUNCTION audit_row('id', '', '');
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON "Project" FOR EACH ROW EXECUTE FUNCTION audit_row('id', '', '');
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON "ExpenseCategory" FOR EACH ROW EXECUTE FUNCTION audit_row('id', '', '');
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON "Expense" FOR EACH ROW EXECUTE FUNCTION audit_row('id', '', '');
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON "Receipt" FOR EACH ROW EXECUTE FUNCTION audit_row('id', 'storageKey', '');
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON "Budget" FOR EACH ROW EXECUTE FUNCTION audit_row('id', 'alertedLevel', '');
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON "PaymentBatch" FOR EACH ROW EXECUTE FUNCTION audit_row('id', '', '');
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON "Payout" FOR EACH ROW EXECUTE FUNCTION audit_row('id', '', '');
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON "Delegation" FOR EACH ROW EXECUTE FUNCTION audit_row('id', '', '');
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON "ApprovalRule" FOR EACH ROW EXECUTE FUNCTION audit_row('id', '', '');
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON "ApprovalRuleStep" FOR EACH ROW EXECUTE FUNCTION audit_row('ruleId', '', '');
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON "ReportSchedule" FOR EACH ROW EXECUTE FUNCTION audit_row('id', 'nextOn,tries,tryAfter,sentAt,missedOn', '');
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON "BankAccount" FOR EACH ROW EXECUTE FUNCTION audit_row('id', '', 'sealed');
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON "BankFileSetup" FOR EACH ROW EXECUTE FUNCTION audit_row('tenantId', '', 'sealedAccount');
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON "BankFile" FOR EACH ROW EXECUTE FUNCTION audit_row('id', '', 'sealedAccount');
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON "PushDevice" FOR EACH ROW EXECUTE FUNCTION audit_row('id', '', 'endpoint,p256dh,auth');
-- Its row appears with the first emailed code, which says nothing.
CREATE TRIGGER audit AFTER UPDATE OR DELETE ON "TwoStep" FOR EACH ROW EXECUTE FUNCTION audit_row('userId', 'newSecret,newSecretAt,newTries,lastCounter,codeHash,codeExpiresAt,codeSentAt,wrongCodes,changedAt', 'appSecret,recoveryCodes');
-- The steps a claim takes, with the comment. Its creation and edits are logged from "Expense" itself.
CREATE TRIGGER audit AFTER INSERT ON "ExpenseEvent" FOR EACH ROW
  WHEN (NEW."action" NOT IN ('CREATED', 'UPDATED', 'RECEIPT_ADDED', 'RECEIPT_REMOVED'))
  EXECUTE FUNCTION audit_row('expenseId', 'id,actorId,action,expenseId', '');
