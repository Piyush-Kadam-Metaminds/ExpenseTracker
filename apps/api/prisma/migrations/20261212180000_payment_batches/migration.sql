-- CreateEnum
CREATE TYPE "PayoutMode" AS ENUM ('NEFT', 'IMPS', 'UPI', 'CHEQUE', 'PAYROLL');

-- CreateEnum
CREATE TYPE "PaymentBatchStatus" AS ENUM ('OPEN', 'PAID', 'CANCELLED');

-- AlterEnum
ALTER TYPE "ExpenseAction" ADD VALUE 'UNSCHEDULED';

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "payoutId" UUID;

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "lastBatchNumber" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "PaymentBatch" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "mode" "PayoutMode" NOT NULL,
    "status" "PaymentBatchStatus" NOT NULL DEFAULT 'OPEN',
    "payDate" DATE NOT NULL,
    "total" DECIMAL(16,2) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "reference" TEXT,
    "createdById" UUID,
    "paidById" UUID,
    "paidAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Payout" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "reference" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Payout_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PaymentBatch_tenantId_status_idx" ON "PaymentBatch"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentBatch_tenantId_number_key" ON "PaymentBatch"("tenantId", "number");

-- CreateIndex
CREATE INDEX "Payout_tenantId_userId_idx" ON "Payout"("tenantId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "Payout_batchId_userId_key" ON "Payout"("batchId", "userId");

-- CreateIndex
CREATE INDEX "Expense_payoutId_idx" ON "Expense"("payoutId");

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_payoutId_fkey" FOREIGN KEY ("payoutId") REFERENCES "Payout"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentBatch" ADD CONSTRAINT "PaymentBatch_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentBatch" ADD CONSTRAINT "PaymentBatch_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentBatch" ADD CONSTRAINT "PaymentBatch_paidById_fkey" FOREIGN KEY ("paidById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payout" ADD CONSTRAINT "Payout_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payout" ADD CONSTRAINT "Payout_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "PaymentBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payout" ADD CONSTRAINT "Payout_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Hand-written from here. Row-level security, the same policy as every other tenant table.
ALTER TABLE "PaymentBatch" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PaymentBatch" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "PaymentBatch" USING (app_rls_allows("tenantId")) WITH CHECK (app_rls_allows("tenantId"));
ALTER TABLE "Payout" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Payout" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "Payout" USING (app_rls_allows("tenantId")) WITH CHECK (app_rls_allows("tenantId"));
