// app/api/integrations/orquestador/shopify/createOrder/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getShopifyCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
const API_VERSION = '2024-07';

export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const { line_items, email, shipping_address, billing_address, note, tags, financial_status, fulfillment_status } = await req.json();
    if (!line_items || line_items.length === 0) return NextResponse.json({ success: false, error: 'line_items required' }, { status: 400 });

    const credentials = await getShopifyCredentials(userId, 'accessToken');
    const validation = validateCredentials(credentials, ['shopSubdomain', 'accessToken']);
    if (!validation.valid) return NextResponse.json({ success: false, error: `Missing: ${validation.missing.join(', ')}` }, { status: 401 });

    const orderData: any = { line_items };
    if (email) orderData.email = email;
    if (shipping_address) orderData.shipping_address = shipping_address;
    if (billing_address) orderData.billing_address = billing_address;
    if (note) orderData.note = note;
    if (tags) orderData.tags = tags;
    if (financial_status) orderData.financial_status = financial_status;
    if (fulfillment_status) orderData.fulfillment_status = fulfillment_status;

    const response = await fetch(
      `https://${credentials!.shopSubdomain}.myshopify.com/admin/api/${API_VERSION}/orders.json`,
      {
        method: 'POST',
        headers: { 
  'X-Shopify-Access-Token': credentials?.accessToken || '', 
  'Content-Type': 'application/json' 
} as HeadersInit,
        body: JSON.stringify({ order: orderData }),
      }
    );
    const data = await response.json();

    if (!response.ok) return NextResponse.json({ success: false, error: data.errors || 'Failed' }, { status: response.status });

    return NextResponse.json({ success: true, data: data.order, message: `Order #${data.order.order_number} created` });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
