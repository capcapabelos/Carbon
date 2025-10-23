// app/api/slack/webhooks/listener/route.ts

import { NextResponse } from 'next/server';
import crypto from 'crypto';
// Importamos el servicio de tokens necesario para la lógica asíncrona
import { getBotTokenForWorkspace } from '@/lib/oauth/tokenService'; 

// 🔑 CLAVE: Necesitas tu Signing Secret de Slack en tus variables de entorno
if (!process.env.SLACK_SIGNING_SECRET) { 
    // En un entorno Next.js, esto detendrá la compilación o el inicio si falta
    throw new Error('Missing SLACK_SIGNING_SECRET environment variable.'); 
}
const SLACK_SIGNING_SECRET = process.env.SLACK_SIGNING_SECRET;


/**
 * 🔒 Función de Implementación Quirúrgica: Verifica la firma HMAC-SHA256 de Slack.
 * (La implementación es correcta y robusta).
 * @param request El objeto Request de Next.js.
 * @param body La versión Raw (String) del cuerpo de la petición.
 * @returns true si la petición es auténtica, false en caso contrario.
 */
function verifySlackSignature(request: Request, body: string): boolean {
    // ... [Su implementación de verifySlackSignature es correcta y se mantiene] ...
    const signature = request.headers.get('x-slack-signature');
    const timestamp = request.headers.get('x-slack-request-timestamp');

    // 1. Verificación básica de cabeceras
    if (!signature || !timestamp) {
        console.error('Slack security check failed: Missing signature or timestamp.');
        return false;
    }

    // 2. Comprobar obsolescencia (la petición no puede tener más de 5 minutos)
    const fiveMinutesAgo = Math.floor(Date.now() / 1000) - (60 * 5);
    if (parseInt(timestamp, 10) < fiveMinutesAgo) {
        console.error('Slack security check failed: Timestamp too old.');
        return false;
    }

    // 3. Crear la base de la firma (v0:timestamp:body)
    const base = `v0:${timestamp}:${body}`;

    // 4. Generar la firma esperada (HMAC-SHA256)
    const hmac = crypto.createHmac('sha256', SLACK_SIGNING_SECRET);
    hmac.update(base);
    const expectedSignature = `v0=${hmac.digest('hex')}`;

    // 5. Comparar la firma esperada con la recibida (CRÍTICO: usar timing-safe compare)
    try {
        const received = Buffer.from(signature);
        const expected = Buffer.from(expectedSignature);
        
        // Comparamos los buffers, no las strings directamente.
        return crypto.timingSafeEqual(received, expected);
    } catch (e) {
        console.error('Slack security check failed: Signature comparison error.');
        return false;
    }
}

/**
 * 💡 FUNCIÓN DE ENRUTAMIENTO DE MENSAJES
 * Esta función es el corazón de la lógica de negocio para los nuevos scopes (history/read).
 * Aquí clasificamos el mensaje y disparamos los workflows.
 */
