/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  experimental: {
    serverActions: true,
  },
  images: {
    domains: ['clerk.storelyai.com'], // <-- permite cargar recursos de Clerk si los usa internamente
  },
  // ⚠️ Si no usas políticas CSP avanzadas, puedes omitir headers.
  // Si los necesitas, aquí va un ejemplo básico para evitar problemas con Clerk:
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          {
            key: "Access-Control-Allow-Origin",
            value: "*",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
