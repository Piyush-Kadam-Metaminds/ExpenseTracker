import { PolicyKind, type Prisma } from '@prisma/client';
import type { CategoryField, FieldType } from './category-fields';

const field = (key: string, label: string, type: FieldType, required = false, options?: string[]): CategoryField => ({ key, label, type, required, ...(options && { options }), active: true });
/** For a limit for each person. */
const PEOPLE = field('people', 'Number of people', 'NUMBER');
const PAID = ['Monthly', 'Quarterly', 'Yearly', 'One-time'];

const ASK_FIRST = 'Ask for approval before you buy.';

interface DefaultCategory {
  code: string;
  name: string;
  gstCredit?: boolean;
  subcategories: string[];
  fields: CategoryField[];
  rules?: DefaultRule[];
}

/** The amounts are the BRD's examples in rupees, so a company with another currency starts without those. */
type DefaultRule = { kind: PolicyKind; limit?: number; percent?: number; fieldKey?: string; advice?: string };

/**
 * The ten IT expense categories every new company starts with (BRD: IT expense categories).
 * GST on meals, cabs and gifts can normally not be claimed back, so those start without credit; admins can change it.
 * The BRD's vendor and provider are the claim's merchant, except for cloud, where spend is compared by provider.
 * The category_fields migration gave companies from before it the same lists, with nothing required and without the number of people. Nor do companies from
 * before them have the class, city and nights of travel, or the time of a cab: their admins can add those.
 * The spending rules only warn, so a new company can work before anyone has looked at them.
 */
