import type { NextConfig } from 'next';
import { join } from 'node:path';

const API_URL = process.env.API_URL ?? 'http://localhost:3001';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // For the server image: only the files that run, with the libraries of the whole repository in reach.
  ...(process.env.NEXT_STANDALONE && { output: 'standalone', outputFileTracingRoot: join(__dirname, '../..') }),
  // The browser talks only to this origin; /api/* is forwarded to the NestJS API, so the
  // session cookie stays first-party and the API needs no CORS.
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${API_URL}/:path*` }];
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'same-origin' },
        ],
      },
    ];
  },
};

export default nextConfig;
