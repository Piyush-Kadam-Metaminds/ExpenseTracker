-- Claims billed in another currency (EXP-01). "amount" stays in the company's own currency.

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "billedAmount" DECIMAL(14,3),
ADD COLUMN     "billedCurrency" CHAR(3),
ADD COLUMN     "dayRate" DECIMAL(24,14);
