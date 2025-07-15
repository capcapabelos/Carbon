// lib/integrations/shopify/config.ts

// Versión de la API de Shopify (de tus variables de entorno)
export const SHOPIFY_API_VERSION: string = process.env.SHOPIFY_API_VERSION || '2024-04';

// Clientes y Secretos (también de tus variables de entorno)
export const SHOPIFY_API_KEY: string = process.env.SHOPIFY_API_KEY || '';
export const SHOPIFY_API_SECRET: string = process.env.SHOPIFY_API_SECRET || '';

// Scopes (podrías tenerlos definidos aquí si son comunes para tu app)
// export const SHOPIFY_SCOPES: string = process.env.SHOPIFY_SCOPES || 'read_products,write_products,read_orders';
// (Aunque los scopes se suelen definir en el proceso de OAuth)

// Si tienes una URL de redirección global para Shopify o algo similar
// export const SHOPIFY_REDIRECT_URI: string = process.env.NEXT_PUBLIC_BASE_URL + '/api/integrations/shopify/callback';

// Podrías incluso tener una función para inicializar el cliente Shopify si no la tienes ya
// import { Shopify } from '@shopify/shopify-api'; // Suponiendo que uses el SDK oficial
// export function getShopifyClient(shopDomain: string, accessToken: string) {
//   // Aquí se inicializaría una instancia del cliente de Shopify API
//   // Esto depende mucho de cómo estés manejando el SDK de Shopify
//   // Si ya lo tienes en shopifyBridge.ts, podríamos usarlo desde ahí
//   return new Shopify.Clients.Rest(shopDomain, accessToken);
// }