async function routeMessage(event: any, workspaceId: string) {
    const { type, subtype, channel, user, text, ts } = event;
    
    // Ignorar mensajes de bots o auto-respuestas para evitar bucles.
    if (subtype === 'bot_message' || user === undefined) { 
        return; 
    }

    console.log(`💬 Mensaje de ${user} en ${channel} (${type}). Contenido: "${text ? text.substring(0, 50) + '...' : ''}"`);
    
    try {
        // 1. Obtener el Bot Token para interactuar
        const { accessToken: botToken, error: tokenError } = await getBotTokenForWorkspace(workspaceId, 'slack');

        if (tokenError || !botToken) {
            console.error(`❌ No se pudo obtener el Bot Token para el Workspace ${workspaceId}: ${tokenError}`);
            return;
        }

        // 2. Clasificación y Lógica Principal
        
        // a) Mensajes en Canales (Públicos o Privados)
        if (type === 'message' && (channel.startsWith('C') || channel.startsWith('G'))) {
            // Lógica para analizar la conversación general
            if (text && text.toLowerCase().includes('urgente')) {
                 // Ejemplo: Si el mensaje contiene "urgente", enviar una notificación o crear un ticket.
                 console.log('🚨 Clasificado como urgente. Disparando workflow.');
                 
                 // Llama a la API de Slack para responder o reaccionar (usando chat.postMessage en su endpoint)
                 // const response = await fetch('BASE_URL/api/slack/actions/post-message', { ... });
            }
        }

        // b) Mensajes Directos (DM) - Conversación directa con el Bot
        else if (type === 'message' && (channel.startsWith('D') || channel.startsWith('M'))) {
            // Lógica para responder directamente al usuario.
            if (text && text.toLowerCase().includes('ayuda')) {
                 console.log('🤖 Respondiendo solicitud de ayuda en DM.');
                 // Llama a la API de Slack para responder (ejemplo directo con fetch, o use su handler)
                 await fetch('https://slack.com/api/chat.postMessage', {
                    method: 'POST',
                    headers: { 
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${botToken}` 
                    },
                    body: JSON.stringify({
                        channel: channel,
                        text: `Hola <@${user}>! Veo que necesitas *ayuda*. ¿Podrías ser más específico?`,
                        thread_ts: ts // Responder en hilo si existe
                    }),
                });
            }
        }

    } catch (e: any) {
        console.error('❌ Error en el enrutamiento y procesamiento del mensaje:', e.message);
        // El error debe ser loggeado pero no re-lanzado.
    }
}


/**
 * Función auxiliar que maneja el procesamiento de eventos de Slack de forma ASÍNCRONA.
 * @param event El objeto de evento de Slack.
 * @param workspaceId El ID del Workspace.
 */
function processSlackEventAsync(data: any) {
    // 🚨 CLAVE: Esto permite que la función principal POST regrese un 200 OK inmediatamente.
    const { event, team_id, type } = data;

    if (type === 'event_callback') {
        const eventType = event.type;
        const workspaceId = team_id;
        
        console.log(`🚀 Evento recibido: ${eventType} en Workspace: ${workspaceId}`);

        switch (eventType) {
            case 'message':
                routeMessage(event, workspaceId);
                break;
            case 'app_mention':
                // Lógica cuando el bot es mencionado en un canal
                // Generalmente se maneja como un 'message' con lógica extra.
                routeMessage(event, workspaceId);
                break;
            // Otros eventos que podría suscribir:
            // case 'reaction_added': // Lógica para reaccionar a emojis
            //     break;
            default:
                console.log(`ℹ️ Evento no manejado: ${eventType}`);
        }
    }
}


/**
 * Endpoint del Webhook Listener de Slack.
 * Maneja la verificación de URL, la validación de seguridad y el procesamiento de eventos.
 */
export async function POST(request: Request) {
    const requestStartTime = Date.now();
    console.log('\n🔔 ============ SLACK WEBHOOK RECEIVED ============');
    console.log(`⏰ Timestamp: ${new Date().toISOString()}`);
    console.log(`🌐 Request URL: ${request.url}`);
    
    // Log headers for debugging
    const headers = {
        signature: request.headers.get('x-slack-signature'),
        timestamp: request.headers.get('x-slack-request-timestamp'),
        contentType: request.headers.get('content-type'),
        userAgent: request.headers.get('user-agent')
    };
    console.log(`📋 Headers:`, JSON.stringify(headers, null, 2));
    
    // Necesitamos una copia de la request para que la verificación de firma y el JSON.parse no interfieran.
    const requestCloneForSecurity = request.clone();
    const bodyText = await requestCloneForSecurity.text();
    
    console.log(`📦 Body Length: ${bodyText.length} bytes`);
    console.log(`📝 Body Preview: ${bodyText.substring(0, 200)}${bodyText.length > 200 ? '...' : ''}`);
    
    try {
        // 1. VALIDACIÓN DE SEGURIDAD
        console.log('🔐 Validating Slack signature...');
        if (!verifySlackSignature(request, bodyText)) {
            console.warn('❌ Solicitud rechazada por firma de Slack inválida.');
            console.log('================================================\n');
            return new NextResponse(null, { status: 403 });
        }
        console.log('✅ Signature validation passed');

        // Ahora que la firma es válida, podemos parsear el JSON.
        const data = JSON.parse(bodyText);
        console.log(`📊 Event Type: ${data.type}`);

        // 2. MANEJO DE LA VERIFICACIÓN DE URL
        if (data.type === 'url_verification') {
            console.log('🤝 Manejando url_verification challenge.');
            console.log(`🔑 Challenge: ${data.challenge}`);
            console.log('✅ Sending challenge response');
            console.log('================================================\n');
            return NextResponse.json({ challenge: data.challenge }, { status: 200 });
        }

 

        
        // Log event details
        if (data.type === 'event_callback') {
            console.log(`🎯 Event Callback Details:`);
            console.log(`   - Team ID: ${data.team_id}`);
            console.log(`   - Event Type: ${data.event?.type}`);
            console.log(`   - Event Subtype: ${data.event?.subtype || 'none'}`);
            console.log(`   - Channel: ${data.event?.channel}`);
            console.log(`   - User: ${data.event?.user}`);
            if (data.event?.text) {
                console.log(`   - Text: ${data.event.text.substring(0, 100)}${data.event.text.length > 100 ? '...' : ''}`);
            }
        }
        
        // 3. PROCESAMIENTO ASÍNCRONO DE EVENTOS (incluye event_callback)
        // Se ejecuta sin 'await' para responder inmediatamente.
        console.log('🚀 Starting async event processing...');
        processSlackEventAsync(data); 

        // 4. RESPUESTA RÁPIDA CRÍTICA
        // Responder 200 OK inmediatamente (en menos de 3 segundos) para evitar reintentos.
        const responseTime = Date.now() - requestStartTime;
        console.log(`✅ Responding 200 OK (Response time: ${responseTime}ms)`);
        console.log('================================================\n');
        return new NextResponse(null, { status: 200 });
        

    } catch (error) {
        // Si hay un error al parsear el JSON, la firma falló o error FATAL.
        console.error('❌ FATAL ERROR during Slack webhook listener:', error);
        console.log('================================================\n');
        // NOTA: A pesar del error, a menudo se devuelve 200 OK para no sobrecargar a Slack con reintentos.
        return new NextResponse(null, { status: 200 }); 
    }
}

// Bloquea otros métodos (Mantenemos la convención de Next.js)
export async function GET() { return NextResponse.json({ message: 'Method not allowed (Use POST)' }, { status: 405 }); }
export async function PUT() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function DELETE() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }