/**
 * The ten IT expense categories every new company starts with (BRD: IT expense categories).
 * GST on meals, cabs and gifts can normally not be claimed back, so those start without credit; admins can change it.
 */
export const DEFAULT_CATEGORIES: ReadonlyArray<{ code: string; name: string; gstCredit?: boolean }> = [
  { code: 'INTERNET_MOBILE', name: 'Internet and mobile bills' },
  { code: 'FOOD_TRANSPORT', name: 'Office food and transportation', gstCredit: false },
  { code: 'HARDWARE', name: 'Laptop and hardware purchases' },
  { code: 'SOFTWARE', name: 'Software subscriptions' },
  { code: 'CLOUD', name: 'Cloud services (AWS, Azure, GCP)' },
  { code: 'DEV_TOOLS', name: 'Development tools and licenses' },
  { code: 'TRAINING', name: 'Employee training and certifications' },
  { code: 'CLIENT_MEETING', name: 'Client meeting expenses', gstCredit: false },
  { code: 'TRAVEL', name: 'Business travel' },
  { code: 'PROJECT', name: 'Project-related expenses' },
];
