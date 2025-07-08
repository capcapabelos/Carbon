// app/api/integrations/instagram/callback/route.ts (¡IMPORTANTE: asegúrate de que la ruta sea correcta para Instagram!)
import { NextResponse } from 'next/server';
import { query } from '@/lib/db';

export async function GET(request: Request) {
  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL;
  const { searchParams } = new URL(request.url);

  // --- LÓGICA PARA LA VERIFICACIÓN DEL WEBHOOK (NUEVO CÓDIGO) ---
  const hubMode = searchParams.get('hub.mode');
  const hubChallenge = searchParams.get('hub.challenge');
  const hubVerifyToken = searchParams.get('hub.verify_token');

  if (hubMode && hubVerifyToken) {
    // Es una solicitud de verificación de webhook
    const VERIFY_TOKEN = 'HolA@12345'; // ¡Este debe ser EXACTAMENTE el que pusiste en Meta!

    if (hubMode === 'subscribe' && hubVerifyToken === VERIFY_TOKEN) {
      // Webhook verificado correctamente
      console.log('Webhook de Instagram verificado con éxito!');
      return new NextResponse(hubChallenge, { status: 200 }); // Responder solo con el challenge
    } else {
      // Token de verificación o modo incorrecto
      console.error('Fallo en la verificación del webhook de Instagram: Token o modo incorrecto.');
      return new NextResponse('Verification token mismatch or incorrect mode', { status: 403 });
    }
  }
  // --- FIN LÓGICA PARA LA VERIFICACIÓN DEL WEBHOOK ---


  // --- LÓGICA PARA EL CALLBACK DE AUTENTICACIÓN OAuth (TU CÓDIGO EXISTENTE) ---
  const code = searchParams.get('code');
  const state = searchParams.get('state'); // user_id

  try {
    if (!code || !state) {
      // Si no es una solicitud de verificación de webhook y faltan parámetros de OAuth, es un error.
      throw new Error('Invalid callback parameters for OAuth');
    }

    // 1️⃣ Intercambia code por access_token
    const tokenResponse = await fetch(`https://graph.facebook.com/v12.0/oauth/access_token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        client_id: process.env.FACEBOOK_APP_ID,
        client_secret: process.env.FACEBOOK_APP_SECRET,
        redirect_uri: process.env.INSTAGRAM_REDIRECT_URI, // Asegúrate de que esta variable de entorno sea correcta
        code,
      }),
    });

    const tokenData = await tokenResponse.json();
    const { access_token } = tokenData;

    if (!access_token) {
      throw new Error(`Failed to get access_token: ${JSON.stringify(tokenData)}`);
    }

    // 2️⃣ Guarda solo el token
    await query(
      `INSERT INTO api_connections
         (user_id, service_type, connection_status, access_token, last_used_at)
         VALUES ($1, 'instagram', 'connected', $2, NOW())
         ON CONFLICT (user_id, service_type)
         DO UPDATE SET
           access_token = EXCLUDED.access_token,
           connection_status = EXCLUDED.connection_status,
           last_used_at = NOW()`,
      [state, access_token]
    );

    const redirectUrl = new URL('/dashboard/settings', baseUrl);
    redirectUrl.searchParams.set('instagram_connected', 'true');
    redirectUrl.searchParams.set('tab', 'connections');

    return NextResponse.redirect(redirectUrl.toString());

  } catch (error) {
    console.error('Instagram callback error:', error);

    const redirectUrl = new URL('/dashboard/settings', baseUrl);
    redirectUrl.searchParams.set('instagram_connected', 'false');
    redirectUrl.searchParams.set('tab', 'connections');
    redirectUrl.searchParams.set('error', 'instagram_connection_failed');

    return NextResponse.redirect(redirectUrl.toString());
  }
}

// Tus funciones POST, PUT, DELETE existentes
export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function PUT() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function DELETE() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}