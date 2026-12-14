-- Category settings (ADM-03) and fields for each category (EXP-05).

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "details" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "subcategoryId" UUID;

-- AlterTable
ALTER TABLE "ExpenseCategory" ADD COLUMN     "billable" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "fields" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "glCode" VARCHAR(30);

-- CreateTable
CREATE TABLE "ExpenseSubcategory" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "categoryId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "glCode" VARCHAR(30),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExpenseSubcategory_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ExpenseSubcategory_tenantId_idx" ON "ExpenseSubcategory"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "ExpenseSubcategory_categoryId_name_key" ON "ExpenseSubcategory"("categoryId", "name");

-- CreateIndex
CREATE INDEX "Expense_subcategoryId_idx" ON "Expense"("subcategoryId");

-- AddForeignKey
ALTER TABLE "ExpenseSubcategory" ADD CONSTRAINT "ExpenseSubcategory_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseSubcategory" ADD CONSTRAINT "ExpenseSubcategory_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "ExpenseCategory"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_subcategoryId_fkey" FOREIGN KEY ("subcategoryId") REFERENCES "ExpenseSubcategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ExpenseSubcategory" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ExpenseSubcategory" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ExpenseSubcategory" USING (app_rls_allows("tenantId")) WITH CHECK (app_rls_allows("tenantId"));
CREATE TRIGGER audit AFTER INSERT OR UPDATE OR DELETE ON "ExpenseSubcategory" FOR EACH ROW EXECUTE FUNCTION audit_row('id', '', '');

