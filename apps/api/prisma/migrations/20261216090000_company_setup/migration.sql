-- The company's PAN and address (ORG-01), and whether its admin went through the setup guide (ORG-02).

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "address" VARCHAR(500),
ADD COLUMN     "pan" VARCHAR(10),
-- The companies that are here already are set up. Filling the column like this writes nothing to the audit log.
ADD COLUMN     "setupDoneAt" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "Tenant" ALTER COLUMN "setupDoneAt" DROP DEFAULT;
