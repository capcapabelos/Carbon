// app/api/integrations/orquestador/whatsapp/uploadMedia/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { getUserCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';
import { DEPRECATION_HEADERS, markDeprecated } from '../_deprecation';

import { requirePermission } from '@/lib/graphs/auth';
const WHATSAPP_API_BASE = 'https://graph.facebook.com/v18.0';

export async function POST(req: NextRequest) {
  markDeprecated('uploadMedia');
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const body = await req.json();
    const { phone_number_id, file_url, type } = body;

    if (!phone_number_id || !file_url || !type) {
      return NextResponse.json(
        { success: false, error: 'phone_number_id, file_url, and type are required' },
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

    // First, fetch the file
    const fileResponse = await fetch(file_url);
    if (!fileResponse.ok) {
      return NextResponse.json(
        { success: false, error: 'Failed to fetch file from URL' },
        { status: 400, headers: DEPRECATION_HEADERS }
      );
    }

    const fileBlob = await fileResponse.blob();
    const formData = new FormData();
    formData.append('file', fileBlob);
    formData.append('messaging_product', 'whatsapp');
    formData.append('type', type);

    const response = await fetch(`${WHATSAPP_API_BASE}/${phone_number_id}/media`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${credentials!.accessToken}`,
      },
      body: formData,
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
        data: { media_id: data.id },
      },
      { headers: DEPRECATION_HEADERS },
    );
  } catch (error: any) {
    console.error('[WhatsApp uploadMedia] Error:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500, headers: DEPRECATION_HEADERS },
    );
  }
}
