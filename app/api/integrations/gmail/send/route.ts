export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { google } from 'googleapis';
import { sql } from '@vercel/postgres';
import { getOAuthClient } from '@/lib/integrations/gmail/getOAuthClient';

export async function POST(req: NextRequest) {
  const { userId, to, subject, message } = await req.json();
  console.log('📨 Sending email. userId:', userId);

  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!to || !subject || !message) {
    return NextResponse.json({ error: 'Missing fields' }, { status: 400 });
  }

  const { rows } = await sql`
    SELECT * FROM user_integrations
    WHERE user_id = ${userId} AND provider = 'gmail'
    LIMIT 1;
  `;

  if (rows.length === 0) {
    console.warn('⚠️ Gmail not connected for user:', userId);
    return NextResponse.json({ error: 'Gmail not connected' }, { status: 403 });
  }

  const { access_token, refresh_token } = rows[0];

  const oAuth2Client = getOAuthClient();
  oAuth2Client.setCredentials({ access_token, refresh_token });

  const gmail = google.gmail({ version: 'v1', auth: oAuth2Client });

  const rawMessage = [
    `To: ${to}`,
    'Subject: ' + subject,
    'Content-Type: text/plain; charset="UTF-8"',
    '',
    message,
  ].join('\n');

  const encodedMessage = Buffer.from(rawMessage)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

  try {
    await gmail.users.messages.send({
      userId: 'me',
      requestBody: { raw: encodedMessage },
    });

    console.log('✅ Email sent to:', to);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('❌ Gmail send error:', error);
    return NextResponse.json({ error: 'Failed to send email' }, { status: 500 });
  }
}
