-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "emailApprovals" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "ApprovalLink" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "expenseId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApprovalLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ApprovalLink_tokenHash_key" ON "ApprovalLink"("tokenHash");

-- CreateIndex
CREATE INDEX "ApprovalLink_tenantId_userId_expiresAt_idx" ON "ApprovalLink"("tenantId", "userId", "expiresAt");

-- CreateIndex
CREATE INDEX "ApprovalLink_expenseId_idx" ON "ApprovalLink"("expenseId");

-- AddForeignKey
ALTER TABLE "ApprovalLink" ADD CONSTRAINT "ApprovalLink_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalLink" ADD CONSTRAINT "ApprovalLink_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalLink" ADD CONSTRAINT "ApprovalLink_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "Expense"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Hand-written from here. Row-level security, the same policy as every other tenant table.
ALTER TABLE "ApprovalLink" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ApprovalLink" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ApprovalLink" USING (app_rls_allows("tenantId")) WITH CHECK (app_rls_allows("tenantId"));
