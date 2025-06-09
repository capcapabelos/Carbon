import { NextResponse } from 'next/server';
import { getOAuthClient } from '@/lib/integrations/gmail/getOAuthClient';

export async function GET() {
  const oAuth2Client = getOAuthClient();

  const redirectUri = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/gmail/callback`;

  const authUrl = oAuth2Client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent', // ✅ permite mostrar pantalla de permisos y evitar error interaction_required
    scope: [
      'https://www.googleapis.com/auth/gmail.send',
      'https://www.googleapis.com/auth/userinfo.email',
    ],
    redirect_uri: redirectUri,
  });

  console.log('🔗 Generating Gmail OAuth URL:');
  console.log('🧠 CLIENT_ID:', process.env.GMAIL_CLIENT_ID);
  console.log('🌐 BASE_URL:', process.env.NEXT_PUBLIC_BASE_URL);
  console.log('🌐 redirect_uri:', redirectUri);
  console.log('📤 authUrl:', authUrl);

  return NextResponse.redirect(authUrl);
}
