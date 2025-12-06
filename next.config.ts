// next.config.js 

import type { NextConfig } from "next";

// Define el dominio de DALL-E/Azure Blob Storage.
const DALL_E_IMAGE_HOST = 'oaidalleapiprodscus.blob.core.windows.net';

// ⭐ NUEVOS DOMINIOS CRÍTICOS PARA YOUTUBE Y GOOGLE
const YOUTUBE_HOSTS = 'https://www.youtube.com https://youtube.com https://youtu.be';
const EMBED_HOSTS = 'https://www.youtube.com https://youtube.com'; // Necesario para iframes
const YOUTUBE_IMAGE_HOSTS = 'https://i.ytimg.com https://yt3.ggpht.com'; // Para miniaturas

const nextConfig: NextConfig = {
    // 1. CORRECCIÓN QUIRÚRGICA: Reemplazar 'domains' por 'remotePatterns'
    images: {
        // La configuración 'domains' es obsoleta y se reemplaza por 'remotePatterns'
        remotePatterns: [
            // Dominio de DALL-E/Azure Blob Storage
            {
                protocol: 'https',
                hostname: DALL_E_IMAGE_HOST,
            },
            // Dominio de Shopify
            {
                protocol: 'https',
                hostname: 'cdn.shopify.com',
            },
            // Dominios de Clerk (usando comodín en el subdominio)
            {
                protocol: 'https',
                hostname: '*.clerk.accounts.dev',
            },
            {
                protocol: 'https',
                hostname: '*.clerk.com',
            },
            {
                protocol: 'https',
                hostname: 'clerk.storely.ai',
            },
            // Dominios de imágenes de YouTube/Google (Miniaturas)
            {
                protocol: 'https',
                hostname: 'i.ytimg.com',
            },
            {
                protocol: 'https',
                hostname: 'yt3.ggpht.com',
            },
            // Dominio de Vimeo (si se usa para videos)
            {
                protocol: 'https',
                hostname: 'i.vimeocdn.com',
            },
        ],
    },
   
    // Configuración de origen de desarrollo permitido para ngrok (si lo vuelves a usar)
    allowedDevOrigins: [
        'https://plaintive-nonsubliminally-keli.ngrok-free.dev', // Dominio de ngrok
        // Agrega otros dominios de desarrollo si es necesario
    ],

    serverExternalPackages: ["pdf-parse", "mammoth"],

    // 🔥 FIX QUIRÚRGICO: ignorar archivos de test dentro de node_modules (pino/thread-stream)
    webpack: (config) => {
        config.module.rules.push({
            test: /test\/.*\.js$/,
            use: 'null-loader',
        });

        return config;
    },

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
                        // El resto de la política CSP se mantuvo intacta ya que solo el 'domains' estaba obsoleto
                        value: `
                            default-src 'self';
                            script-src 'self' 'unsafe-inline' https://apis.google.com https://www.googleapis.com https://cdn.shopify.com https://*.clerk.accounts.dev https://*.clerk.com https://clerk.storely.ai ${process.env.NODE_ENV === "development" ? "'unsafe-eval'" : ""};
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
