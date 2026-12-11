-- CreateEnum
CREATE TYPE "ApprovalStepKind" AS ENUM ('REPORTING_MANAGER', 'PROJECT_MANAGER', 'DEPARTMENT_HEAD', 'FINANCE', 'SPECIFIC_USER');

-- CreateEnum
CREATE TYPE "ApprovalStepStatus" AS ENUM ('WAITING', 'PENDING', 'APPROVED', 'REJECTED', 'SENT_BACK', 'SKIPPED');

-- AlterTable
ALTER TABLE "Department" ADD COLUMN     "headId" UUID;

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "awaitingRole" "Role",
ADD COLUMN     "currentStep" INTEGER;

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "managerId" UUID;

-- CreateTable
CREATE TABLE "ApprovalRule" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "priority" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "minAmount" DECIMAL(14,2),
    "categoryId" UUID,
    "departmentId" UUID,
    "projectId" UUID,
    "grade" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApprovalRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApprovalRuleStep" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "ruleId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "kind" "ApprovalStepKind" NOT NULL,
    "userId" UUID,

    CONSTRAINT "ApprovalRuleStep_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExpenseApproval" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "expenseId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "kind" "ApprovalStepKind" NOT NULL,
    "label" TEXT NOT NULL,
    "approverId" UUID,
    "awaitingRole" "Role",
    "status" "ApprovalStepStatus" NOT NULL,
    "note" TEXT,
    "decidedById" UUID,
    "decidedAt" TIMESTAMP(3),

    CONSTRAINT "ExpenseApproval_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ApprovalRule_tenantId_active_priority_idx" ON "ApprovalRule"("tenantId", "active", "priority");

-- CreateIndex
CREATE UNIQUE INDEX "ApprovalRuleStep_ruleId_position_key" ON "ApprovalRuleStep"("ruleId", "position");

-- CreateIndex
CREATE INDEX "ExpenseApproval_tenantId_approverId_status_idx" ON "ExpenseApproval"("tenantId", "approverId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ExpenseApproval_expenseId_position_key" ON "ExpenseApproval"("expenseId", "position");

-- AddForeignKey
ALTER TABLE "Department" ADD CONSTRAINT "Department_headId_fkey" FOREIGN KEY ("headId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Project" ADD CONSTRAINT "Project_managerId_fkey" FOREIGN KEY ("managerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalRule" ADD CONSTRAINT "ApprovalRule_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalRule" ADD CONSTRAINT "ApprovalRule_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "ExpenseCategory"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalRule" ADD CONSTRAINT "ApprovalRule_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalRule" ADD CONSTRAINT "ApprovalRule_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalRuleStep" ADD CONSTRAINT "ApprovalRuleStep_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalRuleStep" ADD CONSTRAINT "ApprovalRuleStep_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "ApprovalRule"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalRuleStep" ADD CONSTRAINT "ApprovalRuleStep_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseApproval" ADD CONSTRAINT "ExpenseApproval_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseApproval" ADD CONSTRAINT "ExpenseApproval_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "Expense"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseApproval" ADD CONSTRAINT "ExpenseApproval_approverId_fkey" FOREIGN KEY ("approverId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseApproval" ADD CONSTRAINT "ExpenseApproval_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Row-level security for the new tables, the same policy as every other tenant table.
ALTER TABLE "ApprovalRule" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ApprovalRule" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ApprovalRule" USING (app_rls_allows("tenantId")) WITH CHECK (app_rls_allows("tenantId"));
ALTER TABLE "ApprovalRuleStep" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ApprovalRuleStep" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ApprovalRuleStep" USING (app_rls_allows("tenantId")) WITH CHECK (app_rls_allows("tenantId"));
ALTER TABLE "ExpenseApproval" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ExpenseApproval" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ExpenseApproval" USING (app_rls_allows("tenantId")) WITH CHECK (app_rls_allows("tenantId"));

-- Claims already waiting for approval get a one-step chain: their reporting manager.
-- System mode, because forced row-level security also applies to a non-superuser owner.
SELECT set_config('app.system', 'on', false);
INSERT INTO "ExpenseApproval" ("id", "tenantId", "expenseId", "position", "kind", "label", "approverId", "status")
SELECT gen_random_uuid(), e."tenantId", e."id", 0, 'REPORTING_MANAGER', 'Reporting manager', e."approverId", 'PENDING'
FROM "Expense" e
WHERE e."status" = 'SUBMITTED';
UPDATE "Expense" SET "currentStep" = 0 WHERE "status" = 'SUBMITTED';
SELECT set_config('app.system', '', false);
