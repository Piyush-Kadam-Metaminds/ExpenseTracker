-- More spending rules (ADM-03, EMP-05): a limit a day and a year, only certain answers, rules for certain
-- answers only, such as a hotel limit by city, and rules for several sub-categories together. No company gets any from this: their admins decide.

-- AlterEnum
ALTER TYPE "PolicyKind" ADD VALUE 'DAY_LIMIT' AFTER 'MONTH_LIMIT';
ALTER TYPE "PolicyKind" ADD VALUE 'YEAR_LIMIT' AFTER 'DAY_LIMIT';
ALTER TYPE "PolicyKind" ADD VALUE 'ALLOWED_ANSWERS' AFTER 'ONCE_A_MONTH';

-- AlterTable
ALTER TABLE "PolicyRule" ADD COLUMN     "answers" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "otherSubcategoryIds" UUID[] DEFAULT ARRAY[]::UUID[],
ADD COLUMN     "whenAnswers" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "whenKey" TEXT,
ADD COLUMN     "whenNot" BOOLEAN NOT NULL DEFAULT false;
