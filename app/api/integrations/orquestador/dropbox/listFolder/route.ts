// app/api/integrations/orchestrator/dropbox/listFolder/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { getUserCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const { path = '', recursive = false, limit = 100 } = await req.json();

    const credentials = await getUserCredentials(userId, 'dropbox');
    const validation = validateCredentials(credentials, ['accessToken']);
    
    if (!validation.valid) {
      return NextResponse.json(
        { success: false, error: 'Dropbox credentials not configured', missing: validation.missing },
        { status: 401 }
      );
    }

    const response = await fetch('https://api.dropboxapi.com/2/files/list_folder', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${credentials!.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        path: path || '',
        recursive,
        limit,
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
        entries: data.entries.map((entry: any) => ({
          type: entry['.tag'],
          id: entry.id,
          name: entry.name,
          path: entry.path_display,
          size: entry.size,
          modified: entry.server_modified,
        })),
        hasMore: data.has_more,
        cursor: data.cursor,
      },
    });

  } catch (error: any) {
    console.error('[Dropbox List] Error:', error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
