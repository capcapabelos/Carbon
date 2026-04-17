// app/api/integrations/orchestrator/facebook/createPost/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { getUserCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
const GRAPH_API_VERSION = 'v18.0';

export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const { node_id, message, link } = await req.json();

    if (!node_id || !message) {
      return NextResponse.json(
        { success: false, error: 'node_id and message are required' },
        { status: 400 }
      );
    }

    const credentials = await getUserCredentials(userId, 'facebook');
    const validation = validateCredentials(credentials, ['accessToken']);
    
    if (!validation.valid) {
      return NextResponse.json(
        { success: false, error: 'Facebook credentials not configured' },
        { status: 401 }
      );
    }

const params = new URLSearchParams({
  message: message || '',
  access_token: credentials?.accessToken || '',
});

    if (link) {
      params.append('link', link);
    }

    const url = `https://graph.facebook.com/${GRAPH_API_VERSION}/${node_id}/feed`;
    
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      return NextResponse.json(
        { success: false, error: error.error?.message || `Facebook error: ${response.status}` },
        { status: response.status }
      );
    }

    const data = await response.json();

    return NextResponse.json({
      success: true,
      data: {
        post_id: data.id,
      },
    });

  } catch (error: any) {
    console.error('[Facebook CreatePost] Error:', error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
