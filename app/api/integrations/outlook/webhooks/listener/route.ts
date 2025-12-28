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
 * MANEJO DE VALIDACIÓN (GET)
 * Microsoft Graph envía un GET con un validationToken para verificar que el endpoint te pertenece.
 */
export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    const validationToken = searchParams.get('validationToken');

    if (validationToken) {
        webhookLogger.info(
            { validationToken },
            'Outlook Listener: Validation request received via GET'
        );

        // Registro de métrica de validación
        recordWebhookReceived('outlook', 'validation', 'success');

        // CRÍTICO: Responder con el token tal cual, en texto plano y status 200
        return new NextResponse(validationToken, {
            status: 200,
            headers: { 
                'Content-Type': 'text/plain',
                'Cache-Control': 'no-cache'
            },
        });
    }

    // Si se accede por GET sin token, no es una petición válida de Microsoft
    webhookLogger.warn('Outlook Listener: GET request received without validationToken');
    return NextResponse.json(
        { message: 'Method not allowed (Validation Token Missing)' },
        { status: 405 }
    );
}

/**
 * MANEJO DE NOTIFICACIONES (POST)
 * Aquí es donde Microsoft envía los datos reales de los cambios una vez validado el webhook.
 */
export async function POST(request: Request) {
    const requestStartTime = Date.now();
    const requestUrl = new URL(request.url);

    // 1. Log de entrada para depuración de notificaciones
    webhookLogger.info(
        {
            url: requestUrl.toString(),
            method: request.method,
        },
        'Outlook Listener: Incoming Notification (POST)'
    );

    try {
        const bodyText = await request.text();

        // 2. Verificar si es un Keep-Alive (Cuerpo vacío)
        if (!bodyText || bodyText.length === 0) {
            webhookLogger.info('Outlook Listener: Empty body received (keep-alive)');
            recordWebhookReceived('outlook', 'keepalive', 'success');
            return new NextResponse(null, { status: 202 });
        }

        const data = JSON.parse(bodyText);

        // 3. Procesar las notificaciones recibidas
        if (data && data.value && Array.isArray(data.value)) {
            const queue = getOutlookWebhooksQueue();

            const enqueuePromises = data.value.map(async (notification: any) => {
                const resourceId = notification.resourceData?.id;
                const clientState = notification.clientState;
                const changeType = notification.changeType || 'unknown';

                if (!resourceId || !clientState) {
                    webhookLogger.warn(
                        { notification },
                        'Notification ignored: Missing resource ID or client state'
                    );
                    recordWebhookReceived('outlook', changeType, 'failed');
                    return null;
                }

                // Registrar recepción exitosa
                recordWebhookReceived('outlook', changeType, 'success');

                const enqueueStartTime = Date.now();
                
                // 4. Añadir a la cola de BullMQ para procesamiento asíncrono
                const job = await queue.add(
                    `outlook-webhook-${changeType}`,
                    {
                        changeType,
                        clientState,
                        resource: notification.resource,
                        resourceData: notification.resourceData,
                        subscriptionId: notification.subscriptionId,
                        subscriptionExpirationDateTime: notification.subscriptionExpirationDateTime,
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
                        removeOnComplete: false,
                        removeOnFail: false,
                    }
                );

                const enqueueLatency = Date.now() - enqueueStartTime;
                recordEnqueueLatency('outlook', enqueueLatency);
                recordWebhookEnqueued('outlook', changeType);

                webhookLogger.info(
                    { jobId: job.id, resourceId, changeType, enqueueLatency },
                    'Outlook webhook enqueued successfully'
                );

                return job;
            });

            // Esperamos a que todos se encolen antes de responder
            await Promise.all(enqueuePromises);
        }

        // 5. Respuesta Rápida (Obligatorio responder en menos de 3 segundos)
        const responseTime = Date.now() - requestStartTime;
        webhookLogger.info({ responseTime }, 'Responding 202 Accepted to Outlook POST');
        
        return new NextResponse(null, { status: 202 });

    } catch (error) {
        const responseTime = Date.now() - requestStartTime;
        webhookLogger.error(
            {
                error: error instanceof Error ? error.message : String(error),
                responseTime,
            },
            'Error processing Outlook notification'
        );

        // Siempre respondemos 202 o 200 a Microsoft para evitar que reintente infinitamente
        return new NextResponse(null, { status: 202 });
    }
}

// Bloqueo de otros métodos
export async function PUT() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function DELETE() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}