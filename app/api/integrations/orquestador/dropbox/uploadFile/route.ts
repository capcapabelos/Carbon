// app/api/integrations/orchestrator/dropbox/uploadFile/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { getUserCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const { path, content, mode = 'overwrite' } = await req.json();

    if (!path || content === undefined) {
      return NextResponse.json(
        { success: false, error: 'path and content are required' },
        { status: 400 }
      );
    }

    // Obtener credenciales
    const credentials = await getUserCredentials(userId, 'dropbox');
    const validation = validateCredentials(credentials, ['accessToken']);
    
    if (!validation.valid) {
      return NextResponse.json(
        { success: false, error: 'Dropbox credentials not configured', missing: validation.missing },
        { status: 401 }
      );
    }

    // Llamar a Dropbox API
    const response = await fetch('https://content.dropboxapi.com/2/files/upload', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${credentials!.accessToken}`,
        'Content-Type': 'application/octet-stream',
        'Dropbox-API-Arg': JSON.stringify({
          path: path.startsWith('/') ? path : `/${path}`,
          mode: mode === 'overwrite' ? 'overwrite' : 'add',
          autorename: false,
          mute: false,
        }),
      },
      body: content,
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
        id: data.id,
        name: data.name,
        path: data.path_display,
        size: data.size,
        modified: data.server_modified,
      },
    });

  } catch (error: any) {
    console.error('[Dropbox Upload] Error:', error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
