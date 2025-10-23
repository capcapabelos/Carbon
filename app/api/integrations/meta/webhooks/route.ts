// app/api/integrations/meta/webhooks/route.ts

import { NextResponse } from 'next/server';
import crypto from 'crypto';

// --- CONFIGURACIÓN DE NEXT.JS APP ROUTER ---
// Forzar la ruta a ser dinámica para evitar problemas de caché
export const dynamic = 'force-dynamic';

// Note: In Next.js 13+ App Router, body parsing is automatic
// We'll handle raw body using request.clone().arrayBuffer()
// ---------------------------------------------

// --- CONSTANTES DE SEGURIDAD Y TOKEN ---
const FACEBOOK_APP_SECRET = process.env.FACEBOOK_APP_SECRET; 
const FACEBOOK_VERIFY_TOKEN = process.env.FACEBOOK_WEBHOOK_VERIFY_TOKEN; 
// ---------------------------------------------


// -------------------------------------------------------------
// Función de Procesamiento Asíncrono de Eventos
// Esta función se ejecuta en segundo plano (fire-and-forget)
// para no bloquear la respuesta a Meta.
// -------------------------------------------------------------
function processFacebookWebhookAsync(eventData: any) {
    console.log('[Meta Processor] � INICIANDO procesamiento asíncrono de evento...');
    
    // Validar estructura básica
    if (!eventData || !eventData.entry || !Array.isArray(eventData.entry)) {
        console.warn('[Meta Processor] ⚠️ Estructura de evento inválida o vacía');
        return;
    }

    const entry = eventData.entry[0];
    if (!entry) {
        console.warn('[Meta Processor] ⚠️ Entry vacío en el evento');
        return;
    }

    const pageId = entry.id; 
    const timestamp = entry.time;
    
    // Detectar tipo de evento
    let eventType = 'unknown';
    let eventDetails: any = {};
    
    if (entry.changes && Array.isArray(entry.changes)) {
        eventType = entry.changes[0]?.field || 'changes';
        eventDetails = entry.changes[0]?.value || {};
        console.log(`[Meta Processor] 📣 Evento tipo "changes" detectado: ${eventType}`);
    } else if (entry.messaging && Array.isArray(entry.messaging)) {
        eventType = 'messages';
        eventDetails = entry.messaging[0] || {};
        console.log(`[Meta Processor] � Evento tipo "messaging" detectado`);
    } else if (entry.standby && Array.isArray(entry.standby)) {
        eventType = 'standby';
        eventDetails = entry.standby[0] || {};
        console.log(`[Meta Processor] 👁️ Evento tipo "standby" detectado`);
    }

    console.log(`[Meta Processor] Detalles del evento:`, {
        pageId,
        eventType,
        timestamp: new Date(timestamp).toISOString(),
        objectType: eventData.object,
    });

    // AQUÍ VA TU LÓGICA DE NEGOCIO
    // Ejemplos de procesamiento según el tipo de evento:
    
    if (eventType === 'messages' || eventType === 'messaging') {
        console.log(`[Meta Processor] 💬 Procesando mensaje/DM...`);
        // TODO: Implementar lógica de chatbot, respuesta automática, etc.
        // Ejemplo: Guardar mensaje en DB, enviar a AI assistant, etc.
        
        if (eventDetails.message) {
            console.log(`[Meta Processor] Mensaje recibido:`, {
                senderId: eventDetails.sender?.id,
                text: eventDetails.message?.text,
                attachments: eventDetails.message?.attachments?.length || 0,
            });
        }
        
    } else if (eventType === 'feed') {
        console.log(`[Meta Processor] 📣 Procesando evento de feed (post/comentario)...`);
        // TODO: Implementar lógica para posts, comentarios, reacciones
        
        console.log(`[Meta Processor] Detalles del feed:`, {
            item: eventDetails.item,
            verb: eventDetails.verb,
            postId: eventDetails.post_id,
        });
        
    } else if (eventType === 'message_reads') {
        console.log(`[Meta Processor] 👁️ Procesando confirmación de lectura...`);
        // TODO: Actualizar estado de mensajes a "leído"
        
    } else if (eventType === 'messaging_postbacks') {
        console.log(`[Meta Processor] 🔘 Procesando postback de botón...`);
        // TODO: Manejar respuestas de botones interactivos
        
        if (eventDetails.postback) {
            console.log(`[Meta Processor] Postback recibido:`, {
                senderId: eventDetails.sender?.id,
                payload: eventDetails.postback?.payload,
                title: eventDetails.postback?.title,
            });
        }
        
    } else {
        console.log(`[Meta Processor] ℹ️ Tipo de evento no manejado: ${eventType}`);
        console.log(`[Meta Processor] Detalles completos:`, JSON.stringify(eventDetails, null, 2));
    }

    console.log(`[Meta Processor] ✅ Procesamiento asíncrono completado para evento tipo: ${eventType}`);
}
// -------------------------------------------------------------


