-- Declaring a missing receipt (RCP-06). Off in every company until an admin sets an amount.

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "receiptDeclarationUpTo" DECIMAL(14,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "missingReceiptReason" VARCHAR(300);
