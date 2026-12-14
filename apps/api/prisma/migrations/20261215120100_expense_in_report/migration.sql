-- The expense report a claim is in (EXP-04). On its own, so claims are not locked while other tables are waited for.

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "reportId" UUID;

-- CreateIndex
CREATE INDEX "Expense_reportId_idx" ON "Expense"("reportId");

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "ExpenseReport"("id") ON DELETE SET NULL ON UPDATE CASCADE;
