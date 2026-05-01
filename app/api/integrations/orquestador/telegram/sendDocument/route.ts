// app/api/integrations/orquestador/telegram/sendDocument/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { getUserCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';
import { DEPRECATION_HEADERS, markDeprecated } from '../_deprecation';

import { requirePermission } from '@/lib/graphs/auth';
const TELEGRAM_API_BASE = 'https://api.telegram.org';

export async function POST(req: NextRequest) {
  markDeprecated('sendDocument');
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const body = await req.json();
    const { chat_id, document, caption, filename } = body;

    if (!chat_id || !document) {
      return NextResponse.json(
        { success: false, error: 'chat_id and document are required' },
        { status: 400 }
      );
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
    const payload: Record<string, any> = { chat_id, document };
    
    if (caption) payload.caption = caption;
    if (filename) payload.filename = filename;

    const response = await fetch(`${baseUrl}/bot${credentials!.accessToken}/sendDocument`, {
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
        data: { message_id: data.result.message_id, document: data.result.document },
      },
      { headers: DEPRECATION_HEADERS },
    );
  } catch (error: any) {
    console.error('[Telegram sendDocument] Error:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500, headers: DEPRECATION_HEADERS },
    );
  }
}
