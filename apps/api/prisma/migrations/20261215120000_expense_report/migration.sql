-- Expense reports (EXP-04): one person's claims for a trip or a month, under one title.

-- CreateTable
CREATE TABLE "ExpenseReport" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExpenseReport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ExpenseReport_tenantId_userId_createdAt_idx" ON "ExpenseReport"("tenantId", "userId", "createdAt");

-- AddForeignKey
ALTER TABLE "ExpenseReport" ADD CONSTRAINT "ExpenseReport_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseReport" ADD CONSTRAINT "ExpenseReport_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ExpenseReport" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ExpenseReport" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ExpenseReport" USING (app_rls_allows("tenantId")) WITH CHECK (app_rls_allows("tenantId"));
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON "ExpenseReport" FOR EACH ROW EXECUTE FUNCTION audit_row('id', '', '');
