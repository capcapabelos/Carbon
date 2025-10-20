// app/api/integrations/shopify/webhooks/listener/route.ts

import { NextResponse, type NextRequest } from 'next/server';
import { verifyShopifyWebhook } from '@/lib/webhooks/security/shopify/security'; 

// 🚀 MEJORA CRÍTICA: Deshabilita el Body Parser de Next.js.
// Esto garantiza que 'request.text()' obtenga el cuerpo RAW y sin modificar,
// lo cual es CRÍTICO para el cálculo del hash.
export const config = {
    runtime: 'nodejs', 
    api: {
        bodyParser: false,
    },
};


/**
 * Función auxiliar para manejar el evento de Shopify de forma ASÍNCRONA.
 */
function processShopifyWebhookAsync(topic: string, shopDomain: string, payload: any) {
    
    // ⚠️ CLAVE: Toda la lógica de negocio que lleve tiempo debe ejecutarse aquí, sin 'await' en POST.

    console.log(`🛒 Webhook Shopify recibido: TOPIC: ${topic}, Tienda: ${shopDomain}`);
    
    switch (topic) {
        case 'orders/create':
            console.log(`⭐ Nuevo Pedido Creado: #${payload.order_number}. Iniciando workflow de bienvenida/procesamiento.`);
            break;
            
        case 'products/update':
            console.log(`📦 Producto Actualizado: ${payload.title}. Verificando cambios de precio/descripción.`);
            break;

        case 'inventory_levels/update':
            console.log(`📉 Nivel de Inventario Actualizado para location ${payload.location_id}. Chequeando alertas de bajo stock.`);
            break;
            
        default:
            console.log(`ℹ️ Webhook Topic no manejado: ${topic}`);
    }
}


/**
 * Endpoint del Webhook Listener de Shopify.
 * Maneja la validación de seguridad y responde rápidamente.
 */
export async function POST(request: NextRequest) {
    // 1. Obtener datos cruciales de las cabeceras de Shopify
    const shopDomain = request.headers.get('x-shopify-shop-domain') || 'unknown-shop';
    const topic = request.headers.get('x-shopify-topic') || 'unknown-topic';
    
    // 2. Leer el cuerpo como texto plano (NECESARIO para la verificación del hash)
    // Esto debe leer el RAW body gracias a 'export const config'
    const bodyText = await request.text(); 

    try {
        // 3. VALIDACIÓN DE SEGURIDAD
        // 🚨 CAMBIO: Pasamos el 'request' original para que verifyShopifyWebhook acceda a las cabeceras.
        if (!verifyShopifyWebhook(request, bodyText)) { 
            console.warn(`❌ Solicitud de Shopify rechazada para ${shopDomain}: Firma inválida. Tópico: ${topic}`);
            // Devolver 401 para evitar que Shopify siga enviando solicitudes maliciosas o fallidas.
            return new NextResponse('Invalid signature', { status: 401 }); 
        }
        
        // 4. Parsear el JSON (solo después de la verificación de seguridad)
        const data = JSON.parse(bodyText);

        // 5. PROCESAMIENTO ASÍNCRONO
        processShopifyWebhookAsync(topic, shopDomain, data); 

        // 6. RESPUESTA RÁPIDA CRÍTICA (200 OK)
        return new NextResponse(null, { status: 200 });

    } catch (error) {
        console.error(`FATAL ERROR during Shopify webhook listener for ${shopDomain}:`, error);
        // CRÍTICO: Responder 200 en caso de fallo interno (ej. JSON.parse fallido) para evitar reintentos de Shopify.
        return new NextResponse(null, { status: 200 }); 
    }
}

export async function GET() { 
    return NextResponse.json({ message: 'Method not allowed (Use POST)' }, { status: 405 }); 
}