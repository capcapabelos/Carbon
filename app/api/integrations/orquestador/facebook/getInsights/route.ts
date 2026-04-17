// app/api/integrations/orchestrator/facebook/getInsights/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { getUserCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
const GRAPH_API_VERSION = 'v18.0';

export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const { 
      page_id, 
      metrics = 'page_impressions,page_engaged_users,page_fans',
      period = 'day' 
    } = await req.json();

    if (!page_id) {
      return NextResponse.json({ success: false, error: 'page_id is required' }, { status: 400 });
    }

    const credentials = await getUserCredentials(userId, 'facebook');
    const validation = validateCredentials(credentials, ['accessToken']);
    
    if (!validation.valid) {
      return NextResponse.json(
        { success: false, error: 'Facebook credentials not configured' },
        { status: 401 }
      );
    }

    const url = `https://graph.facebook.com/${GRAPH_API_VERSION}/${page_id}/insights?metric=${metrics}&period=${period}&access_token=${credentials!.accessToken}`;
    
    const response = await fetch(url);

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
        insights: data.data || [],
        paging: data.paging,
      },
    });

  } catch (error: any) {
    console.error('[Facebook GetInsights] Error:', error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
