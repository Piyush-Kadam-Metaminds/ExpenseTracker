-- Why a claim has no receipt (RCP-06).

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "missingReceiptReason" VARCHAR(300);
