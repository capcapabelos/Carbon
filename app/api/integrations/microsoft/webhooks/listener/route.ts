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
 * Microsoft Graph envía un GET con 'validationToken' para verificar el endpoint.
 */
export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    const validationToken = searchParams.get('validationToken');

    if (validationToken) {
        webhookLogger.info('Outlook validation request received via GET');
        
        // Registro de métrica para validación exitosa
        recordWebhookReceived('outlook', 'validation', 'success');
        
        // RESPUESTA OBLIGATORIA: Texto plano, status 200, y el token tal cual.
        return new Response(validationToken, {
            status: 200,
            headers: { 'Content-Type': 'text/plain' },
        });
    }

    webhookLogger.warn('GET request received in listener without validationToken');
    return NextResponse.json(
        { message: 'Method not allowed (Expected validationToken)' },
        { status: 405 }
    );
}

/**
 * MANEJO DE NOTIFICACIONES (POST)
 */
export async function POST(request: Request) {
    const requestStartTime = Date.now();
    const requestUrl = new URL(request.url);

    // 1. Manejo de validación en POST (A veces Microsoft lo envía por POST dependiendo de la versión)
    if (requestUrl.searchParams.has('validationToken')) {
        const validationToken = requestUrl.searchParams.get('validationToken');
        if (validationToken) {
            webhookLogger.info('Outlook validation request received via POST');
            recordWebhookReceived('outlook', 'validation', 'success');
            return new Response(validationToken, {
                status: 200,
                headers: { 'Content-Type': 'text/plain' },
            });
        }
    }

    // 2. Manejo de las Notificaciones de Cambio Reales
    try {
        const bodyText = await request.text();

        if (bodyText.length === 0) {
            webhookLogger.info('Outlook notification with empty body (keep-alive)');
            recordWebhookReceived('outlook', 'keepalive', 'success');
            return new NextResponse(null, { status: 202 });
        }

        const data = JSON.parse(bodyText);

        webhookLogger.info(
            { notificationCount: data.value?.length || 0 },
            'Outlook webhook received'
        );

        if (data && data.value && Array.isArray(data.value)) {
            const queue = getOutlookWebhooksQueue();

            const enqueuePromises = data.value.map(async (notification: any) => {
                const resourceId = notification.resourceData?.id;
                const clientState = notification.clientState;
                const changeType = notification.changeType || 'unknown';

                if (!resourceId || !clientState) {
                    webhookLogger.warn('Notification ignored: Missing resource ID or client state');
                    recordWebhookReceived('outlook', changeType, 'failed');
                    return null;
                }
                
                recordWebhookReceived('outlook', changeType, 'success');

                const enqueueStartTime = Date.now();
                const job = await queue.add(
                    `outlook-webhook-${notification.changeType}`,
                    {
                        ...notification,
                        receivedAt: new Date().toISOString(),
                    },
                    {
                        jobId: `outlook-${clientState}-${resourceId}-${Date.now()}`,
                        attempts: 4,
                        backoff: { type: 'exponential', delay: 2000 },
                        removeOnComplete: false,
                        removeOnFail: false,
                    }
                );
                
                const enqueueLatency = Date.now() - enqueueStartTime;
                recordEnqueueLatency('outlook', enqueueLatency);
                recordWebhookEnqueued('outlook', changeType);

                webhookLogger.info({ jobId: job.id, resourceId, enqueueLatency }, 'Outlook webhook enqueued');
                return job;
            });

            await Promise.all(enqueuePromises);
        }

        // Respuesta 202 rápida para liberar a Microsoft Graph
        return new NextResponse(null, { status: 202 });

    } catch (error) {
        webhookLogger.error({ error: error instanceof Error ? error.message : String(error) }, 'Error processing notification');
        return new NextResponse(null, { status: 202 });
    }
}

// Bloqueo de otros métodos
export async function PUT() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function DELETE() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
