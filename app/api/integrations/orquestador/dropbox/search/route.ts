// app/api/integrations/orchestrator/dropbox/search/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { getUserCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const { query, path = '', max_results = 20 } = await req.json();

    if (!query) {
      return NextResponse.json({ success: false, error: 'query is required' }, { status: 400 });
    }

    const credentials = await getUserCredentials(userId, 'dropbox');
    const validation = validateCredentials(credentials, ['accessToken']);
    
    if (!validation.valid) {
      return NextResponse.json(
        { success: false, error: 'Dropbox credentials not configured' },
        { status: 401 }
      );
    }

    const response = await fetch('https://api.dropboxapi.com/2/files/search_v2', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${credentials!.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query,
        options: {
          path: path || undefined,
          max_results,
          filename_only: false,
        },
      }),
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      return NextResponse.json(
        { success: false, error: error.error_summary || `Dropbox error: ${response.status}` },
        { status: response.status }
      );
    }

    const data = await response.json();

    return NextResponse.json({
      success: true,
      data: {
        matches: data.matches.map((match: any) => ({
          type: match.metadata.metadata['.tag'],
          id: match.metadata.metadata.id,
          name: match.metadata.metadata.name,
          path: match.metadata.metadata.path_display,
          size: match.metadata.metadata.size,
        })),
        hasMore: data.has_more,
      },
    });

  } catch (error: any) {
    console.error('[Dropbox Search] Error:', error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
