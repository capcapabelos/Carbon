// app/api/integrations/orquestador/shopify/adjustInventory/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getShopifyCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
const API_VERSION = '2024-07';

export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const { inventoryItemId, locationId, adjustment } = await req.json();
    if (!inventoryItemId || !locationId || adjustment === undefined) {
      return NextResponse.json({ success: false, error: 'inventoryItemId, locationId and adjustment required' }, { status: 400 });
    }

    const credentials = await getShopifyCredentials(userId, 'accessToken');
    const validation = validateCredentials(credentials, ['shopSubdomain', 'accessToken']);
    if (!validation.valid) return NextResponse.json({ success: false, error: `Missing: ${validation.missing.join(', ')}` }, { status: 401 });

    const response = await fetch(
      `https://${credentials!.shopSubdomain}.myshopify.com/admin/api/${API_VERSION}/inventory_levels/adjust.json`,
      {
        method: 'POST',
        headers: { 
  'X-Shopify-Access-Token': credentials?.accessToken || '', 
  'Content-Type': 'application/json' 
} as HeadersInit,
        body: JSON.stringify({
          inventory_item_id: inventoryItemId,
          location_id: locationId,
          available_adjustment: adjustment,
        }),
      }
    );
    const data = await response.json();

    if (!response.ok) return NextResponse.json({ success: false, error: data.errors || 'Failed' }, { status: response.status });

    return NextResponse.json({ success: true, data: data.inventory_level, message: 'Inventory adjusted' });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
