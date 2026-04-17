// app/api/integrations/orquestador/youtube/searchVideos/route.ts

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
    const { query, channelId, maxResults = 10, order = 'relevance', publishedAfter, publishedBefore, videoCategoryId } = body;

    const url = new URL(`${YOUTUBE_API}/search`);
    url.searchParams.set('part', 'snippet');
    url.searchParams.set('type', 'video');
    url.searchParams.set('maxResults', String(Math.min(maxResults, 50)));
    url.searchParams.set('order', order);
    
    if (query) url.searchParams.set('q', query);
    if (channelId) url.searchParams.set('channelId', channelId);
    if (publishedAfter) url.searchParams.set('publishedAfter', publishedAfter);
    if (publishedBefore) url.searchParams.set('publishedBefore', publishedBefore);
    if (videoCategoryId) url.searchParams.set('videoCategoryId', videoCategoryId);

    const response = await fetch(url.toString(), {
      headers: { 'Authorization': `Bearer ${creds.accessToken}` },
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      return NextResponse.json({ success: false, error: error.error?.message || `API error: ${response.status}` }, { status: response.status });
    }

    const data = await response.json();
    const videos = (data.items || []).map((item: any) => ({
      videoId: item.id?.videoId,
      title: item.snippet?.title,
      description: item.snippet?.description,
      publishedAt: item.snippet?.publishedAt,
      channelId: item.snippet?.channelId,
      channelTitle: item.snippet?.channelTitle,
      thumbnails: item.snippet?.thumbnails,
    }));

    return NextResponse.json({
      success: true,
      data: { videos, totalResults: data.pageInfo?.totalResults, nextPageToken: data.nextPageToken },
    });

  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
