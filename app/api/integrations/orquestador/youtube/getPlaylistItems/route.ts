// app/api/integrations/orquestador/youtube/getPlaylistItems/route.ts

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
    const { playlistId, maxResults = 50 } = body;

    if (!playlistId) {
      return NextResponse.json({ success: false, error: 'playlistId is required' }, { status: 400 });
    }

    const url = new URL(`${YOUTUBE_API}/playlistItems`);
    url.searchParams.set('playlistId', playlistId);
    url.searchParams.set('part', 'snippet,contentDetails');
    url.searchParams.set('maxResults', String(Math.min(maxResults, 50)));

    const response = await fetch(url.toString(), {
      headers: { 'Authorization': `Bearer ${creds.accessToken}` },
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      return NextResponse.json({ success: false, error: error.error?.message || `API error: ${response.status}` }, { status: response.status });
    }

    const data = await response.json();
    const items = (data.items || []).map((item: any) => ({
      playlistItemId: item.id,
      videoId: item.contentDetails?.videoId,
      title: item.snippet?.title,
      description: item.snippet?.description,
      publishedAt: item.snippet?.publishedAt,
      position: item.snippet?.position,
      thumbnails: item.snippet?.thumbnails,
      channelTitle: item.snippet?.videoOwnerChannelTitle,
    }));

    return NextResponse.json({
      success: true,
      data: { playlistId, items, totalResults: data.pageInfo?.totalResults, nextPageToken: data.nextPageToken },
    });

  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
