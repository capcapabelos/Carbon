// app/api/integrations/orquestador/youtube/createPlaylist/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { getYouTubeCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
const YOUTUBE_API = 'https://www.googleapis.com/youtube/v3';

export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const creds = await getYouTubeCredentials(userId);
    if (!creds?.accessToken) {
      return NextResponse.json({ success: false, error: 'YouTube credentials not configured' }, { status: 401 });
    }

    const body = await req.json();
    const { title, description = '', privacyStatus = 'private', tags = [] } = body;

    if (!title) {
      return NextResponse.json({ success: false, error: 'title is required' }, { status: 400 });
    }

    const url = new URL(`${YOUTUBE_API}/playlists`);
    url.searchParams.set('part', 'snippet,status');

    const response = await fetch(url.toString(), {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${creds.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        snippet: { title, description, tags },
        status: { privacyStatus },
      }),
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      return NextResponse.json({ success: false, error: error.error?.message || `API error: ${response.status}` }, { status: response.status });
    }

    const data = await response.json();
    return NextResponse.json({
      success: true,
      data: {
        id: data.id,
        title: data.snippet?.title,
        description: data.snippet?.description,
        privacyStatus: data.status?.privacyStatus,
      },
    });

  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
