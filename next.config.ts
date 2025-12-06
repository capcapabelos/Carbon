// next.config.js
import type { NextConfig } from "next";
import { IgnorePlugin } from "webpack"; // Importar IgnorePlugin para la corrección

// Define el dominio de DALL-E/Azure Blob Storage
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

    // ⭐ NUEVA SECCIÓN DE CONFIGURACIÓN DE WEBPACK PARA RESOLVER EL ERROR
    webpack: (config, { isServer }) => {
        // Corrección del error 'Module not found: Can't resolve 'why-is-node-running'' 
        // Agregamos un IgnorePlugin para prevenir que Webpack analice los archivos de prueba 
        // que hacen referencia a este módulo dentro de 'node_modules/thread-stream'.
        config.plugins.push(
            new IgnorePlugin({
                resourceRegExp: /thread-stream\/test\//,
            })
        );
        
        // Esto es una medida de seguridad adicional: asegurar que este paquete no se intente 
        // incluir en el bundle del cliente si es que se cuela por error.
        if (!isServer) {
            config.externals.push('why-is-node-running');
        }

        return config;
    },
    // ⭐ FIN DE LA NUEVA SECCIÓN WEBPACK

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