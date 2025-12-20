import type { NextConfig } from "next";

const DALL_E_IMAGE_HOST = "oaidalleapiprodscus.blob.core.windows.net";
// ✅ NUEVO: Tu dominio de Supabase (extraído de tus logs)
const SUPABASE_IMAGE_HOST = "tubgbhblwmarkyqrbqqx.supabase.co"; 

const nextConfig: NextConfig = {
    images: {
        remotePatterns: [
            { protocol: "https", hostname: DALL_E_IMAGE_HOST },
            // ✅ AGREGADO: Permitir imágenes de Supabase
            { protocol: "https", hostname: SUPABASE_IMAGE_HOST }, 
            { protocol: "https", hostname: "cdn.shopify.com" },
            { protocol: "https", hostname: "*.clerk.accounts.dev" },
            { protocol: "https", hostname: "*.clerk.com" },
            { protocol: "https", hostname: "clerk.storely.ai" },
            { protocol: "https", hostname: "i.ytimg.com" },
            { protocol: "https", hostname: "yt3.ggpht.com" },
            { protocol: "https", hostname: "i.vimeocdn.com" },
        ],
    },

    allowedDevOrigins: [
        "https://plaintive-nonsubliminally-keli.ngrok-free.dev",
    ],

    serverExternalPackages: ["pdf-parse", "mammoth"],

    webpack: (config) => {
        config.module.rules.push({
            test: /test\/.*\.js$/,
            use: "null-loader",
        });
        return config;
    },

    async headers() {
        return [
            {
                source: "/:path*",
                headers: [
                    { key: "X-Frame-Options", value: "ALLOWALL" },
                    {
                        key: "Content-Security-Policy",
                        // ✅ AGREGADO: He añadido https://${SUPABASE_IMAGE_HOST} en 'img-src' abajo
                        value: `
                            default-src 'self';
                            script-src 'self' 'unsafe-inline' https://apis.google.com https://www.googleapis.com https://cdn.shopify.com https://*.clerk.accounts.dev https://*.clerk.com https://clerk.storely.ai ${process.env.NODE_ENV === "development" ? "'unsafe-eval'" : ""};
                            connect-src 'self' https://www.googleapis.com https://*.clerk.accounts.dev https://*.clerk.com https://clerk.storely.ai https://drive.google.com https://accounts.google.com;
                            frame-src 'self' https://*.clerk.accounts.dev https://*.clerk.com https://clerk.storely.ai https://docs.google.com https://*.googleusercontent.com https://www.youtube.com https://youtube.com;
                            frame-ancestors https://admin.shopify.com https://*.myshopify.com;
                            img-src 'self' data: blob: https://cdn.shopify.com https://*.clerk.accounts.dev https://*.clerk.com https://clerk.storely.ai https://${DALL_E_IMAGE_HOST} https://${SUPABASE_IMAGE_HOST} https://i.ytimg.com https://yt3.ggpht.com;
                            style-src 'self' 'unsafe-inline';
                            font-src 'self';
                            object-src 'none';
                            base-uri 'self';
                            form-action 'self';
                            block-all-mixed-content;
                            upgrade-insecure-requests;
                            worker-src blob:;
                        `.replace(/\s+/g, " ").trim(),
                    },
                    { key: "X-Content-Type-Options", value: "nosniff" },
                    { key: "X-XSS-Protection", value: "1; mode=block" },
                ],
            },
        ];
    },
};

export default nextConfig;