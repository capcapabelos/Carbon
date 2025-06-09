import { NextRequest, NextResponse } from 'next/server';
import { getOAuthClient } from '@/lib/integrations/gmail/getOAuthClient';
import { insertOrUpdateToken } from '@/lib/integrations/gmail/tokens';

// ✅ GET: redirección desde Google → redirige al frontend propagando `code` y `state`
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state'); // ✅ Recuperamos el userId
  const base = process.env.NEXT_PUBLIC_BASE_URL;

  console.log('🔁 Gmail callback GET recibido');
  console.log('🔍 code recibido en URL:', code);
  console.log('📦 state (userId):', state);

  if (!code || !state) {
    console.warn('⚠️ Faltan parámetros: code o state');
    return NextResponse.redirect(`${base}/dashboard/integraciones?error=missing_code_or_state`);
  }

  // ✅ Redirigimos al frontend con ambos valores
  return NextResponse.redirect(`${base}/dashboard/integraciones?code=${code}&state=${state}`);
}

// ✅ POST: el frontend manda el `code` y `userId` para intercambiarlo por tokens
export async function POST(req: NextRequest) {
  try {
    const { userId, code } = await req.json();

    console.log('📥 Callback POST recibido con:');
    console.log('👤 userId:', userId);
    console.log('🔐 code:', code);

    if (!userId || !code) {
      console.error('❌ Faltan userId o code en el body del request');
      return NextResponse.json({ error: 'Missing userId or code' }, { status: 400 });
    }

    const oAuth2Client = getOAuthClient();

    console.log('🚧 Intentando getToken con código directo (sin redirect_uri en el objeto)...');
    const { tokens } = await oAuth2Client.getToken(code);

    console.log('✅ Token obtenido correctamente de Google:', tokens);

    await insertOrUpdateToken({
      userId,
      provider: 'gmail',
      accessToken: tokens.access_token!,
      refreshToken: tokens.refresh_token!,
      expiresAt: tokens.expiry_date ?? Date.now(),
    });

    console.log('💾 Tokens guardados correctamente en Neon para userId:', userId);

    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error('❌ Error al intercambiar token:', err?.response?.data || err.message || err);
    return NextResponse.json({ error: 'Token exchange failed' }, { status: 500 });
  }
}
