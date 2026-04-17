// app/api/integrations/orquestador/shopify/searchCustomers/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getShopifyCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
const API_VERSION = '2024-07';

export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const { query, limit } = await req.json();
    if (!query) return NextResponse.json({ success: false, error: 'query required' }, { status: 400 });

    const credentials = await getShopifyCredentials(userId, 'accessToken');
    const validation = validateCredentials(credentials, ['shopSubdomain', 'accessToken']);
    if (!validation.valid) return NextResponse.json({ success: false, error: `Missing: ${validation.missing.join(', ')}` }, { status: 401 });

    const url = new URL(`https://${credentials!.shopSubdomain}.myshopify.com/admin/api/${API_VERSION}/customers/search.json`);
    url.searchParams.set('query', query);
    if (limit) url.searchParams.set('limit', String(limit));

    const response = await fetch(url.toString(), {
      headers: { 
  'X-Shopify-Access-Token': credentials?.accessToken || '', 
  'Content-Type': 'application/json' 
} as HeadersInit,
    });
    const data = await response.json();

    if (!response.ok) return NextResponse.json({ success: false, error: data.errors || 'Failed' }, { status: response.status });

    return NextResponse.json({ success: true, data: data.customers, count: data.customers.length });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
