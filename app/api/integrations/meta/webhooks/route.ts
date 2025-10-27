// app/api/integrations/meta/webhooks/route.ts

import { NextResponse } from 'next/server';
import crypto from 'crypto';

// --- CONFIGURACIÓN DE NEXT.JS APP ROUTER ---
export const dynamic = 'force-dynamic';

export const config = {
  api: {
    bodyParser: false,
  },
};

// --- CONSTANTES DE SEGURIDAD Y TOKEN ---
const FACEBOOK_APP_SECRET = process.env.FACEBOOK_APP_SECRET;
const FACEBOOK_VERIFY_TOKEN = process.env.FACEBOOK_WEBHOOK_VERIFY_TOKEN;

// -------------------------------------------------------------
// Función de procesamiento asíncrono
// -------------------------------------------------------------
function processFacebookWebhookAsync(eventData: any) {
  const entry = eventData.entry ? eventData.entry[0] : null;
  if (!entry) return;

  const pageId = entry.id;
  const eventType = entry.changes ? entry.changes[0]?.field :
                    entry.messaging ? 'messages' :
                    'N/A';

  console.log(`[Facebook Processor] 🚀 INICIANDO Procesamiento Asíncrono: Tipo ${eventType} para Page ID: ${pageId}`);

  if (eventType === 'messages') {
    console.log(`💬 Nuevo Mensaje/DM. Disparando flujo de respuesta de Chatbot...`);
  } else if (eventType === 'feed') {
    console.log(`📣 Evento de Feed/Publicación detectado.`);
  } else {
    console.log(`ℹ️ Evento de tipo ${eventType} recibido.`);
  }
}

// -------------------------------------------------------------
// Verificación de firma
// -------------------------------------------------------------
function verifySignature(request: Request, body: Buffer): boolean {
  const signature = request.headers.get('x-hub-signature-256');

  if (!FACEBOOK_APP_SECRET) {
    console.error('[Meta Security] CRÍTICO: FACEBOOK_APP_SECRET no definido.');
    return false;
  }

  if (!signature) {
    console.warn('[Meta Security] Falta el encabezado X-Hub-Signature-256.');
    return false;
  }

  const [algorithm, hash] = signature.split('=');
  if (algorithm !== 'sha256') {
    console.warn('[Meta Security] Algoritmo de firma inválido.');
    return false;
  }

  try {
    const hmac = crypto.createHmac('sha256', FACEBOOK_APP_SECRET);
    hmac.update(body);
    const expectedHash = hmac.digest('hex');

    if (expectedHash === hash) return true;

    console.error(`[Meta Security] ❌ FALLO DE FIRMA: Hashes no coinciden.`);
    console.error(`Local: ${expectedHash}, Recibido: ${hash}`);
    return false;

  } catch (e) {
    console.error('[Meta Security] Error en crypto:', e);
    return false;
  }
}

// -------------------------------------------------------------
// GET: Verificación de URL
// -------------------------------------------------------------
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);

  const mode = searchParams.get('hub.mode');
  const token = searchParams.get('hub.verify_token');
  const challenge = searchParams.get('hub.challenge');

  console.log('[Meta Webhook] GET recibido', { mode, token, challenge });

  if (!FACEBOOK_VERIFY_TOKEN) {
    console.error('[Meta Webhook] CRÍTICO: FACEBOOK_WEBHOOK_VERIFY_TOKEN no definido.');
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
// POST: Procesamiento de eventos
// -------------------------------------------------------------
export async function POST(request: Request) {
  console.log('--- 🟢 INICIANDO POST ---');

  // Log headers
  console.log('Headers:', Object.fromEntries(request.headers.entries()));

  // Leer cuerpo crudo
  const rawBody = await request.clone().arrayBuffer();
  const bodyBuffer = Buffer.from(rawBody);

  console.log('Body length:', bodyBuffer.length);

  // Verificar firma
  if (!verifySignature(request, bodyBuffer)) {
    console.warn("🚨 Firma inválida. POST bloqueado.");
    return new NextResponse(null, { status: 403 });
  }

  console.log('--- ✅ Seguridad PASADA ---');

  try {
    const data = JSON.parse(bodyBuffer.toString('utf8'));
    console.log('[Meta Webhook] ✅ Evento Verificado Recibido:', JSON.stringify(data, null, 2));

    processFacebookWebhookAsync(data);

    return new NextResponse(null, { status: 200 });
  } catch (error) {
    console.error('[Meta Webhook] ⚠️ Error al procesar evento:', error);
    return new NextResponse(null, { status: 200 });
  }
}
