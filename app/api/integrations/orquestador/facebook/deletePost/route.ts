// app/api/integrations/orchestrator/facebook/deletePost/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { getUserCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
const GRAPH_API_VERSION = 'v18.0';

export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const { post_id } = await req.json();

    if (!post_id) {
      return NextResponse.json({ success: false, error: 'post_id is required' }, { status: 400 });
    }

    const credentials = await getUserCredentials(userId, 'facebook');
    const validation = validateCredentials(credentials, ['accessToken']);
    
    if (!validation.valid) {
      return NextResponse.json(
        { success: false, error: 'Facebook credentials not configured' },
        { status: 401 }
      );
    }

    const url = `https://graph.facebook.com/${GRAPH_API_VERSION}/${post_id}?access_token=${credentials!.accessToken}`;
    
    const response = await fetch(url, { method: 'DELETE' });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      return NextResponse.json(
        { success: false, error: error.error?.message || `Facebook error: ${response.status}` },
        { status: response.status }
      );
    }

    return NextResponse.json({
      success: true,
      data: { deleted: post_id },
    });

  } catch (error: any) {
    console.error('[Facebook DeletePost] Error:', error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
