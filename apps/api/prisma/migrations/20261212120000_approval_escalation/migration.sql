-- AlterEnum
ALTER TYPE "ExpenseAction" ADD VALUE 'ESCALATED';

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'APPROVAL_REMINDER';
ALTER TYPE "NotificationType" ADD VALUE 'APPROVAL_ESCALATED';

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "approvalSlaHours" INTEGER NOT NULL DEFAULT 48;

-- AlterTable
ALTER TABLE "ExpenseEvent" ALTER COLUMN "actorId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "ExpenseApproval" ADD COLUMN     "escalatedFrom" UUID[],
ADD COLUMN     "overdueAt" TIMESTAMP(3),
ADD COLUMN     "pendingSince" TIMESTAMP(3),
ADD COLUMN     "remindedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "ExpenseApproval_tenantId_status_pendingSince_idx" ON "ExpenseApproval"("tenantId", "status", "pendingSince");

-- Hand-written from here.
-- Claims already waiting start their clock now, so deploying this does not escalate them all at once.
-- System mode, because forced row-level security also applies to a non-superuser owner.
SELECT set_config('app.system', 'on', false);
UPDATE "ExpenseApproval" SET "pendingSince" = now() AT TIME ZONE 'UTC' WHERE "status" = 'PENDING';
SELECT set_config('app.system', '', false);
