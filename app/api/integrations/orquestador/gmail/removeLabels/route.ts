// app/api/integrations/orquestador/gmail/removeLabels/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getGmailCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1';

export async function POST(req: NextRequest) {
  try {
    const userId = req.headers.get('X-User-Id');
    if (!userId) return NextResponse.json({ success: false, error: 'User ID required' }, { status: 401 });

    const { messageId, labelIds } = await req.json();
    if (!messageId || !labelIds || labelIds.length === 0) return NextResponse.json({ success: false, error: 'messageId and labelIds required' }, { status: 400 });

    const credentials = await getGmailCredentials(userId);
    const validation = validateCredentials(credentials, ['accessToken']);
    if (!validation.valid) return NextResponse.json({ success: false, error: `Missing: ${validation.missing.join(', ')}` }, { status: 401 });

    const response = await fetch(`${GMAIL_API}/users/me/messages/${messageId}/modify`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${credentials!.accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ removeLabelIds: labelIds }),
    });
    const data = await response.json();

    if (!response.ok) return NextResponse.json({ success: false, error: data.error?.message || 'Failed' }, { status: response.status });

    return NextResponse.json({ success: true, data, message: `Removed ${labelIds.length} label(s)` });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}