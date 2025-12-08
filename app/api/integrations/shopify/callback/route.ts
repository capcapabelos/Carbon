import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import axios from 'axios';
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que este path es correcto

// --- Configuración Global ---
const TABLE_NAME = 'api_connections';
const SHOPIFY_API_VERSION = '2025-04'; 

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

// Rutas de Redirección (Usadas en caso de éxito o fallo)
const SUCCESS_REDIRECT_PATH = '/dashboard/integraciones?integration_status=shopify_connected';
const ERROR_REDIRECT_PATH = '/dashboard/integraciones?integration_status=shopify_error';
// ----------------------------

/**
 * Función de utilidad CRÍTICA para la seguridad: verifica la firma HMAC de Shopify.
 * @param query Objeto de la cadena de consulta (query string) sin el hmac.
 * @param hmac La firma HMAC proporcionada por Shopify.
 * @param secret La clave secreta de la aplicación.
 * @returns {boolean} True si la firma es válida.
 */
function verifyHmac(query: Record<string, string>, hmac: string, secret: string): boolean {
    const keys = Object.keys(query).sort();
    
    // 1. Construir el mensaje serializado (key=value&...)
    const message = keys
        .filter(key => key !== 'hmac') // Asegurarse de que hmac no se incluya en el mensaje
        .map(key => {
            const value = query[key];
            // Construye el mensaje con los valores sin codificar
            return `${key}=${value}`; 
        })
        .join('&');

    // 2. Calcular el HMAC usando la clave secreta
    const calculatedHmac = crypto
        .createHmac('sha256', secret)
        .update(message)
        .digest('hex');

    // 3. Comparación segura contra ataques de temporización
    return crypto.timingSafeEqual(Buffer.from(calculatedHmac), Buffer.from(hmac));
}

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
            // Usamos una variable de entorno para la URL de entrega
            address: `${process.env.WEBHOOK_BASE_URL}/api/integrations/shopify/webhooks/listener`, 
            format: "json",
        }
    };

    const shopifyWebhookUrl = `https://${shop}/admin/api/${SHOPIFY_API_VERSION}/webhooks.json`;

    const response = await axios.post(shopifyWebhookUrl, webhookSubscription, {
        headers: {
            'X-Shopify-Access-Token': accessToken,
            'Content-Type': 'application/json',
        },
    });

    if (response.status !== 201) {
        throw new Error(`Fallo al suscribir ${topic}: ${JSON.stringify(response.data?.errors || response.data || response)}`);
    }

    return { topic, success: true, id: response.data.webhook.id };
}


export async function GET(req: NextRequest) {
    const searchParams = req.nextUrl.searchParams;
    const params = Object.fromEntries(searchParams.entries());

    const { code, shop, host, state, hmac } = params; // state contiene el userId
    const userId = state;
    const apiSecret = process.env.SHOPIFY_API_SECRET;
    const apiKey = process.env.SHOPIFY_API_KEY; 

    // --- Validación Inicial ---
    if (!shop || !code || !userId || !hmac || !apiKey || !apiSecret) {
        console.error('Faltan parámetros de callback o secretos de API.');
        const errorRedirectUrl = new URL(`${process.env.NEXT_PUBLIC_BASE_URL}${ERROR_REDIRECT_PATH}`);
        errorRedirectUrl.searchParams.set('message', 'Parametros_incompletos_o_no_seguros');
        return NextResponse.redirect(errorRedirectUrl);
    }

    // 1. 🚨 VERIFICACIÓN DE SEGURIDAD (HMAC) 🚨
    if (!verifyHmac(params as Record<string, string>, hmac, apiSecret)) {
        console.error(`❌ Fallo de verificación HMAC para la tienda: ${shop}. Posible manipulación.`);
        const errorRedirectUrl = new URL(`${process.env.NEXT_PUBLIC_BASE_URL}${ERROR_REDIRECT_PATH}`);
        errorRedirectUrl.searchParams.set('message', 'Fallo_de_seguridad_HMAC');
        return NextResponse.redirect(errorRedirectUrl);
    }
    // --- Seguridad pasada ---

    try {
        // 2. Intercambiar el código de autorización por el access token
        const tokenResponse = await axios.post(
            `https://${shop}/admin/oauth/access_token`,
            {
                client_id: apiKey,
                client_secret: apiSecret,
                code,
            },
            {
                headers: { 'Content-Type': 'application/json' },
            }
        );

        const accessToken = tokenResponse.data.access_token;
        const scopes = tokenResponse.data.scope;

        // 3. 💾 Guardar o Actualizar el Access Token en Supabase
        const { error: dbError } = await supabaseAdmin
            .from(TABLE_NAME)
            .upsert(
                {
                    user_id: userId,
                    service_type: 'shopify',
                    shop_domain: shop,
                    access_token: accessToken,
                    refresh_token: tokenResponse.data.refresh_token || null, 
                    connection_status: 'connected',
                    scopes: scopes,
                    updated_at: new Date().toISOString(),
                },
                { onConflict: 'user_id,service_type' }
            );

        if (dbError) {
            console.error('Error al guardar tokens en Supabase:', dbError);
            throw new Error(`DB Error: ${dbError.message}`);
        }
        
        // 4. INSTALACIÓN DE WEBHOOKS usando Promise.all
        console.log(`Iniciando la suscripción a ${WEBHOOK_TOPICS.length} webhooks para ${shop}...`);
        
        const webhookPromises = WEBHOOK_TOPICS.map(topic => 
            subscribeWebhook(shop, accessToken, topic)
                .catch(e => {
                    console.error(`❌ Falló la suscripción para el tópico ${topic}:`, e.message);
                    return { topic, success: false, error: e.message };
                })
        );

        await Promise.all(webhookPromises);
        
        // 5. Redireccionar al usuario a la página de integraciones con éxito
        const redirectUrl = new URL(`${process.env.NEXT_PUBLIC_BASE_URL}${SUCCESS_REDIRECT_PATH}`);
        return NextResponse.redirect(redirectUrl);

    } catch (error) {
        console.error('❌ Error general en callback OAuth de Shopify:', error);
        
        const errorMessage = error instanceof Error ? error.message : 'shopify_connection_failed';

        // Intenta guardar estado de error en la base de datos
        if (userId) {
            try {
                await supabaseAdmin
                    .from(TABLE_NAME)
                    .upsert(
                        {
                            user_id: userId,
                            service_type: 'shopify',
                            shop_domain: shop || 'unknown',
                            connection_status: 'error',
                            error: errorMessage,
                            updated_at: new Date().toISOString(),
                        },
                        { onConflict: 'user_id,service_type' }
                    );
            } catch (dbError) {
                console.error('Failed to save error to Supabase during Shopify callback:', dbError);
            }
        }

        // 6. Redireccionar en caso de error
        const errorRedirectUrl = new URL(`${process.env.NEXT_PUBLIC_BASE_URL}${ERROR_REDIRECT_PATH}`);
        errorRedirectUrl.searchParams.set('message', encodeURIComponent(errorMessage));

        return NextResponse.redirect(errorRedirectUrl);
    }
}

// Métodos HTTP no soportados
export async function POST() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function PUT() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function DELETE() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}