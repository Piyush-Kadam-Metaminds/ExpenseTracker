/** The ten IT expense categories every new company starts with (BRD: IT expense categories). */
export const DEFAULT_CATEGORIES: ReadonlyArray<{ code: string; name: string }> = [
  { code: 'INTERNET_MOBILE', name: 'Internet and mobile bills' },
  { code: 'FOOD_TRANSPORT', name: 'Office food and transportation' },
  { code: 'HARDWARE', name: 'Laptop and hardware purchases' },
  { code: 'SOFTWARE', name: 'Software subscriptions' },
  { code: 'CLOUD', name: 'Cloud services (AWS, Azure, GCP)' },
  { code: 'DEV_TOOLS', name: 'Development tools and licenses' },
  { code: 'TRAINING', name: 'Employee training and certifications' },
  { code: 'CLIENT_MEETING', name: 'Client meeting expenses' },
  { code: 'TRAVEL', name: 'Business travel' },
  { code: 'PROJECT', name: 'Project-related expenses' },
];
