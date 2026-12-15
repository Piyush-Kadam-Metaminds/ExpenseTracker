-- Each request to Claude, counted for its company (the BRD names the cost of AI as a risk).

-- CreateEnum
CREATE TYPE "AiFeature" AS ENUM ('RECEIPT_READING');

-- CreateEnum
CREATE TYPE "AiOutcome" AS ENUM ('STARTED', 'READ', 'UNREADABLE', 'FAILED');

-- CreateTable
CREATE TABLE "AiUse" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "userId" UUID,
    "feature" "AiFeature" NOT NULL,
    "outcome" "AiOutcome" NOT NULL DEFAULT 'STARTED',
    "model" VARCHAR(64),
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiUse_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AiUse_tenantId_createdAt_idx" ON "AiUse"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "AiUse_userId_createdAt_idx" ON "AiUse"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "AiUse" ADD CONSTRAINT "AiUse_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiUse" ADD CONSTRAINT "AiUse_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Row-level security. No audit trigger: it records use, not a change anyone made (see test/audit.e2e-spec.ts).
ALTER TABLE "AiUse" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AiUse" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "AiUse" USING (app_rls_allows("tenantId")) WITH CHECK (app_rls_allows("tenantId"));
