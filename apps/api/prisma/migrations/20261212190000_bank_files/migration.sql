-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'BANK_DETAILS_CHANGED';
ALTER TYPE "NotificationType" ADD VALUE 'BANK_FILE_LAYOUT_CHANGED';

-- CreateTable
CREATE TABLE "BankAccount" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "sealed" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BankAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BankFileSetup" (
    "tenantId" UUID NOT NULL,
    "layout" JSONB NOT NULL,
    "sealedAccount" TEXT,
    "updatedById" UUID,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BankFileSetup_pkey" PRIMARY KEY ("tenantId")
);

-- CreateTable
CREATE TABLE "BankFile" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "people" INTEGER NOT NULL,
    "total" DECIMAL(16,2) NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "layout" JSONB NOT NULL,
    "sealedAccount" TEXT,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BankFile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BankAccount_userId_key" ON "BankAccount"("userId");

-- CreateIndex
CREATE INDEX "BankAccount_tenantId_idx" ON "BankAccount"("tenantId");

-- CreateIndex
CREATE INDEX "BankFile_batchId_createdAt_idx" ON "BankFile"("batchId", "createdAt");

-- CreateIndex
CREATE INDEX "BankFile_tenantId_idx" ON "BankFile"("tenantId");

-- AddForeignKey
ALTER TABLE "BankAccount" ADD CONSTRAINT "BankAccount_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankAccount" ADD CONSTRAINT "BankAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankFileSetup" ADD CONSTRAINT "BankFileSetup_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankFileSetup" ADD CONSTRAINT "BankFileSetup_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankFile" ADD CONSTRAINT "BankFile_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankFile" ADD CONSTRAINT "BankFile_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "PaymentBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankFile" ADD CONSTRAINT "BankFile_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Hand-written from here. Row-level security, the same policy as every other tenant table.
ALTER TABLE "BankAccount" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BankAccount" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "BankAccount" USING (app_rls_allows("tenantId")) WITH CHECK (app_rls_allows("tenantId"));
ALTER TABLE "BankFileSetup" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BankFileSetup" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "BankFileSetup" USING (app_rls_allows("tenantId")) WITH CHECK (app_rls_allows("tenantId"));
ALTER TABLE "BankFile" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BankFile" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "BankFile" USING (app_rls_allows("tenantId")) WITH CHECK (app_rls_allows("tenantId"));
