// app/api/integrations/orquestador/gmail/deleteMessage/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getGmailCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1';

export async function POST(req: NextRequest) {
  try {
    const userId = req.headers.get('X-User-Id');
    if (!userId) return NextResponse.json({ success: false, error: 'User ID required' }, { status: 401 });

    const { messageId } = await req.json();
    if (!messageId) return NextResponse.json({ success: false, error: 'messageId required' }, { status: 400 });

    const credentials = await getGmailCredentials(userId);
    const validation = validateCredentials(credentials, ['accessToken']);
    if (!validation.valid) return NextResponse.json({ success: false, error: `Missing: ${validation.missing.join(', ')}` }, { status: 401 });

    const response = await fetch(`${GMAIL_API}/users/me/messages/${messageId}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${credentials!.accessToken}` },
    });

    if (!response.ok) {
      const data = await response.json();
      return NextResponse.json({ success: false, error: data.error?.message || 'Failed' }, { status: response.status });
    }

    return NextResponse.json({ success: true, message: 'Message permanently deleted' });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}