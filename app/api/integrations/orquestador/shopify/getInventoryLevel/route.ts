import { NextRequest, NextResponse } from 'next/server';
import { getShopifyCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
const API_VERSION = '2024-07';

export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const { inventoryItemId } = await req.json();
    if (!inventoryItemId) return NextResponse.json({ success: false, error: 'inventoryItemId required' }, { status: 400 });

    const credentials = await getShopifyCredentials(userId, 'accessToken');
    const validation = validateCredentials(credentials, ['shopSubdomain', 'accessToken']);
    if (!validation.valid) return NextResponse.json({ success: false, error: `Missing: ${validation.missing.join(', ')}` }, { status: 401 });

    const url = new URL(`https://${credentials!.shopSubdomain}.myshopify.com/admin/api/${API_VERSION}/inventory_levels.json`);
    url.searchParams.set('inventory_item_ids', inventoryItemId);

    const response = await fetch(url.toString(), {
      method: 'GET',
      headers: { 
        'X-Shopify-Access-Token': credentials?.accessToken || '', 
        'Content-Type': 'application/json' 
      } as HeadersInit,
    });
    
    const data = await response.json();

    if (!response.ok) return NextResponse.json({ success: false, error: data.errors || 'Failed' }, { status: response.status });

    return NextResponse.json({ success: true, data: data.inventory_levels });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
