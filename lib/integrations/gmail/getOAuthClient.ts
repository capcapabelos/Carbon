import { google } from 'googleapis';

export const getOAuthClient = () => {
  const clientId = process.env.GMAIL_CLIENT_ID!;
  const clientSecret = process.env.GMAIL_CLIENT_SECRET!;
  const redirectUri = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/gmail/callback`;

  console.log('🧠 getOAuthClient()');
  console.log('🔑 GMAIL_CLIENT_ID:', clientId);
  console.log('🔐 GMAIL_CLIENT_SECRET:', clientSecret ? '[REDACTED]' : '❌ No definido');
  console.log('🌐 redirectUri:', redirectUri);

  return new google.auth.OAuth2({
    clientId,
    clientSecret,
    redirectUri,
  });
};
