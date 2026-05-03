// app/api/integrations/orquestador/whatsapp/sendDocument/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { getUserCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';
import { DEPRECATION_HEADERS, markDeprecated } from '../_deprecation';

import { requirePermission } from '@/lib/graphs/auth';
const WHATSAPP_API_BASE = 'https://graph.facebook.com/v18.0';

export async function POST(req: NextRequest) {
  markDeprecated('sendDocument');
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const body = await req.json();
    const { phone_number_id, to, document_url, document_id, filename, caption } = body;

    if (!phone_number_id || !to || (!document_url && !document_id)) {
      return NextResponse.json(
        { success: false, error: 'phone_number_id, to, and (document_url or document_id) are required' },
        { status: 400, headers: DEPRECATION_HEADERS }
      );
    }

    const credentials = await getUserCredentials(userId, 'whatsapp', 'accessToken');
    const validation = validateCredentials(credentials, ['accessToken']);

    if (!validation.valid) {
      return NextResponse.json(
        { success: false, error: 'WhatsApp credentials not configured' },
        { status: 401, headers: DEPRECATION_HEADERS }
      );
    }

    const documentContent: Record<string, any> = {};
    if (document_id) {
      documentContent.id = document_id;
    } else {
      documentContent.link = document_url;
    }
    if (filename) documentContent.filename = filename;
    if (caption) documentContent.caption = caption;

    const payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: to.replace(/[^0-9]/g, ''),
      type: 'document',
      document: documentContent,
    };

    const response = await fetch(`${WHATSAPP_API_BASE}/${phone_number_id}/messages`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${credentials!.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const data = await response.json();

    if (!response.ok) {
      return NextResponse.json(
        { success: false, error: data.error?.message || 'WhatsApp API error' },
        { status: response.status, headers: DEPRECATION_HEADERS }
      );
    }

    return NextResponse.json(
      {
        success: true,
        data: { message_id: data.messages?.[0]?.id },
      },
      { headers: DEPRECATION_HEADERS },
    );
  } catch (error: any) {
    console.error('[WhatsApp sendDocument] Error:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500, headers: DEPRECATION_HEADERS },
    );
  }
}
