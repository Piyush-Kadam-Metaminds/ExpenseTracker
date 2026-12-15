-- Project dates (ORG-04), phone numbers (EMP-02), several projects for one person (EMP-03) and cost centres (ADM-02).

-- In the order in which the registers read them, so that one that is being made cannot end in a deadlock.
LOCK TABLE "Project", "User", "Department" IN ACCESS EXCLUSIVE MODE;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "costCenterId" UUID,
ADD COLUMN     "phone" VARCHAR(20);

-- AlterTable
ALTER TABLE "Department" ADD COLUMN     "costCenterId" UUID;

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "endsOn" DATE,
ADD COLUMN     "startsOn" DATE;

-- CreateTable
CREATE TABLE "CostCenter" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "code" VARCHAR(30) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CostCenter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectMember" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProjectMember_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CostCenter_tenantId_code_key" ON "CostCenter"("tenantId", "code");

-- CreateIndex
CREATE INDEX "ProjectMember_tenantId_userId_idx" ON "ProjectMember"("tenantId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectMember_projectId_userId_key" ON "ProjectMember"("projectId", "userId");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_costCenterId_fkey" FOREIGN KEY ("costCenterId") REFERENCES "CostCenter"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Department" ADD CONSTRAINT "Department_costCenterId_fkey" FOREIGN KEY ("costCenterId") REFERENCES "CostCenter"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CostCenter" ADD CONSTRAINT "CostCenter_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectMember" ADD CONSTRAINT "ProjectMember_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectMember" ADD CONSTRAINT "ProjectMember_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectMember" ADD CONSTRAINT "ProjectMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CostCenter" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CostCenter" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "CostCenter" USING (app_rls_allows("tenantId")) WITH CHECK (app_rls_allows("tenantId"));
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON "CostCenter" FOR EACH ROW EXECUTE FUNCTION audit_row('id', '', '');

ALTER TABLE "ProjectMember" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProjectMember" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ProjectMember" USING (app_rls_allows("tenantId")) WITH CHECK (app_rls_allows("tenantId"));
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON "ProjectMember" FOR EACH ROW EXECUTE FUNCTION audit_row('id', '', '');
