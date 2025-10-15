// utils/shopifyGqlClient.ts

import { NextApiRequest } from 'next';

/**
 * Retorna un cliente asíncrono que puede ejecutar consultas y mutaciones GraphQL
 * contra la API de Shopify de una tienda específica.
 * * @param shopDomain El dominio de la tienda (ej: 'mitienda.myshopify.com').
 * @param accessToken El Token de Acceso de la API (obtenido durante OAuth).
 * @returns Una función que toma la consulta GraphQL (string) y las variables (objeto).
 */
export function getShopifyGqlClient(shopDomain: string, accessToken: string) {
    
    // Lee la versión de la API directamente de las variables de entorno del servidor.
    const apiVersion = process.env.SHOPIFY_API_VERSION; 
    
    if (!apiVersion) {
        throw new Error("Error de Configuración: SHOPIFY_API_VERSION no está definida en las variables de entorno del servidor.");
    }

    return async (query: string, variables: Record<string, any> = {}) => {
        
        const url = `https://${shopDomain}/admin/api/${apiVersion}/graphql.json`;
        
        try {
            const response = await fetch(url, {
                method: 'POST',
                headers: {
                    'X-Shopify-Access-Token': accessToken,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    query,
                    variables,
                }),
            });

            const data = await response.json();

            if (!response.ok) {
                // Manejo de errores HTTP (ej: 401 Unauthorized, 429 Too Many Requests)
                const httpError = data.errors || data.error_description || 'Unknown error';
                throw new Error(`GraphQL HTTP Error ${response.status}: ${JSON.stringify(httpError)}`);
            }

            // Verifica si GraphQL devolvió errores (ej: errores de sintaxis o validación de campos)
            if (data.errors) {
                throw new Error(`GraphQL API Errors: ${JSON.stringify(data.errors)}`);
            }

            // Verifica si hay errores específicos de la lógica de negocio (userErrors en mutaciones)
            // Se recomienda manejar esto en el route handler, pero lo pasamos limpio.

            return data;
            
        } catch (error) {
            console.error("Error en la solicitud GraphQL:", error);
            // Relanza el error para que pueda ser capturado por el route handler
            throw error; 
        }
    };
}//g