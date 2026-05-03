// app/api/integrations/orquestador/telegram/getChat/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { getUserCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';
import { DEPRECATION_HEADERS, markDeprecated } from '../_deprecation';

import { requirePermission } from '@/lib/graphs/auth';
const TELEGRAM_API_BASE = 'https://api.telegram.org';

export async function POST(req: NextRequest) {
  markDeprecated('getChat');
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const body = await req.json();
    const { chat_id } = body;

    if (!chat_id) {
      return NextResponse.json({ success: false, error: 'chat_id is required' }, { status: 400 });
    }

    const credentials = await getUserCredentials(userId, 'telegram', 'accessToken');
    const validation = validateCredentials(credentials, ['accessToken']);
    
    if (!validation.valid) {
      return NextResponse.json(
        { success: false, error: 'Telegram credentials not configured' },
        { status: 401 }
      );
    }

    const baseUrl = credentials!.baseUrl || TELEGRAM_API_BASE;

    const response = await fetch(`${baseUrl}/bot${credentials!.accessToken}/getChat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id }),
    });

    const data = await response.json();

    if (!response.ok || !data.ok) {
      return NextResponse.json(
        { success: false, error: data.description || 'Telegram API error' },
        { status: response.status }
      );
    }

    return NextResponse.json(
      {
        success: true,
        data: {
          id: data.result.id,
          type: data.result.type,
          title: data.result.title,
          username: data.result.username,
          first_name: data.result.first_name,
          description: data.result.description,
        },
      },
      { headers: DEPRECATION_HEADERS },
    );
  } catch (error: any) {
    console.error('[Telegram getChat] Error:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500, headers: DEPRECATION_HEADERS },
    );
  }
}
