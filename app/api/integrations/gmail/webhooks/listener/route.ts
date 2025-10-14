// app/api/integrations/gmail/listener/route.ts

import { NextResponse } from 'next/server';
// 🚨 Reemplaza esto con la ruta real a tu función de procesamiento asíncrono
import { processGmailWebhookAsync } from '@/lib/webhooks/gmail/webhook-processor'; 

/**
 * Endpoint del Webhook Listener de Gmail.
 * Recibe el mensaje 'Push' de Google Cloud Pub/Sub.
 * * 🚨 CRÍTICO: Debe responder 200 OK inmediatamente.
 */
export async function POST(request: Request) {
    
    try {
        const body = await request.json();

        // 1. Decodificar la carga útil de Pub/Sub
        // El cuerpo real de la notificación de Gmail está en body.message.data, codificado en Base64.
        const pubsubMessage = body.message;
        
        if (!pubsubMessage || !pubsubMessage.data) {
            console.warn('[Gmail Listener] Received invalid PubSub message or missing data.');
            // Devolvemos 200 OK ya que recibimos la solicitud HTTP, aunque el contenido no sea válido.
            return new NextResponse(null, { status: 200 }); 
        }

        // Decodificación de Base64
        const decodedData = Buffer.from(pubsubMessage.data, 'base64').toString('utf-8');
        const gmailNotification = JSON.parse(decodedData);
        
        console.log('[Gmail Listener] Notification received for:', gmailNotification.emailAddress);
        
        const { emailAddress, historyId } = gmailNotification;

        if (!emailAddress || !historyId) {
             console.warn(`[Gmail Listener] Notification ignored: Missing emailAddress or historyId.`);
             return new NextResponse(null, { status: 200 }); 
        }
        
        // 2. Llamada al procesamiento real ASÍNCRONO
        // La función processGmailWebhookAsync contiene toda la lógica de obtención de tokens, 
        // llamada a la API de Gmail history.list, clasificación y actualización de DB.
        // Se llama SIN 'await' para no bloquear la respuesta.
        processGmailWebhookAsync(emailAddress, historyId)
            .catch(error => {
                 // El error se maneja y loguea dentro del procesador, pero lo atrapamos aquí por seguridad.
                console.error('[Gmail Listener] Error caught during async processing:', error);
            }); 

        // 3. Respuesta Rápida CRÍTICA
        // Devolvemos 200 OK para indicarle a Pub/Sub que hemos recibido el mensaje y que NO debe reintentarlo.
        return new NextResponse(null, { status: 200 });

    } catch (error) {
        // Esto captura errores de JSON.parse o errores de red/IO
        console.error('[Gmail Listener] Error processing request body (responding 200 anyway):', error);
        // CRÍTICO: Responder 200 para evitar loops de reintento por parte de Pub/Sub
        return new NextResponse(null, { status: 200 }); 
    }
}

// Bloquea otros métodos (mantener la seguridad)
export async function GET() { 
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); 
}

export async function PUT() { 
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); 
}

export async function DELETE() { 
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); 
}