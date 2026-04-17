// app/api/integrations/orquestador/youtube/getCategories/route.ts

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
    const { regionCode = 'US' } = body;

    const url = new URL(`${YOUTUBE_API}/videoCategories`);
    url.searchParams.set('part', 'snippet');
    url.searchParams.set('regionCode', regionCode);

    const response = await fetch(url.toString(), {
      headers: { 'Authorization': `Bearer ${creds.accessToken}` },
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      return NextResponse.json({ success: false, error: error.error?.message || `API error: ${response.status}` }, { status: response.status });
    }

    const data = await response.json();
    const categories = (data.items || [])
      .filter((item: any) => item.snippet?.assignable !== false)
      .map((item: any) => ({
        id: item.id,
        title: item.snippet?.title,
        assignable: item.snippet?.assignable,
      }));

    return NextResponse.json({
      success: true,
      data: { regionCode, categories },
    });

  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
