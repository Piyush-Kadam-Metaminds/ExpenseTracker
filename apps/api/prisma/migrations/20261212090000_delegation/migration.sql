-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'DELEGATION_CHANGED';

-- CreateTable
CREATE TABLE "Delegation" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "delegatorId" UUID NOT NULL,
    "delegateId" UUID NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "createdById" UUID,
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Delegation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Delegation_tenantId_delegateId_endDate_idx" ON "Delegation"("tenantId", "delegateId", "endDate");

-- CreateIndex
CREATE INDEX "Delegation_tenantId_delegatorId_endDate_idx" ON "Delegation"("tenantId", "delegatorId", "endDate");

-- AddForeignKey
ALTER TABLE "Delegation" ADD CONSTRAINT "Delegation_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Delegation" ADD CONSTRAINT "Delegation_delegatorId_fkey" FOREIGN KEY ("delegatorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Delegation" ADD CONSTRAINT "Delegation_delegateId_fkey" FOREIGN KEY ("delegateId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Delegation" ADD CONSTRAINT "Delegation_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Hand-written from here.
ALTER TABLE "Delegation" ADD CONSTRAINT "Delegation_dates_check" CHECK ("endDate" >= "startDate");
ALTER TABLE "Delegation" ADD CONSTRAINT "Delegation_not_self_check" CHECK ("delegatorId" <> "delegateId");

-- Row-level security, the same policy as every other tenant table.
ALTER TABLE "Delegation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Delegation" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "Delegation" USING (app_rls_allows("tenantId")) WITH CHECK (app_rls_allows("tenantId"));
