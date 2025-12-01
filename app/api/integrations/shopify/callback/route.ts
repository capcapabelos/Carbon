import { NextRequest, NextResponse } from 'next/server';
import axios from 'axios';
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que este path es correcto

// Definimos el nombre de la tabla y las variables de configuración
const TABLE_NAME = 'api_connections';
const SHOPIFY_API_VERSION = '2025-04'; // Usar la versión de API que uses en la app

// 📦 LISTA CENTRALIZADA DE TODOS LOS TÓPICOS DE WEBHOOKS NECESARIOS
const WEBHOOK_TOPICS = [
    // Productos e Inventario
    "products/create",
    "products/update",
    "products/delete",
    "inventory_levels/update",
    
    // Órdenes y Transacciones
    "orders/create",
    "orders/updated",
    "orders/paid",
    "orders/cancelled",
    "checkouts/create",
    
    // Clientes
    "customers/create",
    "customers/update",
    
    // Desinstalación de la App (CRÍTICO para limpiar datos)
    "app/uninstalled"
];

/**
 * Función auxiliar para suscribir un único webhook.
 * @param shop El dominio de la tienda Shopify.
 * @param accessToken El token de acceso OAuth.
 * @param topic El tópico del webhook (e.g., "products/create").
 * @returns Una promesa que resuelve con el resultado del fetch.
 */
async function subscribeWebhook(shop: string, accessToken: string, topic: string) {
    const webhookSubscription = {
        webhook: {
            topic: topic,
            // ⚠️ La URL de entrega es la misma para todos los tópicos.
            address: `https://plaintive-nonsubliminally-keli.ngrok-free.dev/api/integrations/shopify/webhooks/listener`, 
            format: "json",
            // NO incluimos 'api_version'
        }
    };

    const shopifyWebhookUrl = `https://${shop}/admin/api/${SHOPIFY_API_VERSION}/webhooks.json`;

    const response = await fetch(shopifyWebhookUrl, {
        method: 'POST',
        headers: {
            'X-Shopify-Access-Token': accessToken,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(webhookSubscription),
    });

    const data = await response.json();

    if (!response.ok) {
        // En caso de error, lanzamos para que Promise.all lo capture.
        throw new Error(`Fallo al suscribir ${topic}: ${JSON.stringify(data.errors || data)}`);
    }

    return { topic, success: true, id: data.webhook.id };
}


export async function GET(req: NextRequest) {
    const searchParams = req.nextUrl.searchParams;
    const shop = searchParams.get('shop');
    const code = searchParams.get('code');
    const host = searchParams.get('host');
    const state = searchParams.get('state'); // Contiene el userId

    const userId = state;

    // --- Validación Inicial ---
    if (!shop || !code || !host || !userId) {
        console.error('Faltan parámetros de callback.');
        const errorRedirectUrl = new URL(`${process.env.NEXT_PUBLIC_BASE_URL}/dashboard/integraciones`);
        errorRedirectUrl.searchParams.set('integration_status', 'shopify_error');
        errorRedirectUrl.searchParams.set('message', 'Parametros_incompletos');
        return NextResponse.redirect(errorRedirectUrl);
    }
    // --- Fin Validación Inicial ---

    try {
        // 1. Intercambiar el código de autorización por el access token
        const response = await axios.post(
            `https://${shop}/admin/oauth/access_token`,
            {
                client_id: process.env.SHOPIFY_API_KEY,
                client_secret: process.env.SHOPIFY_API_SECRET,
                code,
            },
            {
                headers: { 'Content-Type': 'application/json' },
            }
        );

        const accessToken = response.data.access_token;
        const scopes = response.data.scope;

        // 2. 💾 Guardar o Actualizar el Access Token en Supabase
        const { error: dbError } = await supabaseAdmin
            .from(TABLE_NAME)
            .upsert(
                {
                    user_id: userId,
                    service_type: 'shopify',
                    shop_domain: shop,
                    access_token: accessToken,
                    refresh_token: null,
                    connection_status: 'connected',
                    scopes: scopes,
                    updated_at: new Date().toISOString(),
                    created_at: new Date().toISOString(),
                },
                { onConflict: 'user_id,service_type' }
            );

        if (dbError) {
            console.error('Error al guardar tokens en Supabase:', dbError);
            throw new Error(`DB Error: ${dbError.message}`);
        }
        
        // ------------------------------------------------------------------------
        // 🌟 3. INTEGRACIÓN: INSTALAR MÚLTIPLES WEBHOOKS USANDO Promise.all 🌟
        // ------------------------------------------------------------------------
        
        console.log(`Iniciando la suscripción a ${WEBHOOK_TOPICS.length} webhooks para ${shop}...`);
        
        const webhookPromises = WEBHOOK_TOPICS.map(topic => 
            subscribeWebhook(shop, accessToken, topic)
                // Capturamos el error de una suscripción individual para que no
                // detenga el Promise.all, pero registramos la falla.
                .catch(e => {
                    console.error(`❌ Falló la suscripción para el tópico ${topic}:`, e.message);
                    return { topic, success: false, error: e.message };
                })
        );

        // Esperamos a que todas las suscripciones finalicen (éxito o fracaso)
        const results = await Promise.all(webhookPromises);
        
        const successfulCount = results.filter(r => r.success).length;
        console.log(`✅ ${successfulCount} de ${WEBHOOK_TOPICS.length} webhooks instalados correctamente.`);

        // ------------------------------------------------------------------------
        
        // 4. Redireccionar al usuario a la página de integraciones con éxito
        const redirectUrl = new URL(`${process.env.NEXT_PUBLIC_BASE_URL}/dashboard/integraciones`);
        redirectUrl.searchParams.set('integration_status', 'shopify_connected');

        return NextResponse.redirect(redirectUrl);

    } catch (error) {
        console.error('❌ Error general en callback OAuth de Shopify:', error);
        
        const errorMessage = error instanceof Error ? error.message : 'shopify_connection_failed';

        // Intentar guardar estado de error en la base de datos (si tenemos userId)
        if (userId) {
            try {
                await supabaseAdmin
                    .from(TABLE_NAME)
                    .upsert(
                        {
                            user_id: userId,
                            service_type: 'shopify',
                            connection_status: 'error',
                            error: errorMessage,
                            updated_at: new Date().toISOString(),
                            created_at: new Date().toISOString(),
                        },
                        { onConflict: 'user_id,service_type' }
                    );
            } catch (dbError) {
                console.error('Failed to save error to Supabase during Shopify callback:', dbError);
            }
        }

        // 5. Redireccionar en caso de error
        const errorRedirectUrl = new URL(`${process.env.NEXT_PUBLIC_BASE_URL}/dashboard/integraciones`);
        errorRedirectUrl.searchParams.set('integration_status', 'shopify_error');
        errorRedirectUrl.searchParams.set('message', encodeURIComponent(errorMessage));

        return NextResponse.redirect(errorRedirectUrl);
    }
}