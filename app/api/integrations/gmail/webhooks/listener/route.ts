// app/api/integrations/gmail/webhooks/listener/route.ts

import { NextResponse } from 'next/server';
import { getGmailWebhooksQueue } from '@/lib/queues/definitions';
import { webhookLogger } from '@/lib/logger';
import {
  recordWebhookReceived,
  recordWebhookEnqueued,
  recordEnqueueLatency,
} from '@/lib/monitoring/metrics';

/**
 * Endpoint del Webhook Listener de Gmail.
 * Recibe el mensaje 'Push' de Google Cloud Pub/Sub.
 * * 🚨 CRÍTICO: Debe responder 200 OK inmediatamente.
 */
export async function POST(request: Request) {
    const requestStartTime = Date.now();

    webhookLogger.info(
        {
            url: request.url,
            headers: {
                contentType: request.headers.get('content-type'),
            },
        },
        'Gmail webhook received'
    );

    try {
        const body = await request.json();

        // 1. Decodificar la carga útil de Pub/Sub
        // El cuerpo real de la notificación de Gmail está en body.message.data, codificado en Base64.
        const pubsubMessage = body.message;

        if (!pubsubMessage || !pubsubMessage.data) {
            webhookLogger.warn('Received invalid PubSub message or missing data');
            
            // Record invalid webhook
            recordWebhookReceived('gmail', 'pubsub', 'failed');
            
            // Devolvemos 200 OK ya que recibimos la solicitud HTTP, aunque el contenido no sea válido.
            return new NextResponse(null, { status: 200 });
        }

        // Decodificación de Base64
        const decodedData = Buffer.from(pubsubMessage.data, 'base64').toString('utf-8');
        const gmailNotification = JSON.parse(decodedData);

        // Log the full decoded notification to debug
        webhookLogger.info(
            {
                fullNotification: gmailNotification,
            },
            'Gmail notification decoded - full payload'
        );

        // Check if this is a test message from Cloud Console
        if (gmailNotification.test || (Object.keys(gmailNotification).length === 1 && !gmailNotification.emailAddress)) {
            webhookLogger.info(
                {
                    testMessage: gmailNotification,
                },
                'Test message from Cloud Console received - ignoring (this is normal)'
            );
            
            // Record test message
            recordWebhookReceived('gmail', 'test', 'success');
            
            return new NextResponse(null, { status: 200 });
        }

        webhookLogger.info(
            {
                emailAddress: gmailNotification.emailAddress,
                historyId: gmailNotification.historyId,
            },
            'Gmail notification decoded'
        );

        // Extract emailAddress and historyId (handle various possible formats)
        let emailAddress = gmailNotification.emailAddress || gmailNotification.email || gmailNotification.userEmail;
        let historyId = gmailNotification.historyId || gmailNotification.history_id;

        // Convert historyId to string if it's a number
        if (historyId && typeof historyId === 'number') {
            historyId = historyId.toString();
        }

        if (!emailAddress || !historyId) {
            webhookLogger.warn(
                {
                    decodedData,
                    gmailNotification,
                    extractedEmailAddress: emailAddress,
                    extractedHistoryId: historyId,
                },
                'Notification ignored: Missing emailAddress or historyId - Real Gmail notifications should have these fields'
            );
            
            // Record invalid notification
            recordWebhookReceived('gmail', 'invalid', 'failed');
            
            return new NextResponse(null, { status: 200 });
        }

        // Record successful webhook receipt
        recordWebhookReceived('gmail', 'notification', 'success');

        // 2. Enqueue job to BullMQ for background processing
        const queue = getGmailWebhooksQueue();

        const enqueueStartTime = Date.now();
        const job = await queue.add(
            `gmail-webhook-${emailAddress}`,
            {
                emailAddress,
                historyId,
                receivedAt: new Date().toISOString(),
                pubsubMessage: {
                    data: pubsubMessage.data,
                    messageId: pubsubMessage.messageId || '',
                    publishTime: pubsubMessage.publishTime || '',
                },
            },
            {
                jobId: `gmail-${emailAddress}-${historyId}-${Date.now()}`,
                attempts: 4,
                backoff: {
                    type: 'exponential',
                    delay: 2000,
                },
                removeOnComplete: false, // Keep all completed jobs (for debugging)
                removeOnFail: false, // Keep all failed jobs (for debugging)
            }
        );
        
        // Record enqueue latency
        const enqueueLatency = Date.now() - enqueueStartTime;
        recordEnqueueLatency('gmail', enqueueLatency);
        
        // Record successful enqueue
        recordWebhookEnqueued('gmail', 'notification');

        webhookLogger.info(
            {
                jobId: job.id,
                emailAddress,
                historyId,
                enqueueLatency,
            },
            'Gmail webhook enqueued'
        );

        // 3. Respuesta Rápida CRÍTICA
        // Devolvemos 200 OK para indicarle a Pub/Sub que hemos recibido el mensaje y que NO debe reintentarlo.
        const responseTime = Date.now() - requestStartTime;
        webhookLogger.info({ responseTime }, 'Responding 200 OK to Gmail Pub/Sub');
        return new NextResponse(null, { status: 200 });
    } catch (error) {
        const responseTime = Date.now() - requestStartTime;

        webhookLogger.error(
            {
                error: error instanceof Error ? error.message : String(error),
                responseTime,
            },
            'Error processing Gmail webhook (responding 200 anyway)'
        );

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