export const DEFAULT_CATEGORIES: readonly DefaultCategory[] = [
  {
    code: 'INTERNET_MOBILE',
    name: 'Internet and mobile bills',
    subcategories: ['Home broadband', 'Mobile postpaid', 'Data card'],
    fields: [field('billingMonth', 'Billing month', 'MONTH', true), field('connection', 'Connection or phone number', 'TEXT', true)],
    rules: [{ kind: PolicyKind.MONTH_LIMIT, limit: 1500 }, { kind: PolicyKind.ONCE_A_MONTH, fieldKey: 'connection' }],
  },
  {
    code: 'FOOD_TRANSPORT',
    name: 'Office food and transportation',
    gstCredit: false,
    subcategories: ['Team meals', 'Overtime meals', 'Cab', 'Fuel', 'Parking'],
    fields: [field('attendees', 'Who was there (meals)', 'TEXT'), PEOPLE, field('from', 'From (cab)', 'TEXT'), field('to', 'To (cab)', 'TEXT'), field('time', 'Time (cab)', 'TIME')],
  },
  {
    code: 'HARDWARE',
    name: 'Laptop and hardware purchases',
    subcategories: ['Laptop', 'Monitor', 'Peripherals', 'Mobile device', 'Server hardware'],
    fields: [field('assetTag', 'Asset tag', 'TEXT'), field('serialNumber', 'Serial number', 'TEXT'), field('warrantyEnd', 'Warranty ends', 'DATE'), field('assignedTo', 'Assigned to', 'TEXT')],
    rules: [{ kind: PolicyKind.CLAIM_LIMIT, limit: 25_000, advice: ASK_FIRST }],
  },
  {
    code: 'SOFTWARE',
    name: 'Software subscriptions',
    subcategories: ['SaaS seats', 'Annual licences', 'Plugins'],
    fields: [field('plan', 'Plan', 'TEXT'), field('seats', 'Seats', 'NUMBER'), field('billingCycle', 'Billed', 'CHOICE', false, PAID), field('renewalDate', 'Renewal date', 'DATE'), field('owner', 'Who looks after it', 'TEXT')],
  },
  {
    code: 'CLOUD',
    name: 'Cloud services (AWS, Azure, GCP)',
    subcategories: ['Compute', 'Storage', 'Database', 'Networking', 'Marketplace'],
    fields: [
      field('provider', 'Provider', 'CHOICE', true, ['AWS', 'Azure', 'GCP', 'Other']),
      field('accountId', 'Account or subscription ID', 'TEXT', true),
      field('billingMonth', 'Billing month', 'MONTH', true),
      field('environment', 'Environment', 'CHOICE', false, ['Production', 'Development', 'Shared']),
    ],
    rules: [{ kind: PolicyKind.PROJECT_REQUIRED }, { kind: PolicyKind.MONTH_JUMP, fieldKey: 'accountId', percent: 20 }],
  },
  {
    code: 'DEV_TOOLS',
    name: 'Development tools and licenses',
    subcategories: ['IDEs', 'CI/CD', 'Testing tools', 'API credits', 'Domains', 'SSL'],
    fields: [field('seats', 'Seats', 'NUMBER'), field('billingCycle', 'Billed', 'CHOICE', false, PAID), field('renewalDate', 'Licence ends', 'DATE')],
    rules: [{ kind: PolicyKind.CLAIM_LIMIT, limit: 50_000, advice: ASK_FIRST }],
  },
  {
    code: 'TRAINING',
    name: 'Employee training and certifications',
    subcategories: ['Courses', 'Exam fees', 'Conferences', 'Books'],
    fields: [field('certification', 'Course or certification', 'TEXT'), field('examDate', 'Exam date', 'DATE'), field('result', 'Result', 'CHOICE', false, ['Passed', 'Failed', 'Not known yet'])],
  },
  {
    code: 'CLIENT_MEETING',
    name: 'Client meeting expenses',
    gstCredit: false,
    subcategories: ['Client meals', 'Gifts', 'Venue'],
    fields: [field('clientName', 'Client', 'TEXT', true), field('purpose', 'Purpose', 'TEXT', true), field('attendees', 'Who was there', 'TEXT'), PEOPLE],
  },
  {
    code: 'TRAVEL',
    name: 'Business travel',
    subcategories: ['Flights', 'Trains', 'Hotel', 'Local conveyance', 'Per diem', 'Visa'],
    fields: [
      field('tripId', 'Trip ID', 'TEXT'), field('from', 'From', 'TEXT'), field('to', 'To', 'TEXT'), field('startDate', 'First day', 'DATE'), field('endDate', 'Last day', 'DATE'), field('purpose', 'Purpose', 'TEXT'),
      field('travelClass', 'Class (flights and trains)', 'CHOICE', false, ['Economy', 'Premium economy', 'Business', 'First', 'Sleeper', 'AC 3 tier', 'AC 2 tier', 'AC first class', 'Chair car']),
      field('city', 'City (hotel)', 'TEXT'), field('nights', 'Number of nights (hotel)', 'NUMBER'),
    ],
  },
  {
    // Project, client and billable are on every claim.
    code: 'PROJECT',
    name: 'Project-related expenses',
    subcategories: ['Third-party services', 'Test devices', 'Project events', 'Courier'],
    fields: [],
    rules: [{ kind: PolicyKind.PROJECT_REQUIRED }],
  },
];

export async function createDefaultCategories(tx: Prisma.TransactionClient, { id: tenantId, baseCurrency }: { id: string; baseCurrency: string }): Promise<void> {
  const created = await tx.expenseCategory.createManyAndReturn({
    data: DEFAULT_CATEGORIES.map(({ subcategories: _later, rules: _after, fields, ...c }) => ({ ...c, fields: fields as unknown as Prisma.InputJsonValue, tenantId })),
    select: { id: true, code: true },
  });
  const idOf = new Map(created.map((c) => [c.code, c.id]));
  await tx.expenseSubcategory.createMany({ data: DEFAULT_CATEGORIES.flatMap((c) => c.subcategories.map((name) => ({ tenantId, categoryId: idOf.get(c.code)!, name }))) });
  await tx.policyRule.createMany({
    data: DEFAULT_CATEGORIES.flatMap((c) => (c.rules ?? []).filter((r) => r.limit === undefined || baseCurrency === 'INR').map((r) => ({ ...r, tenantId, categoryId: idOf.get(c.code)! }))),
  });
}
