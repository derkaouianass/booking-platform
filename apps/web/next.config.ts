import type { NextConfig } from 'next';

const API_URL = process.env.API_URL || 'http://localhost:3000';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // The browser only talks to this app; /api/* is forwarded to the API, so no CORS setup is needed.
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${API_URL}/:path*` }];
  },
};

export default nextConfig;
