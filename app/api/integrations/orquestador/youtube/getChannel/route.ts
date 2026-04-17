// app/api/integrations/orquestador/youtube/getChannel/route.ts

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

    const body = await req.json().catch(() => ({}));
    const { channelId, forUsername, part = ['snippet', 'statistics'] } = body;

    const url = new URL(`${YOUTUBE_API}/channels`);
    url.searchParams.set('part', Array.isArray(part) ? part.join(',') : part);
    
    if (channelId) {
      url.searchParams.set('id', channelId);
    } else if (forUsername) {
      url.searchParams.set('forUsername', forUsername);
    } else {
      url.searchParams.set('mine', 'true');
    }

    const response = await fetch(url.toString(), {
      headers: { 'Authorization': `Bearer ${creds.accessToken}` },
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      return NextResponse.json({ success: false, error: error.error?.message || `API error: ${response.status}` }, { status: response.status });
    }

    const data = await response.json();
    const channel = data.items?.[0];

    if (!channel) {
      return NextResponse.json({ success: false, error: 'Channel not found' }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      data: {
        id: channel.id,
        title: channel.snippet?.title,
        description: channel.snippet?.description,
        customUrl: channel.snippet?.customUrl,
        publishedAt: channel.snippet?.publishedAt,
        thumbnails: channel.snippet?.thumbnails,
        country: channel.snippet?.country,
        statistics: channel.statistics,
        contentDetails: channel.contentDetails,
      },
    });

  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
