// app/api/integrations/orquestador/youtube/rateVideo/route.ts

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
    const { videoId, rating } = body;

    if (!videoId) return NextResponse.json({ success: false, error: 'videoId is required' }, { status: 400 });
    if (!rating || !['like', 'dislike', 'none'].includes(rating)) {
      return NextResponse.json({ success: false, error: 'rating must be: like, dislike, or none' }, { status: 400 });
    }

    const url = new URL(`${YOUTUBE_API}/videos/rate`);
    url.searchParams.set('id', videoId);
    url.searchParams.set('rating', rating);

    const response = await fetch(url.toString(), {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${creds.accessToken}` },
    });

    if (response.status !== 204 && !response.ok) {
      const error = await response.json().catch(() => ({}));
      return NextResponse.json({ success: false, error: error.error?.message || `API error: ${response.status}` }, { status: response.status });
    }

    return NextResponse.json({
      success: true,
      data: { videoId, rating, message: `Video ${rating === 'none' ? 'rating removed' : rating + 'd'} successfully` },
    });

  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
