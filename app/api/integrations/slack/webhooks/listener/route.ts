// app/api/integrations/slack/webhooks/listener/route.ts (Versión Final)

import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { getSlackWebhooksQueue } from '@/lib/queues/definitions';
import { webhookLogger } from '@/lib/logger';
import {
    recordWebhookReceived,
    recordWebhookEnqueued,
    recordEnqueueLatency,
} from '@/lib/monitoring/metrics';

// 🔑 CLAVE: Necesitas tu Signing Secret de Slack en tus variables de entorno
if (!process.env.SLACK_SIGNING_SECRET) { 
    throw new Error('Missing SLACK_SIGNING_SECRET environment variable.'); 
}
const SLACK_SIGNING_SECRET = process.env.SLACK_SIGNING_SECRET;


/**
 * 🔒 Función: Verifica la firma HMAC-SHA256 de Slack.
 * @param request El objeto Request de Next.js.
 * @param body La versión Raw (String) del cuerpo de la petición.
 * @returns true si la petición es auténtica, false en caso contrario.
 */
function verifySlackSignature(request: Request, body: string): boolean {
    const signature = request.headers.get('x-slack-signature');
    const timestamp = request.headers.get('x-slack-request-timestamp');

    // 1. Verificación básica de cabeceras
    if (!signature || !timestamp) {
        webhookLogger.error('Slack security check failed: Missing signature or timestamp.');
        return false;
    }

    // 2. Comprobar obsolescencia (la petición no puede tener más de 5 minutos)
    const fiveMinutesAgo = Math.floor(Date.now() / 1000) - (60 * 5);
    if (parseInt(timestamp, 10) < fiveMinutesAgo) {
        webhookLogger.error({ timestamp, fiveMinutesAgo }, 'Slack security check failed: Timestamp too old.');
        return false;
    }

    // 3. Crear la base de la firma (v0:timestamp:body)
    // 📢 CORRECCIÓN: Usamos .trim() para eliminar cualquier espacio o salto de línea introducido por el entorno (como PowerShell).
    const base = `v0:${timestamp}:${body.trim()}`;

    // 4. Generar la firma esperada (HMAC-SHA256)
    const hmac = crypto.createHmac('sha256', SLACK_SIGNING_SECRET);
    hmac.update(base);
    const expectedSignature = `v0=${hmac.digest('hex')}`;

    // 5. Comparar la firma esperada con la recibida (CRÍTICO: usar timing-safe compare)
    try {
        const received = Buffer.from(signature);
        const expected = Buffer.from(expectedSignature);
        
        // Comparamos los buffers, no las strings directamente.
        const isValid = crypto.timingSafeEqual(received, expected);
        
        if (!isValid) {
            // 🚨 DEBUG MÁXIMO (IGNORA PINO/LOG LEVEL):
            console.log("--- SLACK SIGNATURE FAILED ---");
            console.log(`Received Signature: ${signature}`);
            console.log(`Expected Signature: ${expectedSignature}`);
            console.log("------------------------------");

            webhookLogger.error({
                receivedSignature: signature,
                expectedSignature: expectedSignature,
                bodyPreview: body.substring(0, 100),
                timestamp: timestamp
            }, 'Slack signature mismatch');
        }
        
        return isValid;
    } catch (e) {
        webhookLogger.error({
            error: e instanceof Error ? e.message : String(e),
            receivedSignature: signature,
            bodyLength: body.length
        }, 'Slack security check failed: Signature comparison error.');
        return false;
    }
}


/**
 * Endpoint del Webhook Listener de Slack.
 * Maneja la verificación de URL, la validación de seguridad y el procesamiento de eventos.
 */
