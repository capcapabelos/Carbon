// app/api/integrations/notion/preview/route.ts
/**
 * Notion Live Preview API
 * 
 * GET → Extracts page content DIRECTLY from Notion API
 *       Works before any sync — true Foundry behavior
 * 
 * This route exists as a SPECIFIC route so it takes priority over
 * the [...callback_path] catch-all in Next.js routing.
 * 
 * Query params:
 *   - userId (required)
 *   - resourceId (required) — Notion page/database ID
 *   - table (optional) — display name fallback
 *   - resourceType (optional) — 'page' | 'database'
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
    return NextResponse.json(
      { error: 'userId and resourceId are required' },
      { status: 400 }
    );
  }

  // Get Notion access token from api_connections
  const { data: conn, error } = await supabaseAdmin
    .from('api_connections')
    .select('access_token, workspace_id, workspace_name')
    .eq('user_id', userId)
    .eq('service_type', 'notion')
    .eq('connection_status', 'connected')
    .single();

  if (error || !conn?.access_token) {
    return NextResponse.json(
      { error: 'Notion not connected' },
      { status: 401 }
    );
  }

  try {
    const { NotionAdapter } = await import('@/lib/workers/adapters/cloud/notion-adapter');
    const adapter = new NotionAdapter();
    await adapter.connect({
      accessToken: conn.access_token,
      workspaceId: conn.workspace_id,
      workspaceName: conn.workspace_name,
    });

    const extracted = await adapter.extractPageContent(resourceId);
    adapter.disconnect();

    return NextResponse.json({
      previewType: 'content',
      title: extracted.title || tableName,
      content: extracted.content || '',
      metadata: {
        wordCount: extracted.wordCount || 0,
        lastEditedAt: extracted.metadata?.lastEditedAt,
        url: extracted.metadata?.url,
        blockCount: extracted.blockCount || 0,
        subPages: extracted.subPages?.length || 0,
        pageId: extracted.pageId,
      },
    });
  } catch (err: any) {
    console.error('[Notion Preview] Error:', err.message);
    return NextResponse.json({
      previewType: 'content',
      title: tableName,
      content: '',
      metadata: {},
      error: err.message,
    }, { status: 200 }); // 200 with error field so frontend can show message
  }
}