-- Spending rules (ADM-03, EXP-13). No company gets any from this: their admins decide.

-- CreateEnum
CREATE TYPE "PolicyKind" AS ENUM ('CLAIM_LIMIT', 'MONTH_LIMIT', 'UNIT_LIMIT', 'ONCE_A_MONTH', 'PROJECT_REQUIRED', 'APPROVED_MERCHANTS', 'WEEKEND', 'TOO_OLD');

-- CreateEnum
CREATE TYPE "PolicyEffect" AS ENUM ('WARN', 'EXTRA_APPROVAL', 'BLOCK');

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "policyFlags" JSONB NOT NULL DEFAULT '[]';

-- CreateTable
CREATE TABLE "PolicyRule" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "kind" "PolicyKind" NOT NULL,
    "effect" "PolicyEffect" NOT NULL DEFAULT 'WARN',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "categoryId" UUID,
    "subcategoryId" UUID,
    "grade" TEXT,
    "limit" DECIMAL(14,2),
    "days" INTEGER,
    "fieldKey" TEXT,
    "merchants" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "advice" VARCHAR(200),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PolicyRule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PolicyRule_tenantId_categoryId_idx" ON "PolicyRule"("tenantId", "categoryId");

-- CreateIndex
CREATE INDEX "Expense_tenantId_categoryId_expenseDate_idx" ON "Expense"("tenantId", "categoryId", "expenseDate");

-- AddForeignKey
ALTER TABLE "PolicyRule" ADD CONSTRAINT "PolicyRule_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PolicyRule" ADD CONSTRAINT "PolicyRule_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "ExpenseCategory"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PolicyRule" ADD CONSTRAINT "PolicyRule_subcategoryId_fkey" FOREIGN KEY ("subcategoryId") REFERENCES "ExpenseSubcategory"("id") ON DELETE CASCADE ON UPDATE CASCADE;


ALTER TABLE "PolicyRule" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PolicyRule" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "PolicyRule" USING (app_rls_allows("tenantId")) WITH CHECK (app_rls_allows("tenantId"));
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON "PolicyRule" FOR EACH ROW EXECUTE FUNCTION audit_row('id', '', '');