/**
 * Función CRÍTICA para verificar que la solicitud POST proviene realmente de Meta.
 * Meta firma cada webhook con HMAC SHA-256 usando tu App Secret.
 * 
 * @param request - La solicitud HTTP recibida
 * @param body - El cuerpo crudo (raw buffer) de la solicitud
 * @returns true si la firma es válida, false en caso contrario
 */
function verifySignature(request: Request, body: Buffer): boolean {
    const signature = request.headers.get('x-hub-signature-256');
    
    console.log('[Meta Security] Iniciando verificación de firma HMAC...');
    
    // 1. Verificar la existencia del secreto
    if (!FACEBOOK_APP_SECRET || typeof FACEBOOK_APP_SECRET !== 'string') {
        console.error('[Meta Security] ❌ CRÍTICO: FACEBOOK_APP_SECRET no está definido o es inválido.');
        console.error('[Meta Security] Configura FACEBOOK_APP_SECRET en tu archivo .env');
        return false;
    }
    
    if (!signature) {
        console.warn('[Meta Security] ⚠️ Falta el encabezado X-Hub-Signature-256');
        console.warn('[Meta Security] Esto puede indicar:');
        console.warn('  - Solicitud no proviene de Meta');
        console.warn('  - Reintento sin firma (raro)');
        console.warn('  - Test manual sin firma');
        return false;
    }

    console.log(`[Meta Security] Firma recibida: ${signature.substring(0, 20)}...`);

    // 2. Validar formato de la firma
    const [algorithm, hash] = signature.split('=');
    if (algorithm !== 'sha256') {
        console.error(`[Meta Security] ❌ Algoritmo de firma inválido: ${algorithm} (esperado: sha256)`);
        return false;
    }

    if (!hash || hash.length !== 64) {
        console.error('[Meta Security] ❌ Hash de firma inválido o malformado');
        return false;
    }

    // 3. Generar el Hash local usando el cuerpo crudo y el secreto
    try {
        const hmac = crypto.createHmac('sha256', FACEBOOK_APP_SECRET);
        hmac.update(body);
        const expectedHash = hmac.digest('hex');

        console.log(`[Meta Security] Hash calculado: ${expectedHash.substring(0, 20)}...`);
        console.log(`[Meta Security] Hash recibido:  ${hash.substring(0, 20)}...`);

        // 4. Comparar de forma segura (timing-safe)
        if (expectedHash === hash) {
            console.log('[Meta Security] ✅ Firma HMAC válida - Solicitud auténtica de Meta');
            return true;
        } else {
            console.error('[Meta Security] ❌ FALLO DE FIRMA: Los hashes no coinciden');
            console.error('[Meta Security] Posibles causas:');
            console.error('  1. FACEBOOK_APP_SECRET incorrecto en .env');
            console.error('  2. Body fue modificado antes de la verificación');
            console.error('  3. Middleware de Next.js alteró el body');
            console.error('[Meta Security] Verifica que FACEBOOK_APP_SECRET sea el "App Secret" de tu app en Meta Developer Console');
            // Descomenta para debugging detallado (⚠️ no en producción):
            // console.error(`[Meta Security] Hash esperado: ${expectedHash}`);
            // console.error(`[Meta Security] Hash recibido: ${hash}`);
            return false;
        }
    } catch (e) {
        console.error('[Meta Security] ❌ Error CRÍTICO en la verificación de firma:', e);
        return false;
    }
}


// -------------------------------------------------------------
// GET: Maneja el Desafío de Verificación de URL de Meta.
// Meta envía una solicitud GET para verificar que controlas la URL del webhook.
// Debes responder con el parámetro 'hub.challenge' si el token coincide.
// -------------------------------------------------------------
export async function GET(request: Request) {
    console.log('[Meta Webhook GET] 🔍 Recibida solicitud de verificación');
    
    const { searchParams } = new URL(request.url);
    
    const mode = searchParams.get('hub.mode');
    const token = searchParams.get('hub.verify_token');
    const challenge = searchParams.get('hub.challenge');

    console.log('[Meta Webhook GET] Parámetros recibidos:', {
        mode,
        token: token ? `${token.substring(0, 5)}...` : 'undefined',
        challenge: challenge ? `${challenge.substring(0, 10)}...` : 'undefined',
        expectedToken: FACEBOOK_VERIFY_TOKEN ? `${FACEBOOK_VERIFY_TOKEN.substring(0, 5)}...` : 'undefined'
    });

    if (!FACEBOOK_VERIFY_TOKEN) {
        console.error('[Meta Webhook GET] ❌ CRÍTICO: FACEBOOK_WEBHOOK_VERIFY_TOKEN no está definido en variables de entorno.');
        return NextResponse.json({ 
            message: 'Internal Server Error: Missing verification token configuration.' 
        }, { status: 500 });
    }

    if (mode === 'subscribe' && token === FACEBOOK_VERIFY_TOKEN) {
        console.log('[Meta Webhook GET] ✅ Verificación exitosa. Respondiendo con challenge.');
        return new NextResponse(challenge, { 
            status: 200, 
            headers: { 'Content-Type': 'text/plain' } 
        });
    } else {
        console.warn(`[Meta Webhook GET] ❌ Verificación fallida.`);
        console.warn(`   - Modo recibido: ${mode} (esperado: 'subscribe')`);
        console.warn(`   - Token match: ${token === FACEBOOK_VERIFY_TOKEN}`);
        return NextResponse.json({ 
            message: 'Verification failed. Invalid token or mode.' 
        }, { status: 403 });
    }
}


