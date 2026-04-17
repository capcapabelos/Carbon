// app/api/integrations/orquestador/youtube/addVideoToPlaylist/route.ts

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
    const { playlistId, videoId, position } = body;

    if (!playlistId) return NextResponse.json({ success: false, error: 'playlistId is required' }, { status: 400 });
    if (!videoId) return NextResponse.json({ success: false, error: 'videoId is required' }, { status: 400 });

    const url = new URL(`${YOUTUBE_API}/playlistItems`);
    url.searchParams.set('part', 'snippet');

    const requestBody: any = {
      snippet: {
        playlistId,
        resourceId: { kind: 'youtube#video', videoId },
      },
    };
    if (position !== undefined) requestBody.snippet.position = position;

    const response = await fetch(url.toString(), {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${creds.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody),
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      return NextResponse.json({ success: false, error: error.error?.message || `API error: ${response.status}` }, { status: response.status });
    }

    const data = await response.json();
    return NextResponse.json({
      success: true,
      data: {
        playlistItemId: data.id,
        playlistId,
        videoId,
        position: data.snippet?.position,
        title: data.snippet?.title,
      },
    });

  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
