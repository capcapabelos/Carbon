import { NextResponse } from 'next/server';
// 🔑 Importaciones para el Flujo de Valor y Token
import { db } from '@/lib/token-db'; 
import { getAccessTokenForService } from '@/lib/oauth/tokenService'; 
import { classifyEmailValue } from '@/lib/outlook/classifyEmailValue'; // 💡 Clasificador de Valor

// URL base de la API de Microsoft Graph
const GRAPH_API_BASE_URL = 'https://graph.microsoft.com/v1.0';


/**
 * Función auxiliar que maneja el procesamiento real de las notificaciones de forma ASÍNCRONA.
 * @param notifications Array de objetos de notificación de cambio.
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
            
            // 🔑 LÓGICA DE VERIFICACIÓN: Buscar userId usando el clientState para autenticar la notificación.
            const { data: subData, error: dbError } = await db.from('outlook_subscriptions') // Usando db (supabase)
                .select('user_id')
                .eq('client_state', clientState) // Buscar la suscripción usando el secreto (clientState)
                .single();

            if (dbError || !subData || !subData.user_id) {
                console.error(`❌ Authentication Failed: Client state not found or DB error. State: ${clientState}. Error: ${dbError?.message || 'Not found'}`);
                return; // 🛑 Error de autenticación/base de datos: Ignorar notificación.
            }

            const userId = subData.user_id; // ¡UserId obtenido de forma segura!
            console.log(`✅ ClientState Verified. Processing for userId: ${userId}`);
            
            
            // Obtener el Access Token (JIT Refresh si es necesario)
            const { accessToken, error: tokenError } = await getAccessTokenForService(userId, 'outlook');
            if (tokenError || !accessToken) {
                console.error(`Failed to get Access Token for user ${userId}. Token error: ${tokenError}`);
                return;
            }
            const headers = { 'Authorization': `Bearer ${accessToken}`, 'Accept': 'application/json' };


            // 2. Lógica de Orquestación y Procesamiento de Recursos
            
            if (resourcePath.includes('messages')) {
                // 📧 LÓGICA DE CORREO: Clasificación de Alto Valor
                
                // Obtenemos los detalles necesarios para el clasificador (asunto, cuerpo, importancia)
                const fullResourceUrl = `${GRAPH_API_BASE_URL}${resourcePath}/${resourceId}?$select=subject,from,body,importance`;
                const resourceResponse = await fetch(fullResourceUrl, { headers });
                if (!resourceResponse.ok) { 
                    console.error(`Failed to fetch resource ${resourceId}: ${resourceResponse.status}`);
                    return; 
                }
                
                const resourceDetails = await resourceResponse.json();
                const emailBody = resourceDetails.body?.content || '';
                
                // 2.1. Clasificación IA: Criba de Ruido
                const { classification, keywords } = await classifyEmailValue(resourceDetails.subject, emailBody); 
                
                if (classification === 'BANAL' || classification === 'SPAM') {
                    console.log(`✅ CORREO IGNORADO: Clasificada como ${classification}. Asunto: ${resourceDetails.subject}`);
                    return; // 🛑 Criba de ruido exitosa: salir
                }
                
                // 2.2. Orquestación de Alto Valor
                console.log(`🚀 CORREO PROCESADO: Alto Valor (${classification}). Keywords: ${keywords}`);
                
                // Almacenar Notificación de Alto Valor para el Contexto Proactivo de Ciro
                // EJEMPLO: (Aquí llamarías a tu DB para guardar la alerta de una sola vez)
                // await db.from('proactive_alerts').upsert({ user_id: userId, type: classification, summary: keywords, email_id: resourceId });

                if (classification.includes('FACTURACION')) {
                    console.log(`⚙️ Disparando Workflow de Finanzas. Iniciando descarga de adjuntos.`);
                    // Aquí llamarías a un worker para el proceso de adjuntos, por ejemplo.
                }

            } else if (resourcePath.includes('events')) {
                // 🗓️ LÓGICA DE CALENDARIO: Alerta de cambios cruciales
                
                const changeType = notification.changeType;
                
                if (changeType === 'created') {
                    const eventUrl = `${GRAPH_API_BASE_URL}${resourcePath}/${resourceId}`;
                    const eventResponse = await fetch(eventUrl, { headers });
                    if (!eventResponse.ok) { return; }
                    const eventDetails = await eventResponse.json();

                    console.log(`📅 Nuevo evento agendado: "${eventDetails.subject}".`);
                    // Disparar: Notificación o creación de una tarjeta de preparación.
                    
                } else if (changeType === 'updated') {
                    console.log(`⚠️ Alerta de Calendario: El evento ha sido modificado. Verificar hora.`);
                    // Disparar: Revisión de la agenda para alertar sobre solapamientos.
                }

            } else if (resourcePath.includes('todo') || resourcePath.includes('tasks')) {
                // ✅ LÓGICA DE TAREAS: Evaluar si una tarea ha sido completada
                
                if (notification.changeType === 'updated') {
                    // Obtener detalles de la tarea para verificar el estado 'completed'
                    const taskUrl = `${GRAPH_API_BASE_URL}${resourcePath}/${resourceId}`; // Corregido: añadir resourceId aquí
                    const taskResponse = await fetch(taskUrl, { headers });
                    if (!taskResponse.ok) { return; }
                    const taskDetails = await taskResponse.json();

                    const isCompleted = taskDetails.status === 'completed' || taskDetails.isCompleted;
                    
                    if (isCompleted) {
                        console.log(`✅ Tarea Finalizada: "${taskDetails.title}". Disparando flujo de seguimiento.`);
                        // Disparar: Siguiente paso en un workflow (ej: notificar al manager).
                    }
                }
            } else {
                console.log(`ℹ️ Notificación recibida para recurso: ${resourcePath}. Ignorado.`);
            }

        } catch (error) {
            console.error(`FATAL ERROR during async webhook processing for resource ${resourceId}:`, error);
        }
    });
}


/**
 * Endpoint del Webhook Listener de Microsoft Graph.
 * Recibe y valida la URL de suscripción, y procesa las notificaciones de cambio.
 */
export async function POST(request: Request) {
    const requestUrl = new URL(request.url);

    // 1. Manejo de la Solicitud de Validación (Validation Request)
    if (requestUrl.searchParams.has('validationToken')) {
        const validationToken = requestUrl.searchParams.get('validationToken');
        
        if (validationToken) {
            // Devuelve el token de validación como texto plano 200 OK
            return new NextResponse(validationToken, {
                status: 200, 
                headers: { 'Content-Type': 'text/plain' }
            });
        }
    }

    // 2. Manejo de las Notificaciones de Cambio
    try {
        const data = await request.json();

        if (data && data.value && Array.isArray(data.value)) {
            // Llama a la función de procesamiento real SIN 'await' (Crítico para el 202)
            processNotificationsAsync(data.value); 
        }

        // 3. Respuesta Rápida CRÍTICA (Debe ser enviada en 3 segundos)
        return new NextResponse(null, { status: 202 });

    } catch (error) {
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