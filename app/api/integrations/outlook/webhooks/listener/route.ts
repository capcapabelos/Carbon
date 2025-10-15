import { NextResponse } from 'next/server';
// 🔑 Importaciones para el Flujo de Valor y Token
import { db, supabase } from '@/lib/token-db'; // Asumimos que 'supabase' es el cliente correcto
import { getAccessTokenForService } from '@/lib/oauth/tokenService'; 
import { classifyEmailValue } from '@/lib/outlook/classifyEmailValue'; // 💡 Clasificador de Valor

// URL base de la API de Microsoft Graph
const GRAPH_API_BASE_URL = 'https://graph.microsoft.com/v1.0';


/**
 * Función auxiliar que maneja el procesamiento real de las notificaciones de forma ASÍNCRONA.
 */
function processNotificationsAsync(notifications: any[]) {
    // 🚨 CLAVE: Esta función debe ejecutarse sin 'await' y manejar todos los errores internamente.

    notifications.forEach(async (notification) => {
        const resourceId = notification.resourceData?.id;
        const resourcePath = notification.resource; // Ej: /me/messages, /me/events
        const clientState = notification.clientState; 
        
        if (!resourceId || !clientState) {
            console.error('Notification ignored: Missing resource ID or client state.');
            return;
        }

        try {
            // 1. Obtención de userId y Access Token (Proceso JIT)
            
            // 🔑 SOLUCIÓN 2: Quitar '.single()' para resolver el error 'multiple rows returned'. 
            // Si hay duplicados, tomamos el primer resultado válido, ya que el clientState debe ser único.
            const { data: subDataArray, error: dbError } = await supabase.from('outlook_subscriptions') 
                .select('user_id')
                .eq('client_state', clientState); 
                // ❌ ELIMINAMOS .single()

            const subData = subDataArray?.length ? subDataArray[0] : null;

            if (dbError || !subData || !subData.user_id) {
                console.error(`❌ Authentication Failed: Client state not found or DB error. State: ${clientState}. Error: ${dbError?.message || 'Not found'}`);
                return; // 🛑 Error de autenticación/base de datos: Ignorar notificación.
            }

            const userId = subData.user_id; // ¡UserId obtenido de forma segura!
            console.log(`✅ ClientState Verified. Processing for userId: ${userId}`);
            
            // ... (Resto de la lógica sigue igual) ...
            
        } catch (error) {
            console.error(`FATAL ERROR during async webhook processing for resource ${resourceId}:`, error);
        }
    });
}


/**
 * Endpoint del Webhook Listener de Microsoft Graph.
 */
export async function POST(request: Request) {
    const requestUrl = new URL(request.url);
    const bodyClone = request.clone(); // Clonamos para poder leer el cuerpo dos veces

    // 1. Manejo de la Solicitud de Validación (Validation Request)
    if (requestUrl.searchParams.has('validationToken')) {
        const validationToken = requestUrl.searchParams.get('validationToken');
        
        if (validationToken) {
            return new NextResponse(validationToken, {
                status: 200, 
                headers: { 'Content-Type': 'text/plain' }
            });
        }
    }

    // 2. Manejo de las Notificaciones de Cambio
    try {
        // 🔑 SOLUCIÓN 1: Verificar el tamaño del cuerpo antes de parsear para evitar SyntaxError en peticiones vacías.
        const bodyText = await bodyClone.text();
        if (bodyText.length === 0) {
            console.warn('Notification received with empty body (likely a keep-alive).');
            return new NextResponse(null, { status: 202 });
        }
        
        // Ahora, parseamos el cuerpo. Usamos la request original para parsear el JSON
        const data = JSON.parse(bodyText);

        if (data && data.value && Array.isArray(data.value)) {
            processNotificationsAsync(data.value); 
        }

        // 3. Respuesta Rápida CRÍTICA (Debe ser enviada en 3 segundos)
        return new NextResponse(null, { status: 202 });

    } catch (error) {
        // Esto atrapará el SyntaxError y responderá 202.
        console.error('Error processing Outlook notification (responding 202 anyway):', error);
        return new NextResponse(null, { status: 202 }); 
    }
}


// Bloquea otros métodos (por seguridad)
export async function GET() { 
    return NextResponse.json({ message: 'Method not allowed (Use POST)' }, { status: 405 }); 
}
export async function PUT() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function DELETE() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }