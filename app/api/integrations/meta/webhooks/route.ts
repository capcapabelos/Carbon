// app/api/integrations/meta/webhooks/route.ts

import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { getMetaWebhooksQueue } from '@/lib/queues/definitions';
import { webhookLogger } from '@/lib/logger';
import {
  recordWebhookReceived,
  recordWebhookEnqueued,
  recordEnqueueLatency,
} from '@/lib/monitoring/metrics';

// --- CONFIGURACIÓN DE NEXT.JS APP ROUTER ---
// Forzar la ruta a ser dinámica para evitar problemas de caché
export const dynamic = 'force-dynamic';

// Opcional pero recomendado para App Router:
// Desactivar el Body Parser automático si encuentras problemas para leer el cuerpo crudo (raw body).
export const config = {
  api: {
    bodyParser: false,
  },
};
// ---------------------------------------------

// --- CONSTANTES DE SEGURIDAD Y TOKEN ---
const FACEBOOK_APP_SECRET = process.env.FACEBOOK_APP_SECRET; 
const FACEBOOK_VERIFY_TOKEN = process.env.FACEBOOK_WEBHOOK_VERIFY_TOKEN; 
// ---------------------------------------------


/**
 * Función CRÍTICA para verificar que la solicitud POST proviene realmente de Meta.
 */
function verifySignature(request: Request, body: Buffer): boolean {
    const signature = request.headers.get('x-hub-signature-256');
    
    // 1. Verificar la existencia del secreto
    if (!FACEBOOK_APP_SECRET || typeof FACEBOOK_APP_SECRET !== 'string') {
        webhookLogger.error('CRÍTICO: FACEBOOK_APP_SECRET no está definido/es inválido.');
        return false;
    }
    
    if (!signature) {
        webhookLogger.warn('Advertencia: Falta el encabezado X-Hub-Signature-256 (puede ser un reintento no seguro).');
        return false;
    }

    const [algorithm, hash] = signature.split('=');
    if (algorithm !== 'sha256') {
        webhookLogger.warn('Algoritmo de firma inválido.');
        return false;
    }

    // 2. Generar el Hash local
    try {
        const hmac = crypto.createHmac('sha256', FACEBOOK_APP_SECRET);
        hmac.update(body);
        const expectedHash = hmac.digest('hex');

        // 3. Comparar
        if (expectedHash === hash) {
            return true;
        } else {
            webhookLogger.error('❌ FALLO DE FIRMA: Hashes no coinciden. Revisa tu FACEBOOK_APP_SECRET.');
            return false;
        }
    } catch (e) {
        webhookLogger.error({ error: e }, 'Error CRÍTICO en la librería crypto');
        return false;
    }
}


// -------------------------------------------------------------
// 1. GET: Maneja el Desafío de Verificación de URL de Meta.
// -------------------------------------------------------------
export async function GET(request: Request) {
    console.log('🔔 Meta webhook GET received (URL Verification) at:', new Date().toISOString());
    
    const { searchParams } = new URL(request.url);
    
    const mode = searchParams.get('hub.mode');
    const token = searchParams.get('hub.verify_token');
    const challenge = searchParams.get('hub.challenge');
    
    console.log('GET params:', { mode, token: token?.substring(0, 5) + '...', challenge });

    if (!FACEBOOK_VERIFY_TOKEN) {
        webhookLogger.error('CRÍTICO: FACEBOOK_WEBHOOK_VERIFY_TOKEN no está definido.');
        return NextResponse.json({ message: 'Internal Server Error: Missing verification token.' }, { status: 500 });
    }

    if (mode === 'subscribe' && token === FACEBOOK_VERIFY_TOKEN) {
        console.log('✅ Meta URL verification successful');
        webhookLogger.info('✅ URL verificada exitosamente.');
        
        // Record verification success
        recordWebhookReceived('meta', 'verification', 'success');
        
        return new NextResponse(challenge, { status: 200, headers: { 'Content-Type': 'text/plain' } });
    } else {
        console.log('❌ Meta URL verification failed');
        webhookLogger.warn({ token, mode }, `❌ Verificación fallida. Token inválido o modo inválido.`);
        
        // Record verification failure
        recordWebhookReceived('meta', 'verification', 'failed');
        
        return NextResponse.json({ message: 'Verification failed. Invalid token or mode.' }, { status: 403 });
    }
}


