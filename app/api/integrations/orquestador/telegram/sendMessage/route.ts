// app/api/integrations/orquestador/telegram/sendMessage/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { getUserCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';
import { DEPRECATION_HEADERS, markDeprecated } from '../_deprecation';

import { requirePermission } from '@/lib/graphs/auth';
const TELEGRAM_API_BASE = 'https://api.telegram.org';

export async function POST(req: NextRequest) {
  markDeprecated('sendMessage');
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const body = await req.json();
    const { chat_id, text, parse_mode, disable_notification, reply_to_message_id } = body;

    if (!chat_id || !text) {
      return NextResponse.json(
        { success: false, error: 'chat_id and text are required' },
        { status: 400 }
      );
    }

    const credentials = await getUserCredentials(userId, 'telegram', 'accessToken');
    const validation = validateCredentials(credentials, ['accessToken']);
    
    if (!validation.valid) {
      return NextResponse.json(
        { success: false, error: 'Telegram credentials not configured', missing: validation.missing },
        { status: 401 }
      );
    }

    const baseUrl = credentials!.baseUrl || TELEGRAM_API_BASE;
    const payload: Record<string, any> = { chat_id, text };
    
    if (parse_mode) payload.parse_mode = parse_mode;
    if (disable_notification) payload.disable_notification = disable_notification;
    if (reply_to_message_id) payload.reply_to_message_id = reply_to_message_id;

    const response = await fetch(`${baseUrl}/bot${credentials!.accessToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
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
          message_id: data.result.message_id,
          chat_id: data.result.chat.id,
          date: data.result.date,
        },
      },
      { headers: DEPRECATION_HEADERS },
    );
  } catch (error: any) {
    console.error('[Telegram sendMessage] Error:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500, headers: DEPRECATION_HEADERS },
    );
  }
}
