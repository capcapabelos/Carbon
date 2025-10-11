// app/api/integrations/shopify/webhooks/subscribe/route.ts

import { NextResponse } from 'next/server';
import { supabase } from '@/lib/token-db'; 
import { getShopifyGqlClient } from '@/utils/shopifyGqlClient'; // Usamos GQL client por consistencia

// Temas de Webhooks de Shopify que cubren sus scopes (órdenes, productos, inventario)
const SHOPIFY_WEBHOOK_TOPICS = [
    'orders/create',
    'orders/updated',
    'products/create',
    'products/update',
    'inventory_levels/update',
];

// Endpoint de la API REST de Shopify para Webhooks (Versión de la API definida en su .env)
// Asume que SHOPIFY_API_VERSION es un env (ej: 2024-04)
const SHOPIFY_WEBHOOKS_ENDPOINT = `/admin/api/${process.env.SHOPIFY_API_VERSION}/webhooks.json`;

/**
 * Endpoint para suscribir una tienda de Shopify a una lista de Webhooks.
 * Requiere el userId para buscar el dominio y el token.
 */
export async function POST(request: Request) {
    const { userId } = await request.json();

    if (!userId) {
        return NextResponse.json({ message: 'User ID is required' }, { status: 400 });
    }

    // 1. Obtener el token y el dominio de la tienda del usuario desde Supabase
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token, shop_domain')
      .eq('user_id', userId)
      .eq('service_type', 'shopify')
      .single();

    if (fetchError || !connectionData || !connectionData.access_token || !connectionData.shop_domain) {
        return NextResponse.json(
            { success: false, message: 'Shopify connection data missing or invalid.' },
            { status: 401 }
        );
    }

    const { access_token, shop_domain } = connectionData;
    
    // 2. Inicializar el cliente GraphQL (lo usamos solo para la URL base y las cabeceras REST)
    const gqlClient = getShopifyGqlClient(shop_domain, access_token);
    const shopifyBaseUrl = `https://${shop_domain}`;

    let successCount = 0;
    let failureMessages = [];

    // 3. Crear suscripciones para cada recurso
    for (const topic of SHOPIFY_WEBHOOK_TOPICS) {
        try {
            const subscriptionPayload = {
                webhook: {
                    topic: topic,
                    // 🔑 NOTA CRÍTICA: La URL del listener debe ser pública (Ngrok, dominio, etc.)
                    address: `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/shopify/webhooks/listener`,
                    format: 'json',
                    // API Version: Usa la misma versión que su aplicación
                    api_version: process.env.SHOPIFY_API_VERSION, 
                }
            };

            const fullUrl = `${shopifyBaseUrl}${SHOPIFY_WEBHOOKS_ENDPOINT}`;

            const restResponse = await fetch(fullUrl, {
                method: 'POST',
                headers: {
                    'X-Shopify-Access-Token': access_token, // Token para autenticar la llamada REST
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify(subscriptionPayload)
            });
            
            const subscriptionData = await restResponse.json();

            if (!restResponse.ok) {
                const errorMessage = subscriptionData.errors ? JSON.stringify(subscriptionData.errors) : subscriptionData.error || 'Unknown error';
                throw new Error(`Shopify API failed for topic ${topic}: ${errorMessage}`);
            }

            // 4. (Opcional) Guardar el ID de la suscripción en una tabla 'shopify_subscriptions'
            // Esto es útil para gestionar renovaciones o desinstalaciones.
            const webhookId = subscriptionData.webhook.id;

            // Por ahora, solo contamos el éxito.

            successCount++;

        } catch (error: any) {
            console.error(`Failed to subscribe to ${topic} for shop ${shop_domain}:`, error.message);
            failureMessages.push(`${topic} error: ${error.message}`);
        }
    }

    // 5. Devolver el resultado
    if (successCount > 0) {
        return NextResponse.json({ 
            success: true, 
            message: `Successfully subscribed to ${successCount} out of ${SHOPIFY_WEBHOOK_TOPICS.length} webhooks.`,
            failures: failureMessages
        });
    } else {
        return NextResponse.json(
            { success: false, message: 'Failed to subscribe to any Shopify webhook.', failures: failureMessages }, 
            { status: 500 }
        );
    }
}

export async function GET() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}