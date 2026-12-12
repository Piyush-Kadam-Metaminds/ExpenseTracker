import type { MetadataRoute } from 'next';

/** Lets people add the app to their Home Screen, which iPhones need before they show notifications. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'IT Expense Tracker',
    short_name: 'Expenses',
    start_url: '/expenses',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#0f766e',
    icons: [192, 512].map((size) => ({ src: `/icon-${size}.png`, sizes: `${size}x${size}`, type: 'image/png' })),
  };
}