-- Every company gets the BRD's fields and sub-categories for the categories it started with. New
-- companies must fill some in; here nothing is required, so no claim in progress is held up.
SELECT set_config('app.system', 'on', false);
UPDATE "ExpenseCategory" c SET "fields" = v."fields"
FROM (VALUES
  ('INTERNET_MOBILE', '[{"key": "billingMonth", "label": "Billing month", "type": "MONTH", "required": false, "active": true}, {"key": "connection", "label": "Connection or phone number", "type": "TEXT", "required": false, "active": true}]'::jsonb),
  ('FOOD_TRANSPORT', '[{"key": "attendees", "label": "Who was there (meals)", "type": "TEXT", "required": false, "active": true}, {"key": "from", "label": "From (cab)", "type": "TEXT", "required": false, "active": true}, {"key": "to", "label": "To (cab)", "type": "TEXT", "required": false, "active": true}]'::jsonb),
  ('HARDWARE', '[{"key": "assetTag", "label": "Asset tag", "type": "TEXT", "required": false, "active": true}, {"key": "serialNumber", "label": "Serial number", "type": "TEXT", "required": false, "active": true}, {"key": "warrantyEnd", "label": "Warranty ends", "type": "DATE", "required": false, "active": true}, {"key": "assignedTo", "label": "Assigned to", "type": "TEXT", "required": false, "active": true}]'::jsonb),
  ('SOFTWARE', '[{"key": "plan", "label": "Plan", "type": "TEXT", "required": false, "active": true}, {"key": "seats", "label": "Seats", "type": "NUMBER", "required": false, "active": true}, {"key": "billingCycle", "label": "Billed", "type": "CHOICE", "required": false, "options": ["Monthly", "Quarterly", "Yearly", "One-time"], "active": true}, {"key": "renewalDate", "label": "Renewal date", "type": "DATE", "required": false, "active": true}, {"key": "owner", "label": "Who looks after it", "type": "TEXT", "required": false, "active": true}]'::jsonb),
  ('CLOUD', '[{"key": "provider", "label": "Provider", "type": "CHOICE", "required": false, "options": ["AWS", "Azure", "GCP", "Other"], "active": true}, {"key": "accountId", "label": "Account or subscription ID", "type": "TEXT", "required": false, "active": true}, {"key": "billingMonth", "label": "Billing month", "type": "MONTH", "required": false, "active": true}, {"key": "environment", "label": "Environment", "type": "CHOICE", "required": false, "options": ["Production", "Development", "Shared"], "active": true}]'::jsonb),
  ('DEV_TOOLS', '[{"key": "seats", "label": "Seats", "type": "NUMBER", "required": false, "active": true}, {"key": "billingCycle", "label": "Billed", "type": "CHOICE", "required": false, "options": ["Monthly", "Quarterly", "Yearly", "One-time"], "active": true}, {"key": "renewalDate", "label": "Licence ends", "type": "DATE", "required": false, "active": true}]'::jsonb),
  ('TRAINING', '[{"key": "certification", "label": "Course or certification", "type": "TEXT", "required": false, "active": true}, {"key": "examDate", "label": "Exam date", "type": "DATE", "required": false, "active": true}, {"key": "result", "label": "Result", "type": "CHOICE", "required": false, "options": ["Passed", "Failed", "Not known yet"], "active": true}]'::jsonb),
  ('CLIENT_MEETING', '[{"key": "clientName", "label": "Client", "type": "TEXT", "required": false, "active": true}, {"key": "purpose", "label": "Purpose", "type": "TEXT", "required": false, "active": true}, {"key": "attendees", "label": "Who was there", "type": "TEXT", "required": false, "active": true}]'::jsonb),
  ('TRAVEL', '[{"key": "tripId", "label": "Trip ID", "type": "TEXT", "required": false, "active": true}, {"key": "from", "label": "From", "type": "TEXT", "required": false, "active": true}, {"key": "to", "label": "To", "type": "TEXT", "required": false, "active": true}, {"key": "startDate", "label": "First day", "type": "DATE", "required": false, "active": true}, {"key": "endDate", "label": "Last day", "type": "DATE", "required": false, "active": true}, {"key": "purpose", "label": "Purpose", "type": "TEXT", "required": false, "active": true}]'::jsonb)
) AS v("code", "fields") WHERE c."code" = v."code";
INSERT INTO "ExpenseSubcategory" ("id", "tenantId", "categoryId", "name", "createdAt", "updatedAt")
SELECT gen_random_uuid(), c."tenantId", c."id", v."name", timezone('UTC', now()), timezone('UTC', now())
FROM "ExpenseCategory" c JOIN (VALUES
  ('INTERNET_MOBILE', 'Home broadband'),
  ('INTERNET_MOBILE', 'Mobile postpaid'),
  ('INTERNET_MOBILE', 'Data card'),
  ('FOOD_TRANSPORT', 'Team meals'),
  ('FOOD_TRANSPORT', 'Overtime meals'),
  ('FOOD_TRANSPORT', 'Cab'),
  ('FOOD_TRANSPORT', 'Fuel'),
  ('FOOD_TRANSPORT', 'Parking'),
  ('HARDWARE', 'Laptop'),
  ('HARDWARE', 'Monitor'),
  ('HARDWARE', 'Peripherals'),
  ('HARDWARE', 'Mobile device'),
  ('HARDWARE', 'Server hardware'),
  ('SOFTWARE', 'SaaS seats'),
  ('SOFTWARE', 'Annual licences'),
  ('SOFTWARE', 'Plugins'),
  ('CLOUD', 'Compute'),
  ('CLOUD', 'Storage'),
  ('CLOUD', 'Database'),
  ('CLOUD', 'Networking'),
  ('CLOUD', 'Marketplace'),
  ('DEV_TOOLS', 'IDEs'),
  ('DEV_TOOLS', 'CI/CD'),
  ('DEV_TOOLS', 'Testing tools'),
  ('DEV_TOOLS', 'API credits'),
  ('DEV_TOOLS', 'Domains'),
  ('DEV_TOOLS', 'SSL'),
  ('TRAINING', 'Courses'),
  ('TRAINING', 'Exam fees'),
  ('TRAINING', 'Conferences'),
  ('TRAINING', 'Books'),
  ('CLIENT_MEETING', 'Client meals'),
  ('CLIENT_MEETING', 'Gifts'),
  ('CLIENT_MEETING', 'Venue'),
  ('TRAVEL', 'Flights'),
  ('TRAVEL', 'Trains'),
  ('TRAVEL', 'Hotel'),
  ('TRAVEL', 'Local conveyance'),
  ('TRAVEL', 'Per diem'),
  ('TRAVEL', 'Visa'),
  ('PROJECT', 'Third-party services'),
  ('PROJECT', 'Test devices'),
  ('PROJECT', 'Project events'),
  ('PROJECT', 'Courier')
) AS v("code", "name") ON c."code" = v."code";
SELECT set_config('app.system', '', false);
