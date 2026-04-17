// app/api/integrations/orquestador/youtube/updateVideo/route.ts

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
    const { videoId, title, description, categoryId, tags, privacyStatus } = body;

    if (!videoId) return NextResponse.json({ success: false, error: 'videoId is required' }, { status: 400 });
    if (!title) return NextResponse.json({ success: false, error: 'title is required' }, { status: 400 });
    if (!categoryId) return NextResponse.json({ success: false, error: 'categoryId is required' }, { status: 400 });

    const updateBody: any = {
      id: videoId,
      snippet: { title, categoryId },
    };
    if (description !== undefined) updateBody.snippet.description = description;
    if (tags !== undefined) updateBody.snippet.tags = tags;

    const parts = ['snippet'];
    if (privacyStatus) {
      updateBody.status = { privacyStatus };
      parts.push('status');
    }

    const url = new URL(`${YOUTUBE_API}/videos`);
    url.searchParams.set('part', parts.join(','));

    const response = await fetch(url.toString(), {
      method: 'PUT',
      headers: {
        'Authorization': `Bearer ${creds.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(updateBody),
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
        categoryId: data.snippet?.categoryId,
        tags: data.snippet?.tags,
        privacyStatus: data.status?.privacyStatus,
      },
    });

  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
