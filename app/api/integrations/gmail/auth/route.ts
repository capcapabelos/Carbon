import { NextResponse, NextRequest } from 'next/server';
import { getOAuthClient } from '@/lib/integrations/gmail/getOAuthClient';

export async function GET(req: NextRequest) {
  const oAuth2Client = getOAuthClient();

  const redirectUri = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/gmail/callback`;

  // ✅ Extrae el parámetro state desde la URL que te pasó el frontend
  const { searchParams } = new URL(req.url);
  const state = searchParams.get('state') || '';

  const authUrl = oAuth2Client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: [
      'https://www.googleapis.com/auth/gmail.send',
      'https://www.googleapis.com/auth/userinfo.email',
    ],
    redirect_uri: redirectUri,
    state, // ✅ Pásalo a Google para recuperarlo luego
  });

  console.log('🔗 Generating Gmail OAuth URL:');
  console.log('🧠 CLIENT_ID:', process.env.GMAIL_CLIENT_ID);
  console.log('🌐 BASE_URL:', process.env.NEXT_PUBLIC_BASE_URL);
  console.log('🌐 redirect_uri:', redirectUri);
  console.log('📦 state:', state);
  console.log('📤 authUrl:', authUrl);

  return NextResponse.redirect(authUrl);
}
