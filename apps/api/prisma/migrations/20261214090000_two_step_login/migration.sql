-- CreateTable
CREATE TABLE "TwoStep" (
    "userId" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "appSecret" TEXT,
    "newSecret" TEXT,
    "newSecretAt" TIMESTAMP(3),
    "newTries" INTEGER NOT NULL DEFAULT 0,
    "lastCounter" INTEGER NOT NULL DEFAULT 0,
    "recoveryCodes" TEXT[],
    "codeHash" TEXT,
    "codeExpiresAt" TIMESTAMP(3),
    "codeSentAt" TIMESTAMP(3),
    "wrongCodes" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "changedAt" TIMESTAMP(3),

    CONSTRAINT "TwoStep_pkey" PRIMARY KEY ("userId")
);

-- CreateIndex
CREATE INDEX "TwoStep_tenantId_idx" ON "TwoStep"("tenantId");

-- AddForeignKey
ALTER TABLE "TwoStep" ADD CONSTRAINT "TwoStep_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TwoStep" ADD CONSTRAINT "TwoStep_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Hand-written from here. Row-level security, the same policy as every other tenant table.
ALTER TABLE "TwoStep" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TwoStep" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "TwoStep" USING (app_rls_allows("tenantId")) WITH CHECK (app_rls_allows("tenantId"));