// -------------------------------------------------------------
// 2. POST: Maneja los Eventos de Cambio (DMs, Comentarios, Leads).
// -------------------------------------------------------------
export async function POST(request: Request) {
    const requestStartTime = Date.now();
    
    console.log('🔔 Meta webhook POST received at:', new Date().toISOString());
    
    webhookLogger.info(
        {
            url: request.url,
            headers: {
                signature: request.headers.get('x-hub-signature-256'),
                contentType: request.headers.get('content-type'),
            },
        },
        'Meta webhook received'
    );

    // Necesitamos leer el cuerpo como Buffer (raw body) para verificar la firma
    const rawBody = await request.clone().arrayBuffer();
    const bodyBuffer = Buffer.from(rawBody);

    // 1. VERIFICACIÓN DE SEGURIDAD (CRÍTICO)
    if (!verifySignature(request, bodyBuffer)) {
         console.log('❌ Meta webhook REJECTED - Signature verification failed');
         webhookLogger.warn('🚨 Solicitud POST bloqueada debido a fallo en la verificación de firma.');
         
         // Record failed signature verification
         recordWebhookReceived('meta', 'unknown', 'failed');
         
         // Si la firma es inválida, respondemos 403.
         return new NextResponse(null, { status: 403 }); 
    }
    
    console.log('✅ Meta webhook signature verified');
    webhookLogger.debug('✅ Seguridad PASADA - Firma válida');
    
    try {
        // 2. Parsear el cuerpo JSON
        const data = JSON.parse(bodyBuffer.toString('utf8'));
        
        console.log('📦 Meta webhook data:', JSON.stringify(data, null, 2));
        
        webhookLogger.info(
            {
                object: data.object,
                entryCount: data.entry?.length || 0,
            },
            'Meta webhook data parsed'
        );

        // 3. ENQUEUE EVENT FOR BACKGROUND PROCESSING
        const queue = getMetaWebhooksQueue();
        
        const firstEntry = data.entry?.[0];
        const pageId = firstEntry?.id || 'unknown';
        const eventType = firstEntry?.changes
            ? firstEntry.changes[0]?.field
            : firstEntry?.messaging
            ? 'messaging'
            : 'unknown';
        
        // Record successful webhook receipt
        recordWebhookReceived('meta', eventType, 'success');
        
        const enqueueStartTime = Date.now();
        const job = await queue.add(
            `meta-webhook-${eventType}`,
            {
                object: data.object,
                entry: data.entry || [],
                receivedAt: new Date().toISOString(),
                headers: {
                    signature: request.headers.get('x-hub-signature-256') || '',
                },
            },
            {
                jobId: `meta-${pageId}-${eventType}-${Date.now()}`,
                attempts: 4,
                backoff: {
                    type: 'exponential',
                    delay: 2000,
                },
                removeOnComplete: false, // Keep completed jobs for debugging
                removeOnFail: false, // Keep failed jobs for debugging
            }
        );
        
        // Record enqueue latency
        const enqueueLatency = Date.now() - enqueueStartTime;
        recordEnqueueLatency('meta', enqueueLatency);
        
        // Record successful enqueue
        recordWebhookEnqueued('meta', eventType);

        console.log('✅ Meta webhook enqueued:', job.id, 'Event:', eventType);
        webhookLogger.info(
            {
                jobId: job.id,
                pageId,
                eventType,
                enqueueLatency,
            },
            'Meta webhook enqueued'
        );

        // 4. Respuesta Rápida CRÍTICA
        // Devolver 200 OK inmediatamente para evitar reintentos de Meta.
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
            'Error handling Meta webhook'
        );
        
        // CRÍTICO: Siempre devolver 200 para evitar loops de reintento.
        return new NextResponse(null, { status: 200 });
    }
}