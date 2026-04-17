// app/api/integrations/orquestador/youtube/deletePlaylist/route.ts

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
    const { playlistId } = body;

    if (!playlistId) {
      return NextResponse.json({ success: false, error: 'playlistId is required' }, { status: 400 });
    }

    const url = new URL(`${YOUTUBE_API}/playlists`);
    url.searchParams.set('id', playlistId);

    const response = await fetch(url.toString(), {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${creds.accessToken}` },
    });

    if (response.status !== 204 && !response.ok) {
      const error = await response.json().catch(() => ({}));
      return NextResponse.json({ success: false, error: error.error?.message || `API error: ${response.status}` }, { status: response.status });
    }

    return NextResponse.json({
      success: true,
      data: { deleted: true, playlistId },
    });

  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
