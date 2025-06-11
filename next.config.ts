import type { NextConfig } from 'next';
// No necesitas next-transpile-modules si serverExternalPackages funciona correctamente.
// Si sigues teniendo problemas con pdf-parse o mammoth después de esta corrección,
// entonces podemos volver a considerar next-transpile-modules.

const nextConfig: NextConfig = {
  // ✅ Para Next.js 15.x, serverExternalPackages va AQUÍ directamente
  serverExternalPackages: [
    'pdf-parse',
    'mammoth',
  ],
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          {
            key: 'X-Frame-Options',
            value: 'ALLOWALL', // 🔓 Permite que Shopify embeba la app
          },
          {
            key: 'Content-Security-Policy',
            value: `
              default-src 'self';
              script-src 'self' 'unsafe-inline' https://cdn.shopify.com https://*.clerk.accounts.dev https://*.clerk.com;
              connect-src 'self' https://*.clerk.accounts.dev https://*.clerk.com;
              frame-src 'self' https://*.clerk.accounts.dev https://*.clerk.com;
              frame-ancestors https://admin.shopify.com https://*.myshopify.com;
              img-src 'self' data: blob: https://cdn.shopify.com https://*.clerk.accounts.dev https://*.clerk.com;
              style-src 'self' 'unsafe-inline';
              font-src 'self';
              object-src 'none';
              base-uri 'self';
              form-action 'self';
              block-all-mixed-content;
              upgrade-insecure-requests;
              worker-src blob:;
            `.replace(/\s+/g, ' ').trim(),
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'X-XSS-Protection',
            value: '1; mode=block',
          },
        ],
      },
    ];
  },
};

// Elimina el "withTM" si ya no lo vas a usar porque serverExternalPackages ya está en la raíz
// Si lo necesitas, re-introduce withTM. Pero primero, prueba esto.
export default nextConfig;