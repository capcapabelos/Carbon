// app/api/integrations/orquestador/gmail/reply/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getGmailCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1';

function buildMimeMessage(to: string, subject: string, body: string, isHtml?: boolean): string {
  let message = `To: ${to}\r\nSubject: ${subject}\r\n`;
  message += `Content-Type: ${isHtml ? 'text/html' : 'text/plain'}; charset=utf-8\r\n\r\n${body}`;
  return Buffer.from(message).toString('base64url');
}

export async function POST(req: NextRequest) {
  try {
    const userId = req.headers.get('X-User-Id');
    if (!userId) return NextResponse.json({ success: false, error: 'User ID required' }, { status: 401 });

    const { threadId, to, subject, body, isHtml } = await req.json();
    if (!threadId || !to || !body) return NextResponse.json({ success: false, error: 'threadId, to and body required' }, { status: 400 });

    const credentials = await getGmailCredentials(userId);
    const validation = validateCredentials(credentials, ['accessToken']);
    if (!validation.valid) return NextResponse.json({ success: false, error: `Missing: ${validation.missing.join(', ')}` }, { status: 401 });

    const replySubject = subject?.startsWith('Re:') ? subject : `Re: ${subject || ''}`;
    const raw = buildMimeMessage(to, replySubject, body, isHtml);

    const response = await fetch(`${GMAIL_API}/users/me/messages/send`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${credentials!.accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw, threadId }),
    });
    const data = await response.json();

    if (!response.ok) return NextResponse.json({ success: false, error: data.error?.message || 'Failed' }, { status: response.status });

    return NextResponse.json({ success: true, data: { messageId: data.id, threadId: data.threadId }, message: 'Reply sent' });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}