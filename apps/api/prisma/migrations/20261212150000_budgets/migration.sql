-- CreateEnum
CREATE TYPE "BudgetPeriod" AS ENUM ('MONTH', 'QUARTER', 'YEAR');

-- CreateEnum
CREATE TYPE "BudgetControl" AS ENUM ('WARN', 'EXTRA_APPROVAL', 'BLOCK');

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'BUDGET_ALERT';

-- AlterTable
ALTER TABLE "ExpenseApproval" ADD COLUMN     "overBudget" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "Budget" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "departmentId" UUID,
    "projectId" UUID,
    "categoryId" UUID,
    "period" "BudgetPeriod" NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "allocated" DECIMAL(14,2) NOT NULL,
    "control" "BudgetControl" NOT NULL DEFAULT 'WARN',
    "thresholds" INTEGER[] DEFAULT ARRAY[75, 90, 100]::INTEGER[],
    "alertedLevel" INTEGER NOT NULL DEFAULT 0,
    "ownerId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Budget_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Budget_tenantId_startDate_endDate_idx" ON "Budget"("tenantId", "startDate", "endDate");

-- CreateIndex
CREATE UNIQUE INDEX "Budget_scope_key" ON "Budget"("tenantId", "period", "startDate", "departmentId", "projectId", "categoryId") NULLS NOT DISTINCT;

-- CreateIndex
CREATE INDEX "Expense_tenantId_expenseDate_idx" ON "Expense"("tenantId", "expenseDate");

-- AddForeignKey
ALTER TABLE "Budget" ADD CONSTRAINT "Budget_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Budget" ADD CONSTRAINT "Budget_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Budget" ADD CONSTRAINT "Budget_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Budget" ADD CONSTRAINT "Budget_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "ExpenseCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Budget" ADD CONSTRAINT "Budget_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Hand-written from here.
ALTER TABLE "Budget" ADD CONSTRAINT "Budget_dates_check" CHECK ("endDate" >= "startDate");
ALTER TABLE "Budget" ADD CONSTRAINT "Budget_allocated_check" CHECK ("allocated" > 0);

-- Row-level security, the same policy as every other tenant table.
ALTER TABLE "Budget" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Budget" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "Budget" USING (app_rls_allows("tenantId")) WITH CHECK (app_rls_allows("tenantId"));
