-- Declaring a missing receipt (RCP-06). Off in every company until an admin sets an amount.
-- The column on claims comes in a migration of its own: one that held the lock on companies while it
-- waited for claims would stop the app, and could deadlock with it.

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "receiptDeclarationUpTo" DECIMAL(14,2) NOT NULL DEFAULT 0;
