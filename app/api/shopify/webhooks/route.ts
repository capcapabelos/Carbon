import { NextRequest, NextResponse } from 'next/server';
import { getShopifyWebhooksQueue } from '@/lib/queues/definitions';
import { webhookLogger } from '@/lib/logger';
import crypto from 'crypto';

// HMAC verification inline
function verifyHmac(rawBody: string, hmacHeader: string | null): boolean {
  if (!hmacHeader) return false;
  const secret = process.env.SHOPIFY_WEBHOOK_SECRET || process.env.SHOPIFY_API_SECRET || '';
  if (!secret) return false;
  const digest = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('base64');
  return crypto.timingSafeEqual(Buffer.from(digest), Buffer.from(hmacHeader));
}

export async function POST(req: NextRequest) {
  const startTime = Date.now();
  
  try {
    const hmacHeader = req.headers.get('x-shopify-hmac-sha256');
    const topic = req.headers.get('x-shopify-topic');
    const shopDomain = req.headers.get('x-shopify-shop-domain');
    const webhookId = req.headers.get('x-shopify-webhook-id');
    
    const rawBody = await req.text();

    webhookLogger.info(
      { topic, shopDomain, webhookId, bodyLength: rawBody.length },
      'Shopify webhook received'
    );

    if (!verifyHmac(rawBody, hmacHeader)) {
      webhookLogger.warn({ topic, shopDomain }, 'Invalid HMAC signature');
      return new NextResponse('Firma HMAC inválida', { status: 401 });
    }

    const body = JSON.parse(rawBody);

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
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: false,
        removeOnFail: false,
      }
    );

    const processingTime = Date.now() - startTime;
    
    webhookLogger.info(
      { jobId: job.id, topic, shopDomain, processingTime },
      'Shopify webhook enqueued'
    );

    return new NextResponse('Webhook recibido', { status: 200 });
  } catch (error) {
    const processingTime = Date.now() - startTime;
    
    webhookLogger.error(
      { error: error instanceof Error ? error.message : String(error), processingTime },
      'Error handling Shopify webhook'
    );

    return new NextResponse('Webhook received with errors', { status: 200 });
  }
}