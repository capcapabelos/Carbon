// app/api/integrations/orquestador/shopify/createProduct/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getShopifyCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';

import { requirePermission } from '@/lib/graphs/auth';
const API_VERSION = '2024-07';

export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
const { title, body_html, vendor, product_type, tags, variants, images, options, status } = await req.json();
    if (!title) return NextResponse.json({ success: false, error: 'title required' }, { status: 400 });

    const credentials = await getShopifyCredentials(userId, 'accessToken');
    const validation = validateCredentials(credentials, ['shopSubdomain', 'accessToken']);
    if (!validation.valid) return NextResponse.json({ success: false, error: `Missing: ${validation.missing.join(', ')}` }, { status: 401 });

    const productData: any = { title };
    if (body_html) productData.body_html = body_html;
    if (vendor) productData.vendor = vendor;
    if (product_type) productData.product_type = product_type;
    if (tags) productData.tags = tags;
    if (variants) productData.variants = variants;
    if (images) productData.images = images;
    if (options) productData.options = options;
    if (status) productData.status = status;

    const response = await fetch(
      `https://${credentials!.shopSubdomain}.myshopify.com/admin/api/${API_VERSION}/products.json`,
      {
        method: 'POST',
        headers: { 
  'X-Shopify-Access-Token': credentials?.accessToken || '', 
  'Content-Type': 'application/json' 
} as HeadersInit,
        body: JSON.stringify({ product: productData }),
      }
    );
    const data = await response.json();

    if (!response.ok) return NextResponse.json({ success: false, error: data.errors || 'Failed' }, { status: response.status });

    return NextResponse.json({ success: true, data: data.product, message: `Product "${data.product.title}" created` });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
