import { NextResponse, type NextRequest } from 'next/server';
import { verifyShopifyWebhook } from '@/lib/webhooks/security/shopify/security'; 

// 🚀 MEJORA CRÍTICA: Deshabilita el Body Parser de Next.js para asegurar
// que 'request.text()' obtenga el cuerpo RAW y sin modificar.
export const config = {
    // Si su entorno es Node.js:
    runtime: 'nodejs', 
    // Opción para deshabilitar el parser. Útil para asegurar el raw body.
    api: {
        bodyParser: false,
    },
};


/**
 * Función auxiliar para manejar el evento de Shopify de forma ASÍNCRONA.
 * (No hay cambios en esta función, sigue siendo el motor de negocio asíncrono).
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
    
    // Clonar la solicitud para la verificación de firma, ya que leeremos el cuerpo dos veces
    const requestClone = request.clone(); 
    
    // 2. Leer el cuerpo como texto plano (NECESARIO para la verificación del hash)
    const bodyText = await request.text(); // Esto debe leer el RAW body gracias a 'export const config'

    try {
        // 3. VALIDACIÓN DE SEGURIDAD
        if (!verifyShopifyWebhook(requestClone, bodyText)) {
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
        return new NextResponse(null, { status: 200 }); 
    }
}

export async function GET() { 
    return NextResponse.json({ message: 'Method not allowed (Use POST)' }, { status: 405 }); 
}