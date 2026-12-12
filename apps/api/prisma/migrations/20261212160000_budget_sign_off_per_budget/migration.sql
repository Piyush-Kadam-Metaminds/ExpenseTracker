-- Records which budgets finance approved going over, instead of one flag for all of them.
ALTER TABLE "ExpenseApproval" DROP COLUMN "overBudget",
ADD COLUMN     "overBudgetIds" UUID[];
