// app/api/integrations/shopify/webhooks/listener/route.ts

import { NextResponse, type NextRequest } from 'next/server';
// 🔑 IMPORTACIÓN CORREGIDA: Apunta a nuestro archivo de seguridad en lib/shopify
import { verifyShopifyWebhook } from '@/lib/webhooks/security/shopify/security'; 

/**
 * Función auxiliar para manejar el evento de Shopify de forma ASÍNCRONA.
 * Esto asegura que la respuesta HTTP 200 OK a Shopify sea rápida.
 * * @param topic El tipo de evento (ej: 'orders/create').
 * @param shopDomain El dominio de la tienda que envía el evento.
 * @param payload Los datos del evento (ej: detalles del pedido).
 */
function processShopifyWebhookAsync(topic: string, shopDomain: string, payload: any) {
    
    // ⚠️ CLAVE: Toda la lógica de negocio que lleve tiempo (DB, AI, llamadas a Slack)
    // debe ejecutarse aquí, sin usar 'await' en la función POST principal.

    console.log(`🛒 Webhook Shopify recibido: TOPIC: ${topic}, Tienda: ${shopDomain}`);
    
    // Aquí implementaría su lógica de negocio y enrutamiento de workflows:
    // 1. Obtener el UserId asociado al shopDomain para saber de qué usuario es.
    // 2. Ejecutar las acciones necesarias basadas en el 'topic'.

    switch (topic) {
        case 'orders/create':
            console.log(`⭐ Nuevo Pedido Creado: #${payload.order_number}. Iniciando workflow de bienvenida/procesamiento.`);
            // Ejemplo: llamar a un servicio que notifica a Slack y crea la orden en un CRM.
            break;
            
        case 'products/update':
            console.log(`📦 Producto Actualizado: ${payload.title}. Verificando cambios de precio/descripción.`);
            // Ejemplo: reindexar el producto en un motor de búsqueda o clasificar el nuevo título con IA.
            break;

        case 'inventory_levels/update':
            console.log(`📉 Nivel de Inventario Actualizado para location ${payload.location_id}. Chequeando alertas de bajo stock.`);
            // Ejemplo: disparar alertas si el inventario < 5.
            break;
            
        default:
            console.log(`ℹ️ Webhook Topic no manejado: ${topic}`);
    }
}


/**
 * CRITICAL: Disable Next.js body parsing for this route to get raw body
 * This is necessary for HMAC signature verification
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Endpoint del Webhook Listener de Shopify.
 * Maneja la validación de seguridad y responde rápidamente.
 */
export async function POST(request: NextRequest) {
    // 1. Obtener datos cruciales de las cabeceras de Shopify
    const shopDomain = request.headers.get('x-shopify-shop-domain') || 'unknown-shop';
    const topic = request.headers.get('x-shopify-topic') || 'unknown-topic';
    
    console.log(`🛒 [WEBHOOK_LISTENER] Incoming webhook from ${shopDomain}, topic: ${topic}`);
    
    // 2. Leer el cuerpo como texto plano (NECESARIO para la verificación del hash)
    // CRITICAL: Must read the body exactly as received without any parsing
    const bodyText = await request.text();

    try {
        // 3. VALIDACIÓN DE SEGURIDAD
        // Pasamos el request original ya que solo leemos headers (que pueden leerse múltiples veces)
        if (!verifyShopifyWebhook(request, bodyText)) {
            console.warn(`❌ Solicitud de Shopify rechazada para ${shopDomain}: Firma inválida. Tópico: ${topic}`);
            // Devolver 401 para evitar que Shopify siga enviando solicitudes maliciosas o fallidas.
            return new NextResponse('Invalid signature', { status: 401 }); 
        }
        
        // 4. Parsear el JSON (solo después de la verificación de seguridad)
        const data = JSON.parse(bodyText);

        // 5. PROCESAMIENTO ASÍNCRONO
        // Ejecutamos la lógica de negocio sin 'await' para responder 200 OK inmediatamente.
        processShopifyWebhookAsync(topic, shopDomain, data); 

        // 6. RESPUESTA RÁPIDA CRÍTICA (200 OK)
        // Esto le dice a Shopify que el evento fue recibido correctamente.
        return new NextResponse(null, { status: 200 });

    } catch (error) {
        // Manejar errores de JSON parsing, lectura de cabeceras, o errores inesperados en el proceso síncrono.
        console.error(`FATAL ERROR during Shopify webhook listener for ${shopDomain}:`, error);
        
        // Aunque hubo un error interno, devolvemos 200 OK si no fue un error de seguridad (401),
        // para evitar que Shopify deshabilite el webhook por fallos constantes.
        return new NextResponse(null, { status: 200 }); 
    }
}

export async function GET() { 
    return NextResponse.json({ message: 'Method not allowed (Use POST)' }, { status: 405 }); 
}