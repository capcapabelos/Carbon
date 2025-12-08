// app/api/integrations/outlook/webhooks/listener/route.ts

import { NextResponse } from 'next/server';
import { getOutlookWebhooksQueue } from '@/lib/queues/definitions';
import { webhookLogger } from '@/lib/logger';
import {
    recordWebhookReceived,
    recordWebhookEnqueued,
    recordEnqueueLatency,
} from '@/lib/monitoring/metrics';

/**
 * Endpoint del Webhook Listener de Microsoft Graph.
 */
export async function POST(request: Request) {
    const requestStartTime = Date.now();
    const requestUrl = new URL(request.url);

    // 💡 LOG DE INICIO - CLAVE PARA VER SI LLEGA AL LISTENER (AÑADIDO PARA DEBUG)
    webhookLogger.info(
        {
            url: requestUrl.toString(),
            method: request.method,
            isValidationAttempt: requestUrl.searchParams.has('validationToken')
        },
        'Outlook Listener: Incoming Request Logged'
    );
    // -----------------------------------------------------------

    // 1. Manejo de la Solicitud de Validación (Validation Request)
    if (requestUrl.searchParams.has('validationToken')) {
        const validationToken = requestUrl.searchParams.get('validationToken');

        if (validationToken) {
            webhookLogger.info('Outlook validation request received');
            
            // Record validation request
            recordWebhookReceived('outlook', 'validation', 'success');
            
            return new NextResponse(validationToken, {
                status: 200,
                headers: { 'Content-Type': 'text/plain' },
            });
        }
    }

    // 2. Manejo de las Notificaciones de Cambio
    try {
        const bodyText = await request.text();

        // Verificar cuerpo vacío (keep-alive)
        if (bodyText.length === 0) {
            webhookLogger.info('Outlook notification with empty body (keep-alive)');
            
            // Record keep-alive
            recordWebhookReceived('outlook', 'keepalive', 'success');
            
            return new NextResponse(null, { status: 202 });
        }

        const data = JSON.parse(bodyText);

        webhookLogger.info(
            {
                notificationCount: data.value?.length || 0,
            },
            'Outlook webhook received'
        );

        if (data && data.value && Array.isArray(data.value)) {
            const queue = getOutlookWebhooksQueue();

            // Enqueue each notification
            const enqueuePromises = data.value.map(async (notification: any) => {
                const resourceId = notification.resourceData?.id;
                const clientState = notification.clientState;
                const changeType = notification.changeType || 'unknown';

                if (!resourceId || !clientState) {
                    webhookLogger.warn(
                        'Notification ignored: Missing resource ID or client state'
                    );
                    
                    // Record invalid notification
                    recordWebhookReceived('outlook', changeType, 'failed');
                    
                    return null;
                }
                
                // Record successful webhook receipt
                recordWebhookReceived('outlook', changeType, 'success');

                const enqueueStartTime = Date.now();
                const job = await queue.add(
                    `outlook-webhook-${notification.changeType}`,
                    {
                        changeType: notification.changeType,
                        clientState: notification.clientState,
                        resource: notification.resource,
                        resourceData: notification.resourceData,
                        subscriptionId: notification.subscriptionId,
                        subscriptionExpirationDateTime:
                            notification.subscriptionExpirationDateTime,
                        tenantId: notification.tenantId,
                        receivedAt: new Date().toISOString(),
                    },
                    {
                        jobId: `outlook-${clientState}-${resourceId}-${Date.now()}`,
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
                recordEnqueueLatency('outlook', enqueueLatency);
                
                // Record successful enqueue
                recordWebhookEnqueued('outlook', changeType);

                webhookLogger.info(
                    {
                        jobId: job.id,
                        resourceId,
                        changeType: notification.changeType,
                        enqueueLatency,
                    },
                    'Outlook webhook enqueued'
                );

                return job;
            });

            await Promise.all(enqueuePromises);
        }

        // 3. Respuesta Rápida CRÍTICA (Debe ser enviada en 3 segundos)
        const responseTime = Date.now() - requestStartTime;
        webhookLogger.info({ responseTime }, 'Responding 202 Accepted to Outlook');
        return new NextResponse(null, { status: 202 });
    } catch (error) {
        const responseTime = Date.now() - requestStartTime;

        webhookLogger.error(
            {
                error: error instanceof Error ? error.message : String(error),
                responseTime,
            },
            'Error processing Outlook notification (responding 202 anyway)'
        );

        return new NextResponse(null, { status: 202 });
    }
}

// Bloquea otros métodos (por seguridad)
export async function GET() {
    return NextResponse.json(
        { message: 'Method not allowed (Use POST)' },
        { status: 405 }
    );
}

export async function PUT() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function DELETE() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}