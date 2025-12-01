// app/api/integrations/shopify/webhooks/listener/route.ts

import { NextResponse, type NextRequest } from 'next/server';
import { verifyShopifyWebhook } from '@/lib/webhooks/security/shopify/security'; 
import { getShopifyWebhooksQueue } from '@/lib/queues/definitions';
import { webhookLogger } from '@/lib/logger';
import {
    recordWebhookReceived,
    recordWebhookEnqueued,
    recordEnqueueLatency,
} from '@/lib/monitoring/metrics';

/**
 * Endpoint del Webhook Listener de Shopify.
 * Enqueues webhooks for background processing with BullMQ
 */
export async function POST(request: NextRequest) {
    const startTime = Date.now();
    
    try {
        const shopDomain = request.headers.get('x-shopify-shop-domain') || 'unknown-shop';
        const topic = request.headers.get('x-shopify-topic') || 'unknown-topic';
        const webhookId = request.headers.get('x-shopify-webhook-id') || `${Date.now()}`;
        const hmacHeader = request.headers.get('x-shopify-hmac-sha256');
        
        // 🔑 PASO CRÍTICO: Leer el cuerpo como texto (RAW BODY) para la verificación HMAC
        const bodyText = await request.text(); 

        webhookLogger.info(
            {
                topic,
                shopDomain,
                webhookId,
                bodyLength: bodyText.length,
            },
            'Shopify webhook received'
        );

        // HMAC Verification (usando el body en bruto)
        if (!verifyShopifyWebhook(request, bodyText)) {
            webhookLogger.warn(
                { topic, shopDomain, hmacHeader },
                'Invalid HMAC signature - Returning 401'
            );
            
            // Record failed webhook
            recordWebhookReceived('shopify', topic, 'failed');
            
            return new NextResponse('Invalid signature', { status: 401 });
        }

        // Record successful webhook receipt
        recordWebhookReceived('shopify', topic, 'success');

        // Solo parseamos el cuerpo DESPUÉS de la verificación
        const body = JSON.parse(bodyText);

        // Enqueue the webhook for background processing
        const queue = getShopifyWebhooksQueue();
        
        const enqueueStartTime = Date.now();
        const job = await queue.add(
            `shopify-webhook-${topic}`,
            {
                topic: topic,
                shopDomain: shopDomain,
                webhookId: webhookId,
                body,
                receivedAt: new Date().toISOString(),
                headers: {
                    hmac: hmacHeader || '',
                    shopDomain: shopDomain,
                },
            },
            {
                jobId: `shopify-${shopDomain}-${topic}-${webhookId}`,
                attempts: 3,
                backoff: {
                    type: 'exponential',
                    delay: 2000,
                },
                removeOnComplete: false, // Keep all completed jobs (for debugging)
                removeOnFail: false, // Keep all failed jobs (for debugging)
            }
        );

        const processingTime = Date.now() - startTime;
        const enqueueTime = (Date.now() - enqueueStartTime) / 1000;
        
        // Record successful enqueue
        recordWebhookEnqueued('shopify', topic);
        recordEnqueueLatency('shopify', enqueueTime);
        
        webhookLogger.info(
            {
                jobId: job.id,
                topic,
                shopDomain,
                processingTime,
            },
            'Shopify webhook enqueued'
        );

        return new NextResponse('Webhook received', { status: 200 });
    } catch (error) {
        const processingTime = Date.now() - startTime;
        
        // Record failed webhook
        const topic = request.headers.get('x-shopify-topic') || 'unknown-topic';
        recordWebhookReceived('shopify', topic, 'failed');
        
        webhookLogger.error(
            {
                error: error instanceof Error ? error.message : String(error),
                processingTime,
            },
            'Error handling Shopify webhook'
        );

        // Return 200 to prevent Shopify from retrying immediately (buena práctica si el error no es de seguridad)
        return new NextResponse('Webhook received with errors', { status: 200 });
    }
}

export async function GET() { 
    return NextResponse.json({ message: 'Method not allowed (Use POST)' }, { status: 405 }); 
}