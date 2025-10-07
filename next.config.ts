// next.config.js
import type { NextConfig } from "next";

// Define el dominio de DALL-E/Azure Blob Storage
const DALL_E_IMAGE_HOST = 'oaidalleapiprodscus.blob.core.windows.net';
// ⭐ NUEVOS DOMINIOS CRÍTICOS PARA YOUTUBE Y GOOGLE
const YOUTUBE_HOSTS = 'https://www.youtube.com https://youtube.com https://youtu.be';
const EMBED_HOSTS = 'https://www.youtube.com https://youtube.com'; // Necesario para iframes
const YOUTUBE_IMAGE_HOSTS = 'https://i.ytimg.com https://yt3.ggpht.com'; // Para miniaturas

const nextConfig: NextConfig = {
    // 1. AÑADIR LA CONFIGURACIÓN DE DOMINIOS PARA next/image (si usas ImageNext para miniaturas)
    images: {
        domains: [
            DALL_E_IMAGE_HOST,
            'cdn.shopify.com',
            '*.clerk.accounts.dev',
            '*.clerk.com',
            'clerk.storely.ai',
            // ⭐ AÑADIR HOSTS DE IMÁGENES DE YOUTUBE/GOOGLE
            'i.ytimg.com', 
            'yt3.ggpht.com',
            'i.vimeocdn.com' // Un dominio común si se consideran otros videos
        ],
    },
    
    serverExternalPackages: ["pdf-parse", "mammoth"],
    async headers() {
        return [
            {
                source: "/:path*",
                headers: [
                    {
                        key: "X-Frame-Options",
                        value: "ALLOWALL",
                    },
                    {
                        key: "Content-Security-Policy",
                        // 2. AÑADIR EL HOST DE DALL-E AL CSP img-src
                        value: `
                            default-src 'self';
                            script-src 'self' 'unsafe-inline' https://apis.google.com https://www.googleapis.com https://cdn.shopify.com https://*.clerk.accounts.dev https://*.clerk.com https://clerk.storely.ai ${
                                process.env.NODE_ENV === "development" ? "'unsafe-eval'" : ""
                            };
                            connect-src 'self' https://www.googleapis.com https://*.clerk.accounts.dev https://*.clerk.com https://clerk.storely.ai https://drive.google.com https://accounts.google.com;
                            frame-src 'self' https://*.clerk.accounts.dev https://*.clerk.com https://clerk.storely.ai https://docs.google.com https://*.googleusercontent.com ${EMBED_HOSTS};
                            frame-ancestors https://admin.shopify.com https://*.myshopify.com;
                            img-src 'self' data: blob: https://cdn.shopify.com https://*.clerk.accounts.dev https://*.clerk.com https://clerk.storely.ai https://oaidalleapiprodscus.blob.core.windows.net ${YOUTUBE_IMAGE_HOSTS};
                            style-src 'self' 'unsafe-inline';
                            font-src 'self';
                            object-src 'none';
                            base-uri 'self';
                            form-action 'self';
                            block-all-mixed-content;
                            upgrade-insecure-requests;
                            worker-src blob:;
                        `
                            .replace(/\s+/g, " ")
                            .trim(),
                    },
                    {
                        key: "X-Content-Type-Options",
                        value: "nosniff",
                    },
                    {
                        key: "X-XSS-Protection",
                        value: "1; mode=block",
                    },
                ],
            },
        ];
    },
};

export default nextConfig;