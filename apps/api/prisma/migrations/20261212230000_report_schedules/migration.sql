-- CreateEnum
CREATE TYPE "ReportKind" AS ENUM ('SUMMARY', 'EXPENSES', 'REIMBURSEMENTS');

-- CreateEnum
CREATE TYPE "ReportFormat" AS ENUM ('XLSX', 'PDF');

-- CreateEnum
CREATE TYPE "ReportFrequency" AS ENUM ('WEEKLY', 'MONTHLY');

-- CreateTable
CREATE TABLE "ReportSchedule" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "report" "ReportKind" NOT NULL,
    "format" "ReportFormat" NOT NULL,
    "frequency" "ReportFrequency" NOT NULL,
    "nextOn" DATE NOT NULL,
    "tries" INTEGER NOT NULL DEFAULT 0,
    "tryAfter" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "missedOn" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReportSchedule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ReportSchedule_tenantId_nextOn_idx" ON "ReportSchedule"("tenantId", "nextOn");

-- CreateIndex
CREATE UNIQUE INDEX "ReportSchedule_userId_report_format_frequency_key" ON "ReportSchedule"("userId", "report", "format", "frequency");

-- AddForeignKey
ALTER TABLE "ReportSchedule" ADD CONSTRAINT "ReportSchedule_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportSchedule" ADD CONSTRAINT "ReportSchedule_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Hand-written from here. Row-level security, the same policy as every other tenant table.
ALTER TABLE "ReportSchedule" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ReportSchedule" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ReportSchedule" USING (app_rls_allows("tenantId")) WITH CHECK (app_rls_allows("tenantId"));
