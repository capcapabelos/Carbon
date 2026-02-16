// app/api/integrations/orquestador/gmail/getMessage/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getGmailCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1';

export async function POST(req: NextRequest) {
  try {
    const userId = req.headers.get('X-User-Id');
    if (!userId) return NextResponse.json({ success: false, error: 'User ID required' }, { status: 401 });

    const { messageId, format } = await req.json();
    if (!messageId) return NextResponse.json({ success: false, error: 'messageId required' }, { status: 400 });

    const credentials = await getGmailCredentials(userId);
    const validation = validateCredentials(credentials, ['accessToken']);
    if (!validation.valid) return NextResponse.json({ success: false, error: `Missing: ${validation.missing.join(', ')}` }, { status: 401 });

    const url = new URL(`${GMAIL_API}/users/me/messages/${messageId}`);
    if (format) url.searchParams.set('format', format);

    const response = await fetch(url.toString(), { headers: { 'Authorization': `Bearer ${credentials!.accessToken}` } });
    const data = await response.json();

    if (!response.ok) return NextResponse.json({ success: false, error: data.error?.message || 'Not found' }, { status: response.status });

    const parsedHeaders: Record<string, string> = {};
    if (data.payload?.headers) {
      for (const h of data.payload.headers) parsedHeaders[h.name.toLowerCase()] = h.value;
    }

    return NextResponse.json({ success: true, data: { ...data, parsedHeaders } });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}