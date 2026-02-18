// app/api/integrations/drive/preview/route.ts
/**
 * Google Drive Live Preview API
 * 
 * GET → Extracts file content DIRECTLY from Drive API
 *       Works before any sync — Foundry behavior
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

export async function GET(request: NextRequest) {
  const userId = request.nextUrl.searchParams.get('userId');
  const resourceId = request.nextUrl.searchParams.get('resourceId');
  const tableName = request.nextUrl.searchParams.get('table') || 'Untitled';

  if (!userId || !resourceId) {
    return NextResponse.json({ error: 'userId and resourceId are required' }, { status: 400 });
  }

  const { data: conn, error } = await supabaseAdmin
    .from('api_connections')
    .select('access_token, refresh_token, expires_at')
    .eq('user_id', userId)
    .eq('service_type', 'drive')
    .eq('connection_status', 'connected')
    .single();

  if (error || !conn?.access_token) {
    return NextResponse.json({ error: 'Drive not connected' }, { status: 401 });
  }

  try {
    const { DriveAdapter } = await import('@/lib/workers/adapters/cloud/drive-adapter');
    const adapter = new DriveAdapter();
    await adapter.connect({
      accessToken: conn.access_token,
      refreshToken: conn.refresh_token || undefined,
      expiresAt: conn.expires_at || undefined,
      clientId: process.env.GOOGLE_DRIVE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_DRIVE_CLIENT_SECRET,
    });

    // Get file metadata first
    const metaResp = await fetch(
      `https://www.googleapis.com/drive/v3/files/${resourceId}?fields=name,mimeType,size,modifiedTime,webViewLink`,
      { headers: { Authorization: `Bearer ${conn.access_token}` } }
    );

    let metadata: Record<string, any> = {};
    let fileName = tableName;
    let mimeType = '';

    if (metaResp.ok) {
      const meta = await metaResp.json();
      fileName = meta.name || tableName;
      mimeType = meta.mimeType || '';
      metadata = {
        size: meta.size ? parseInt(meta.size) : null,
        modifiedTime: meta.modifiedTime,
        webViewLink: meta.webViewLink,
        mimeType,
        url: meta.webViewLink,
      };
    }

    // Extract content
    const extracted = await adapter.extractFileContent(resourceId, mimeType, fileName);
    adapter.disconnect();

    return NextResponse.json({
      previewType: 'content',
      title: fileName,
      content: extracted?.content || '',
      metadata: {
        ...metadata,
        wordCount: extracted?.wordCount || 0,
      },
    });
  } catch (err: any) {
    console.error('[Drive Preview] Error:', err.message);
    return NextResponse.json({
      previewType: 'content',
      title: tableName,
      content: '',
      metadata: {},
      error: err.message,
    }, { status: 200 });
  }
}