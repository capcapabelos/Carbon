// app/api/integrations/meta/webhooks/route.ts

import { NextResponse } from 'next/server';
import crypto from 'crypto';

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


// -------------------------------------------------------------
// Función Placeholder para el procesamiento en segundo plano
// -------------------------------------------------------------
function processFacebookWebhookAsync(eventData: any) {
    // 🚨 Aquí va tu lógica de alto valor (debe ejecutarse sin 'await')
    
    const entry = eventData.entry ? eventData.entry[0] : null;
    if (!entry) return;

    const pageId = entry.id; 
    const eventType = entry.changes ? entry.changes[0]?.field : 
                      entry.messaging ? 'messages' : 
                      'N/A';

    console.log(`[Facebook Processor] 🚀 INICIANDO Procesamiento Asíncrono: Tipo ${eventType} para Page ID: ${pageId}`);

    // EJEMPLO DE ORQUESTACIÓN
    if (eventType === 'messages') {
        console.log(`💬 Nuevo Mensaje/DM. Disparando flujo de respuesta de Chatbot...`);
    } else if (eventType === 'feed') {
        console.log(`📣 Evento de Feed/Publicación detectado.`);
    }
}
// -------------------------------------------------------------


/**
 * Función CRÍTICA para verificar que la solicitud POST proviene realmente de Meta.
 */
function verifySignature(request: Request, body: Buffer): boolean {
    const signature = request.headers.get('x-hub-signature-256');
    
    // 1. Verificar la existencia del secreto
    if (!FACEBOOK_APP_SECRET || typeof FACEBOOK_APP_SECRET !== 'string') {
        console.error('[Meta Security] CRÍTICO: FACEBOOK_APP_SECRET no está definido/es inválido.');
        return false;
    }
    
    if (!signature) {
        console.warn('[Meta Security] Advertencia: Falta el encabezado X-Hub-Signature-256 (puede ser un reintento no seguro).');
        return false;
    }

    const [algorithm, hash] = signature.split('=');
    if (algorithm !== 'sha256') {
        console.warn('[Meta Security] Algoritmo de firma inválido.');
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
            console.error(`[Meta Security] ❌ FALLO DE FIRMA: Hashes no coinciden. Revisa tu FACEBOOK_APP_SECRET.`);
            // console.error(`Local: ${expectedHash}. Recibido: ${hash}.`); // Descomentar para debug detallado
            return false;
        }
    } catch (e) {
        console.error('[Meta Security] Error CRÍTICO en la librería crypto:', e);
        return false;
    }
}


// -------------------------------------------------------------
// 1. GET: Maneja el Desafío de Verificación de URL de Meta.
// -------------------------------------------------------------
export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    
    const mode = searchParams.get('hub.mode');
    const token = searchParams.get('hub.verify_token');
    const challenge = searchParams.get('hub.challenge');

    if (!FACEBOOK_VERIFY_TOKEN) {
        console.error('[Facebook Webhook] CRÍTICO: FACEBOOK_WEBHOOK_VERIFY_TOKEN no está definido.');
        return NextResponse.json({ message: 'Internal Server Error: Missing verification token.' }, { status: 500 });
    }

    if (mode === 'subscribe' && token === FACEBOOK_VERIFY_TOKEN) {
        console.log('[Facebook Webhook] ✅ URL verificada exitosamente.');
        return new NextResponse(challenge, { status: 200, headers: { 'Content-Type': 'text/plain' } });
    } else {
        console.warn(`[Facebook Webhook] ❌ Verificación fallida. Token ${token} vs ${FACEBOOK_VERIFY_TOKEN} o modo inválido: ${mode}`);
        return NextResponse.json({ message: 'Verification failed. Invalid token or mode.' }, { status: 403 });
    }
}


// -------------------------------------------------------------
// 2. POST: Maneja los Eventos de Cambio (DMs, Comentarios, Leads).
// -------------------------------------------------------------
export async function POST(request: Request) {
    // 🚨 LOG 1: ¿Se está ejecutando la función?
    console.log("--- 🟢 INICIANDO PROCESAMIENTO POST (Paso 1: Inicio) ---"); 

    // Necesitamos leer el cuerpo como Buffer (raw body) para verificar la firma
    const rawBody = await request.clone().arrayBuffer();
    
    // 🚨 LOG 2: ¿Se pudo leer el cuerpo?
    console.log("--- 🟢 PROCESAMIENTO POST (Paso 2: Cuerpo leído) ---"); 
    
    const bodyBuffer = Buffer.from(rawBody);

    // 1. VERIFICACIÓN DE SEGURIDAD (CRÍTICO)
    if (!verifySignature(request, bodyBuffer)) {
         console.warn("🚨 Solicitud POST bloqueada debido a fallo en la verificación de firma.");
         // Si la firma es inválida, respondemos 403 o 400.
         return new NextResponse(null, { status: 403 }); 
    }
    
    // 🚨 LOG 3: ¿Se pasó la seguridad?
    console.log("--- ✅ PROCESAMIENTO POST (Paso 3: Seguridad PASADA) ---"); 
    
    try {
        // 2. Parsear el cuerpo JSON
        const data = JSON.parse(bodyBuffer.toString('utf8'));
        
        console.log('[Meta Webhook] ✅ Evento Verificado Recibido (Cuerpo):', JSON.stringify(data, null, 2));

        // 3. Procesamiento Asíncrono (Fire-and-forget)
        processFacebookWebhookAsync(data);

        // 4. Respuesta Rápida CRÍTICA
        // Devolver 200 OK inmediatamente para evitar reintentos de Meta.
        return new NextResponse(null, { status: 200 });

    } catch (error) {
        // Esto captura errores de JSON.parse o de processFacebookWebhookAsync
        console.error('[Meta Webhook] ⚠️ Error al procesar el evento (respondiendo 200 de todos modos):', error);
        // CRÍTICO: Siempre devolver 200 para evitar loops de reintento.
        return new NextResponse(null, { status: 200 });
    }
}