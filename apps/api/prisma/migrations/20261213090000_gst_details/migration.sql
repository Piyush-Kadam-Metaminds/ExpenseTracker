-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "cgst" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "igst" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "invoiceNumber" VARCHAR(16),
ADD COLUMN     "sgst" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "supplierGstin" VARCHAR(15);

-- AlterTable
ALTER TABLE "ExpenseCategory" ADD COLUMN     "gstCredit" BOOLEAN NOT NULL DEFAULT true;


-- Hand-written from here. Credit on meals, cabs and gifts is normally blocked, so those two categories
-- start without it. Admins change it on the Organization page. The owner is bound by row-level security too.
SELECT set_config('app.system', 'on', false);
UPDATE "ExpenseCategory" SET "gstCredit" = false WHERE "code" IN ('FOOD_TRANSPORT', 'CLIENT_MEETING');
SELECT set_config('app.system', '', false);