export async function POST(request: Request) {
    // 📢 MÁXIMO LOGGING INCONDICIONAL (NIVEL CERO): 
    console.log(`[SLACK INCOMING 0] Request received at ${new Date().toISOString()}`);
    console.log(`[SLACK INCOMING 0] Signature: ${request.headers.get('x-slack-signature')}`);
    // ----------------------------------------------------
    
    const requestStartTime = Date.now();
    
    // 🚨 DEBUG: Log del Secreto de Firma para verificación
    webhookLogger.info({ 
        SLACK_SIGNING_SECRET_USED: SLACK_SIGNING_SECRET.substring(0, 5) + '...' 
    }, 'Slack Listener: Verifying using Signing Secret prefix.');
    
    // 🔔 OBTENER el cuerpo RAW.
    const bodyText = await request.text();
    
    webhookLogger.info(
        {
            url: request.url,
            headers: {
                signature: request.headers.get('x-slack-signature'),
                timestamp: request.headers.get('x-slack-request-timestamp'),
                contentType: request.headers.get('content-type'),
            },
            bodyLength: bodyText.length,
        },
        'Slack webhook received'
    );
    
    try {
        // 1. VALIDACIÓN DE SEGURIDAD
        // Usamos el cuerpo RAW (bodyText) para la verificación de firma
        if (!verifySlackSignature(request, bodyText)) {
            webhookLogger.warn('Solicitud rechazada por firma de Slack inválida.');
            
            // Record failed webhook
            // recordWebhookReceived('slack', 'unknown', 'failed');
            
            // CRÍTICO: Devolver 403 (No encolar)
            return new NextResponse(null, { status: 403 });
        }

        // Si la firma es válida, parseamos el JSON.
        const data = JSON.parse(bodyText);
        
        webhookLogger.info({ eventType: data.type }, 'Slack event type received');

        // 2. MANEJO DE LA VERIFICACIÓN DE URL
        if (data.type === 'url_verification') {
            webhookLogger.info({ challenge: data.challenge }, 'URL verification challenge');
            
            // Record URL verification
            // recordWebhookReceived('slack', 'url_verification', 'success');
            
            // CRÍTICO: Devolver el 'challenge'
            return NextResponse.json({ challenge: data.challenge }, { status: 200 });
        }

        // 3. ENQUEUE EVENT FOR BACKGROUND PROCESSING
        if (data.type === 'event_callback') {
            const event = data.event;
            const teamId = data.team_id;
            const eventType = event.type;
            
            // Record successful webhook receipt
            // recordWebhookReceived('slack', eventType, 'success');
            
            webhookLogger.info(
                {
                    teamId,
                    eventType,
                    eventSubtype: event.subtype,
                    channel: event.channel,
                    user: event.user,
                },
                'Event callback details'
            );

            // Enqueue the webhook for background processing
            const queue = getSlackWebhooksQueue();
            
            const enqueueStartTime = Date.now();
            const job = await queue.add(
                `slack-webhook-${eventType}`,
                {
                    type: data.type,
                    eventType: eventType,
                    teamId: teamId,
                    eventId: data.event_id || `${Date.now()}`,
                    event: event,
                    receivedAt: new Date().toISOString(),
                    headers: {
                        signature: request.headers.get('x-slack-signature') || '',
                        timestamp: request.headers.get('x-slack-request-timestamp') || '',
                    },
                },
                {
                    jobId: `slack-${teamId}-${eventType}-${data.event_id || Date.now()}`,
                    attempts: 3,
                    backoff: {
                        type: 'exponential',
                        delay: 2000,
                    },
                    removeOnComplete: false, 
                    removeOnFail: false, 
                }
            );
            
            // Record enqueue latency
            const enqueueLatency = Date.now() - enqueueStartTime;
            // recordEnqueueLatency('slack', enqueueLatency);
            
            // Record successful enqueue
            // recordWebhookEnqueued('slack', eventType);

            webhookLogger.info(
                {
                    jobId: job.id,
                    eventType,
                    teamId,
                    enqueueLatency,
                },
                'Slack webhook enqueued'
            );
        }

        // 4. RESPUESTA RÁPIDA CRÍTICA
        const responseTime = Date.now() - requestStartTime;
        webhookLogger.info({ responseTime }, 'Responding 200 OK');
        return new NextResponse(null, { status: 200 });
        

    } catch (error) {
        const responseTime = Date.now() - requestStartTime;
        
        webhookLogger.error(
            {
                error: error instanceof Error ? error.message : String(error),
                responseTime,
            },
            'Error handling Slack webhook'
        );
        
        // Devolvemos 200 OK para no sobrecargar a Slack con reintentos
        return new NextResponse(null, { status: 200 }); 
    }
}

// Bloquea otros métodos (Mantenemos la convención de Next.js)
export async function GET() { return NextResponse.json({ message: 'Method not allowed (Use POST)' }, { status: 405 }); }
export async function PUT() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function DELETE() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }