-- Two more spending rules (ADM-03): a bill that is much higher than the month before, and only at certain
-- times of the day. No company gets any from this: their admins decide.

-- AlterEnum
ALTER TYPE "PolicyKind" ADD VALUE 'MONTH_JUMP' AFTER 'ONCE_A_MONTH';
ALTER TYPE "PolicyKind" ADD VALUE 'TIME_OF_DAY' AFTER 'WEEKEND';

-- AlterTable
ALTER TABLE "PolicyRule" ADD COLUMN     "fromTime" VARCHAR(5),
ADD COLUMN     "percent" INTEGER,
ADD COLUMN     "toTime" VARCHAR(5);
