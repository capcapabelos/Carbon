import { NextRequest, NextResponse } from 'next/server';
import { verifyHmac } from '@/lib/shopify/verify-hmac';
import { getShopifyWebhooksQueue } from '@/lib/queues/definitions';
import { webhookLogger } from '@/lib/logger';

export async function POST(req: NextRequest) {
  const startTime = Date.now();
  
  try {
    const hmacHeader = req.headers.get('x-shopify-hmac-sha256');
    const topic = req.headers.get('x-shopify-topic');
    const shopDomain = req.headers.get('x-shopify-shop-domain');
    const webhookId = req.headers.get('x-shopify-webhook-id');
    
    const rawBody = await req.text();

    webhookLogger.info(
      {
        topic,
        shopDomain,
        webhookId,
        bodyLength: rawBody.length,
      },
      'Shopify webhook received'
    );

    // Verificación HMAC
    const isValid = verifyHmac({ rawBody, hmacHeader });
    if (!isValid) {
      webhookLogger.warn(
        { topic, shopDomain },
        'Invalid HMAC signature'
      );
      return new NextResponse('Firma HMAC inválida', { status: 401 });
    }

    const body = JSON.parse(rawBody);

    // Enqueue the webhook for background processing
    const queue = getShopifyWebhooksQueue();
    
    const job = await queue.add(
      `shopify-webhook-${topic}`,
      {
        topic: topic || 'unknown',
        shopDomain: shopDomain || 'unknown',
        webhookId: webhookId || body.id || `${Date.now()}`,
        body,
        receivedAt: new Date().toISOString(),
        headers: {
          hmac: hmacHeader || '',
          shopDomain: shopDomain || '',
        },
      },
      {
        jobId: `shopify-${shopDomain}-${topic}-${webhookId || body.id}`,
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

    return new NextResponse('Webhook recibido', { status: 200 });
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
    // The error will be logged and can be investigated
    return new NextResponse('Webhook received with errors', { status: 200 });
  }
}

