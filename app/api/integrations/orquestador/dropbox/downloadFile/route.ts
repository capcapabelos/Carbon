// app/api/integrations/orchestrator/dropbox/downloadFile/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { getUserCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

export async function POST(req: NextRequest) {
  try {
    const userId = req.headers.get('X-User-Id');
    if (!userId) {
      return NextResponse.json({ success: false, error: 'User ID required' }, { status: 401 });
    }

    const { path } = await req.json();

    if (!path) {
      return NextResponse.json({ success: false, error: 'path is required' }, { status: 400 });
    }

    const credentials = await getUserCredentials(userId, 'dropbox');
    const validation = validateCredentials(credentials, ['accessToken']);
    
    if (!validation.valid) {
      return NextResponse.json(
        { success: false, error: 'Dropbox credentials not configured' },
        { status: 401 }
      );
    }

    const response = await fetch('https://content.dropboxapi.com/2/files/download', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${credentials!.accessToken}`,
        'Dropbox-API-Arg': JSON.stringify({ path }),
      },
    });

    if (!response.ok) {
      const error = await response.text();
      return NextResponse.json(
        { success: false, error: `Dropbox error: ${error}` },
        { status: response.status }
      );
    }

    const metadata = JSON.parse(response.headers.get('dropbox-api-result') || '{}');
    const content = await response.text();

    return NextResponse.json({
      success: true,
      data: {
        content,
        metadata: {
          id: metadata.id,
          name: metadata.name,
          path: metadata.path_display,
          size: metadata.size,
        },
      },
    });

  } catch (error: any) {
    console.error('[Dropbox Download] Error:', error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}