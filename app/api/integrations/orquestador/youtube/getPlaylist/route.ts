// app/api/integrations/orquestador/youtube/getPlaylist/route.ts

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
    const { playlistId, part = ['snippet', 'contentDetails', 'status'] } = body;

    if (!playlistId) {
      return NextResponse.json({ success: false, error: 'playlistId is required' }, { status: 400 });
    }

    const url = new URL(`${YOUTUBE_API}/playlists`);
    url.searchParams.set('id', playlistId);
    url.searchParams.set('part', Array.isArray(part) ? part.join(',') : part);

    const response = await fetch(url.toString(), {
      headers: { 'Authorization': `Bearer ${creds.accessToken}` },
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      return NextResponse.json({ success: false, error: error.error?.message || `API error: ${response.status}` }, { status: response.status });
    }

    const data = await response.json();
    const playlist = data.items?.[0];

    if (!playlist) {
      return NextResponse.json({ success: false, error: 'Playlist not found' }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      data: {
        id: playlist.id,
        title: playlist.snippet?.title,
        description: playlist.snippet?.description,
        publishedAt: playlist.snippet?.publishedAt,
        channelId: playlist.snippet?.channelId,
        channelTitle: playlist.snippet?.channelTitle,
        thumbnails: playlist.snippet?.thumbnails,
        itemCount: playlist.contentDetails?.itemCount,
        privacyStatus: playlist.status?.privacyStatus,
      },
    });

  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