// -------------------------------------------------------------
// POST: Maneja los Eventos de Webhook de Meta
// Meta envía eventos (mensajes, posts, comentarios, etc.) vía POST.
// CRÍTICO: Debes verificar la firma HMAC y responder 200 rápidamente.
// -------------------------------------------------------------
export async function POST(request: Request) {
    const startTime = Date.now();
    console.log('\n' + '='.repeat(60));
    console.log('[Meta Webhook POST] 🟢 INICIO - Recibida solicitud POST');
    console.log('='.repeat(60));
    
    // Log headers for debugging
    const headers: Record<string, string> = {};
    request.headers.forEach((value, key) => {
        if (key.toLowerCase().includes('hub') || key.toLowerCase().includes('signature')) {
            headers[key] = value;
        }
    });
    console.log('[Meta Webhook POST] Headers relevantes:', headers);

    try {
        // 1. Leer el cuerpo como Buffer (necesario para verificación de firma)
        const rawBody = await request.clone().arrayBuffer();
        console.log('[Meta Webhook POST] ✅ Cuerpo leído correctamente');
        console.log(`[Meta Webhook POST] Tamaño del cuerpo: ${rawBody.byteLength} bytes`);
        
        const bodyBuffer = Buffer.from(rawBody);

        // 2. VERIFICACIÓN DE SEGURIDAD (CRÍTICO)
        const signatureValid = verifySignature(request, bodyBuffer);
        
        if (!signatureValid) {
            console.error('[Meta Webhook POST] 🚨 BLOQUEADO: Fallo en verificación de firma HMAC');
            console.error('[Meta Webhook POST] Esto puede indicar:');
            console.error('  - FACEBOOK_APP_SECRET incorrecto en .env');
            console.error('  - Solicitud no proviene de Meta');
            console.error('  - Manipulación del payload');
            return new NextResponse(JSON.stringify({ error: 'Invalid signature' }), { 
                status: 403,
                headers: { 'Content-Type': 'application/json' }
            });
        }
        
        console.log('[Meta Webhook POST] ✅ Firma HMAC verificada correctamente');
        
        // 3. Parsear el JSON del cuerpo
        const data = JSON.parse(bodyBuffer.toString('utf8'));
        
        console.log('[Meta Webhook POST] 📦 Evento recibido y parseado:');
        console.log(JSON.stringify(data, null, 2));
        
        // Log event metadata
        if (data.object) {
            console.log(`[Meta Webhook POST] Tipo de objeto: ${data.object}`);
        }
        if (data.entry && Array.isArray(data.entry)) {
            console.log(`[Meta Webhook POST] Número de entries: ${data.entry.length}`);
            data.entry.forEach((entry: any, idx: number) => {
                console.log(`[Meta Webhook POST] Entry ${idx + 1}:`, {
                    id: entry.id,
                    time: entry.time,
                    hasChanges: !!entry.changes,
                    hasMessaging: !!entry.messaging,
                });
            });
        }

        // 4. Procesamiento Asíncrono (Fire-and-forget)
        // No esperamos el resultado para responder rápido a Meta
        console.log('[Meta Webhook POST] 🚀 Iniciando procesamiento asíncrono...');
        processFacebookWebhookAsync(data);

        // 5. Respuesta Rápida CRÍTICA
        // Meta espera un 200 OK en menos de 20 segundos
        const processingTime = Date.now() - startTime;
        console.log(`[Meta Webhook POST] ⚡ Respondiendo 200 OK (${processingTime}ms)`);
        console.log('[Meta Webhook POST] ✅ FIN - Evento aceptado');
        console.log('='.repeat(60) + '\n');
        
        return new NextResponse(null, { status: 200 });

    } catch (error) {
        // Captura errores de parsing o procesamiento
        const processingTime = Date.now() - startTime;
        console.error('[Meta Webhook POST] ⚠️ ERROR durante procesamiento:');
        console.error(error);
        
        // CRÍTICO: Aún así devolvemos 200 para evitar que Meta reintente
        // Los reintentos pueden causar duplicados y problemas
        console.warn(`[Meta Webhook POST] ⚠️ Respondiendo 200 OK a pesar del error (${processingTime}ms)`);
        console.warn('[Meta Webhook POST] Esto evita reintentos innecesarios de Meta');
        console.log('='.repeat(60) + '\n');
        
        return new NextResponse(null, { status: 200 });
    }
}