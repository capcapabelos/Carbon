// app/api/integrations/orquestador/shopify/listOrders/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getShopifyCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
const API_VERSION = '2024-07';

export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const { limit, status, financial_status, fulfillment_status, created_at_min, created_at_max } = await req.json();

    const credentials = await getShopifyCredentials(userId, 'accessToken');
    const validation = validateCredentials(credentials, ['shopSubdomain', 'accessToken']);
    if (!validation.valid) return NextResponse.json({ success: false, error: `Missing: ${validation.missing.join(', ')}` }, { status: 401 });

    const url = new URL(`https://${credentials!.shopSubdomain}.myshopify.com/admin/api/${API_VERSION}/orders.json`);
    if (limit) url.searchParams.set('limit', String(limit));
    if (status) url.searchParams.set('status', status);
    if (financial_status) url.searchParams.set('financial_status', financial_status);
    if (fulfillment_status) url.searchParams.set('fulfillment_status', fulfillment_status);
    if (created_at_min) url.searchParams.set('created_at_min', created_at_min);
    if (created_at_max) url.searchParams.set('created_at_max', created_at_max);

    const response = await fetch(url.toString(), {
      headers: { 
  'X-Shopify-Access-Token': credentials?.accessToken || '', 
  'Content-Type': 'application/json' 
} as HeadersInit,
    });
    const data = await response.json();

    if (!response.ok) return NextResponse.json({ success: false, error: data.errors || 'Failed' }, { status: response.status });

    return NextResponse.json({ success: true, data: data.orders, count: data.orders.length });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
