// app/api/integrations/orquestador/gmail/listMessages/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getGmailCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1';

export async function POST(req: NextRequest) {
  try {
    const userId = req.headers.get('X-User-Id');
    if (!userId) return NextResponse.json({ success: false, error: 'User ID required' }, { status: 401 });

    const { maxResults, query, labelIds, includeSpamTrash } = await req.json();

    const credentials = await getGmailCredentials(userId);
    const validation = validateCredentials(credentials, ['accessToken']);
    if (!validation.valid) return NextResponse.json({ success: false, error: `Missing: ${validation.missing.join(', ')}` }, { status: 401 });

    const url = new URL(`${GMAIL_API}/users/me/messages`);
    if (maxResults) url.searchParams.set('maxResults', String(maxResults));
    if (query) url.searchParams.set('q', query);
    if (labelIds) labelIds.forEach((l: string) => url.searchParams.append('labelIds', l));
    if (includeSpamTrash) url.searchParams.set('includeSpamTrash', 'true');

    const response = await fetch(url.toString(), { headers: { 'Authorization': `Bearer ${credentials!.accessToken}` } });
    const data = await response.json();

    if (!response.ok) return NextResponse.json({ success: false, error: data.error?.message || 'Failed' }, { status: response.status });

    return NextResponse.json({ success: true, data: data.messages || [], nextPageToken: data.nextPageToken, count: data.messages?.length || 0 });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}