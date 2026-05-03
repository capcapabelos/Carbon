// app/api/integrations/orquestador/whatsapp/sendLocation/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { getUserCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';
import { DEPRECATION_HEADERS, markDeprecated } from '../_deprecation';

import { requirePermission } from '@/lib/graphs/auth';
const WHATSAPP_API_BASE = 'https://graph.facebook.com/v18.0';

export async function POST(req: NextRequest) {
  markDeprecated('sendLocation');
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const body = await req.json();
    const { phone_number_id, to, latitude, longitude, name, address } = body;

    if (!phone_number_id || !to || latitude === undefined || longitude === undefined) {
      return NextResponse.json(
        { success: false, error: 'phone_number_id, to, latitude, and longitude are required' },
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

    const locationContent: Record<string, any> = { latitude, longitude };
    if (name) locationContent.name = name;
    if (address) locationContent.address = address;

    const payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: to.replace(/[^0-9]/g, ''),
      type: 'location',
      location: locationContent,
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
    console.error('[WhatsApp sendLocation] Error:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500, headers: DEPRECATION_HEADERS },
    );
  }
}
