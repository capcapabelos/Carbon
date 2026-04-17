// app/api/integrations/orquestador/shopify/updateOrder/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getShopifyCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
const API_VERSION = '2024-07';

export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const { orderId, note, tags, email, shipping_address } = await req.json();
    if (!orderId) return NextResponse.json({ success: false, error: 'orderId required' }, { status: 400 });

    const credentials = await getShopifyCredentials(userId, 'accessToken');
    const validation = validateCredentials(credentials, ['shopSubdomain', 'accessToken']);
    if (!validation.valid) return NextResponse.json({ success: false, error: `Missing: ${validation.missing.join(', ')}` }, { status: 401 });

    const updateData: any = {};
    if (note !== undefined) updateData.note = note;
    if (tags !== undefined) updateData.tags = tags;
    if (email !== undefined) updateData.email = email;
    if (shipping_address) updateData.shipping_address = shipping_address;

    const response = await fetch(
      `https://${credentials!.shopSubdomain}.myshopify.com/admin/api/${API_VERSION}/orders/${orderId}.json`,
      {
        method: 'PUT',
        headers: { 
  'X-Shopify-Access-Token': credentials?.accessToken || '', 
  'Content-Type': 'application/json' 
} as HeadersInit,
        body: JSON.stringify({ order: updateData }),
      }
    );
    const data = await response.json();

    if (!response.ok) return NextResponse.json({ success: false, error: data.errors || 'Failed' }, { status: response.status });

    return NextResponse.json({ success: true, data: data.order, message: 'Order updated' });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
