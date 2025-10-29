// app/api/integrations/shopify/webhooks/listener/route.ts

import { NextResponse, type NextRequest } from 'next/server';
import { verifyShopifyWebhook } from '@/lib/webhooks/security/shopify/security'; 
import { getShopifyWebhooksQueue } from '@/lib/queues/definitions';
import { webhookLogger } from '@/lib/logger';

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
        
        // Read body as text for HMAC verification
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

        // HMAC Verification
        if (!verifyShopifyWebhook(request, bodyText)) {
            webhookLogger.warn(
                { topic, shopDomain },
                'Invalid HMAC signature'
            );
            return new NextResponse('Invalid signature', { status: 401 });
        }

        const body = JSON.parse(bodyText);

        // Enqueue the webhook for background processing
        const queue = getShopifyWebhooksQueue();
        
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
                removeOnComplete: {
                    age: 3600, // Keep completed jobs for 1 hour
                    count: 100, // Keep last 100 completed jobs
                },
                removeOnFail: {
                    age: 86400, // Keep failed jobs for 24 hours
                    count: 1000,
                },
            }
        );

        const processingTime = Date.now() - startTime;
        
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
        
        webhookLogger.error(
            {
                error: error instanceof Error ? error.message : String(error),
                processingTime,
            },
            'Error handling Shopify webhook'
        );

        // Return 200 to prevent Shopify from retrying immediately
        return new NextResponse('Webhook received with errors', { status: 200 });
    }
}

export async function GET() { 
    return NextResponse.json({ message: 'Method not allowed (Use POST)' }, { status: 405 }); 
}