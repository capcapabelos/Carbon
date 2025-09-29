// next.config.js
import type { NextConfig } from "next";

// Define el dominio de DALL-E/Azure Blob Storage
const DALL_E_IMAGE_HOST = 'oaidalleapiprodscus.blob.core.windows.net';

const nextConfig: NextConfig = {
    // 1. AÑADIR LA CONFIGURACIÓN DE DOMINIOS PARA next/image
    images: {
        domains: [
            DALL_E_IMAGE_HOST,
            // Agrega otros hosts de imágenes externos si los tienes (ej: 'lh3.googleusercontent.com')
            'cdn.shopify.com', // Ya lo usas en el CSP
            '*.clerk.accounts.dev', // Ya lo usas en el CSP
            '*.clerk.com', // Ya lo usas en el CSP
            'clerk.storely.ai', // Ya lo usas en el CSP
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
                            frame-src 'self' https://*.clerk.accounts.dev https://*.clerk.com https://clerk.storely.ai https://docs.google.com https://*.googleusercontent.com;
                            frame-ancestors https://admin.shopify.com https://*.myshopify.com;
                            img-src 'self' data: blob: https://cdn.shopify.com https://*.clerk.accounts.dev https://*.clerk.com https://clerk.storely.ai https://oaidalleapiprodscus.blob.core.windows.net;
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