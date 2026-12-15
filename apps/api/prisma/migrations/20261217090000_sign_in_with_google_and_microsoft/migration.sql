-- Where a company's people may sign in from with Google or Microsoft (AUTH-02). Empty columns: no rewrite of the table.

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "entraTenantId" UUID,
ADD COLUMN     "googleDomain" VARCHAR(253);
