// app/api/integrations/orquestador/shopify/listProducts/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getShopifyCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
const API_VERSION = '2024-07';

export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const { limit, collection_id, product_type, vendor, status } = await req.json();

    const credentials = await getShopifyCredentials(userId, 'accessToken');
    const validation = validateCredentials(credentials, ['shopSubdomain', 'accessToken']);
    if (!validation.valid) return NextResponse.json({ success: false, error: `Missing: ${validation.missing.join(', ')}` }, { status: 401 });

    const url = new URL(`https://${credentials!.shopSubdomain}.myshopify.com/admin/api/${API_VERSION}/products.json`);
    if (limit) url.searchParams.set('limit', String(limit));
    if (collection_id) url.searchParams.set('collection_id', collection_id);
    if (product_type) url.searchParams.set('product_type', product_type);
    if (vendor) url.searchParams.set('vendor', vendor);
    if (status) url.searchParams.set('status', status);

    const response = await fetch(url.toString(), {
      headers: { 
  'X-Shopify-Access-Token': credentials?.accessToken || '', 
  'Content-Type': 'application/json' 
} as HeadersInit,
    });
    const data = await response.json();

    if (!response.ok) return NextResponse.json({ success: false, error: data.errors || 'Failed' }, { status: response.status });

    return NextResponse.json({ success: true, data: data.products, count: data.products.length });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
