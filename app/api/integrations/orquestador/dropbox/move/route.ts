// app/api/integrations/orchestrator/dropbox/move/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { getUserCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const { from_path, to_path } = await req.json();

    if (!from_path || !to_path) {
      return NextResponse.json(
        { success: false, error: 'from_path and to_path are required' },
        { status: 400 }
      );
    }

    const credentials = await getUserCredentials(userId, 'dropbox');
    const validation = validateCredentials(credentials, ['accessToken']);
    
    if (!validation.valid) {
      return NextResponse.json(
        { success: false, error: 'Dropbox credentials not configured' },
        { status: 401 }
      );
    }

    const response = await fetch('https://api.dropboxapi.com/2/files/move_v2', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${credentials!.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from_path,
        to_path,
        autorename: false,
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
        id: data.metadata.id,
        name: data.metadata.name,
        from: from_path,
        to: data.metadata.path_display,
      },
    });

  } catch (error: any) {
    console.error('[Dropbox Move] Error:', error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
