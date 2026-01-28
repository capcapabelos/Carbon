// app/api/integrations/orquestador/shopify/route.ts
// API Handler para Shopify - Orders y Products
// 🔥 v1.0

import { NextRequest, NextResponse } from 'next/server';
import { getShopifyCredentials, validateCredentials } from '@/lib/helper/credentials';

const SHOPIFY_API_VERSION = '2024-07';

// ============================================================================
// HELPER: Get Auth Headers and Base URL
// ============================================================================

async function getShopifyConfig(userId: string): Promise<{ 
  baseUrl: string | null; 
  headers: Record<string, string> | null; 
  error?: string 
}> {
  const credentials = await getShopifyCredentials(userId, 'accessToken');
  
  const validation = validateCredentials(credentials, ['shopSubdomain', 'accessToken']);
  if (!validation.valid) {
    return { baseUrl: null, headers: null, error: `Missing credentials: ${validation.missing.join(', ')}` };
  }
  
  return {
    baseUrl: `https://${credentials!.shopSubdomain}.myshopify.com/admin/api/${SHOPIFY_API_VERSION}`,
    headers: {
      'X-Shopify-Access-Token': credentials!.accessToken,
      'Content-Type': 'application/json',
    },
  };
}

// ============================================================================
// POST: Main Handler
// ============================================================================

export async function POST(req: NextRequest) {
  try {
    const userId = req.headers.get('X-User-Id');
    if (!userId) {
      return NextResponse.json({ success: false, error: 'User ID required' }, { status: 401 });
    }

    const body = await req.json();
    const { action, resource, ...params } = body;

    if (!action) {
      return NextResponse.json({ success: false, error: 'Action required' }, { status: 400 });
    }

    if (!resource || !['order', 'product', 'customer', 'inventory'].includes(resource)) {
      return NextResponse.json({ success: false, error: 'Valid resource required (order, product, customer, inventory)' }, { status: 400 });
    }

    const { baseUrl, headers, error } = await getShopifyConfig(userId);
    if (!baseUrl || !headers) {
      return NextResponse.json({ success: false, error }, { status: 401 });
    }

    switch (resource) {
      case 'order':
        return handleOrders(baseUrl, headers, action, params);
      case 'product':
        return handleProducts(baseUrl, headers, action, params);
      case 'customer':
        return handleCustomers(baseUrl, headers, action, params);
      case 'inventory':
        return handleInventory(baseUrl, headers, action, params);
      default:
        return NextResponse.json({ success: false, error: `Unknown resource: ${resource}` }, { status: 400 });
    }

  } catch (error: any) {
    console.error('[Shopify Handler] Error:', error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

// ============================================================================
// ORDERS
// ============================================================================

async function handleOrders(
  baseUrl: string,
  headers: Record<string, string>,
  action: string,
  params: any
) {
  switch (action) {
    case 'list':
    case 'getAll': {
      const url = new URL(`${baseUrl}/orders.json`);
      if (params.limit) url.searchParams.set('limit', String(params.limit));
      if (params.status) url.searchParams.set('status', params.status);
      if (params.financial_status) url.searchParams.set('financial_status', params.financial_status);
      if (params.fulfillment_status) url.searchParams.set('fulfillment_status', params.fulfillment_status);
      if (params.created_at_min) url.searchParams.set('created_at_min', params.created_at_min);
      if (params.created_at_max) url.searchParams.set('created_at_max', params.created_at_max);

      const response = await fetch(url.toString(), { headers });
      const data = await response.json();

      if (!response.ok) {
        return NextResponse.json({ success: false, error: data.errors || 'Failed to list orders' }, { status: response.status });
      }

      return NextResponse.json({ success: true, data: data.orders, count: data.orders.length });
    }

    case 'get': {
      if (!params.orderId) {
        return NextResponse.json({ success: false, error: 'orderId is required' }, { status: 400 });
      }

      const response = await fetch(`${baseUrl}/orders/${params.orderId}.json`, { headers });
      const data = await response.json();

      if (!response.ok) {
        return NextResponse.json({ success: false, error: data.errors || 'Order not found' }, { status: response.status });
      }

      return NextResponse.json({ success: true, data: data.order });
    }

    case 'create': {
      if (!params.lineItems || params.lineItems.length === 0) {
        return NextResponse.json({ success: false, error: 'lineItems are required' }, { status: 400 });
      }

      const orderData: any = {
        line_items: params.lineItems,
      };

      if (params.email) orderData.email = params.email;
      if (params.shippingAddress) orderData.shipping_address = params.shippingAddress;
      if (params.billingAddress) orderData.billing_address = params.billingAddress;
      if (params.note) orderData.note = params.note;
      if (params.tags) orderData.tags = params.tags;
      if (params.financialStatus) orderData.financial_status = params.financialStatus;
      if (params.fulfillmentStatus) orderData.fulfillment_status = params.fulfillmentStatus;

      const response = await fetch(`${baseUrl}/orders.json`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ order: orderData }),
      });

      const data = await response.json();

      if (!response.ok) {
        return NextResponse.json({ success: false, error: data.errors || 'Failed to create order' }, { status: response.status });
      }

      return NextResponse.json({ success: true, data: data.order, message: `Order #${data.order.order_number} created` });
    }

    case 'update': {
      if (!params.orderId) {
        return NextResponse.json({ success: false, error: 'orderId is required' }, { status: 400 });
      }

      const updateData: any = {};
      if (params.note !== undefined) updateData.note = params.note;
      if (params.tags !== undefined) updateData.tags = params.tags;
      if (params.email !== undefined) updateData.email = params.email;
      if (params.shippingAddress) updateData.shipping_address = params.shippingAddress;

      const response = await fetch(`${baseUrl}/orders/${params.orderId}.json`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ order: updateData }),
      });

      const data = await response.json();

      if (!response.ok) {
        return NextResponse.json({ success: false, error: data.errors || 'Failed to update order' }, { status: response.status });
      }

      return NextResponse.json({ success: true, data: data.order, message: 'Order updated' });
    }

    case 'cancel': {
      if (!params.orderId) {
        return NextResponse.json({ success: false, error: 'orderId is required' }, { status: 400 });
      }

      const response = await fetch(`${baseUrl}/orders/${params.orderId}/cancel.json`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ reason: params.reason || 'other' }),
      });

      const data = await response.json();

      if (!response.ok) {
        return NextResponse.json({ success: false, error: data.errors || 'Failed to cancel order' }, { status: response.status });
      }

      return NextResponse.json({ success: true, data: data.order, message: 'Order cancelled' });
    }

    case 'close': {
      if (!params.orderId) {
        return NextResponse.json({ success: false, error: 'orderId is required' }, { status: 400 });
      }

      const response = await fetch(`${baseUrl}/orders/${params.orderId}/close.json`, {
        method: 'POST',
        headers,
      });

      const data = await response.json();

      if (!response.ok) {
        return NextResponse.json({ success: false, error: data.errors || 'Failed to close order' }, { status: response.status });
      }

      return NextResponse.json({ success: true, data: data.order, message: 'Order closed' });
    }

    default:
      return NextResponse.json({ success: false, error: `Unknown order action: ${action}` }, { status: 400 });
  }
}

// ============================================================================
// PRODUCTS
// ============================================================================

async function handleProducts(
  baseUrl: string,
  headers: Record<string, string>,
  action: string,
  params: any
) {
  switch (action) {
    case 'list':
    case 'getAll': {
      const url = new URL(`${baseUrl}/products.json`);
      if (params.limit) url.searchParams.set('limit', String(params.limit));
      if (params.collection_id) url.searchParams.set('collection_id', params.collection_id);
      if (params.product_type) url.searchParams.set('product_type', params.product_type);
      if (params.vendor) url.searchParams.set('vendor', params.vendor);
      if (params.status) url.searchParams.set('status', params.status);

      const response = await fetch(url.toString(), { headers });
      const data = await response.json();

      if (!response.ok) {
        return NextResponse.json({ success: false, error: data.errors || 'Failed to list products' }, { status: response.status });
      }

      return NextResponse.json({ success: true, data: data.products, count: data.products.length });
    }

    case 'get': {
      if (!params.productId) {
        return NextResponse.json({ success: false, error: 'productId is required' }, { status: 400 });
      }

      const response = await fetch(`${baseUrl}/products/${params.productId}.json`, { headers });
      const data = await response.json();

      if (!response.ok) {
        return NextResponse.json({ success: false, error: data.errors || 'Product not found' }, { status: response.status });
      }

      return NextResponse.json({ success: true, data: data.product });
    }

    case 'create': {
      if (!params.title) {
        return NextResponse.json({ success: false, error: 'title is required' }, { status: 400 });
      }

      const productData: any = { title: params.title };
      if (params.body_html) productData.body_html = params.body_html;
      if (params.vendor) productData.vendor = params.vendor;
      if (params.product_type) productData.product_type = params.product_type;
      if (params.tags) productData.tags = params.tags;
      if (params.variants) productData.variants = params.variants;
      if (params.images) productData.images = params.images;
      if (params.options) productData.options = params.options;
      if (params.status) productData.status = params.status;

      const response = await fetch(`${baseUrl}/products.json`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ product: productData }),
      });

      const data = await response.json();

      if (!response.ok) {
        return NextResponse.json({ success: false, error: data.errors || 'Failed to create product' }, { status: response.status });
      }

      return NextResponse.json({ success: true, data: data.product, message: `Product "${data.product.title}" created` });
    }

    case 'update': {
      if (!params.productId) {
        return NextResponse.json({ success: false, error: 'productId is required' }, { status: 400 });
      }

      const updateData: any = {};
      if (params.title !== undefined) updateData.title = params.title;
      if (params.body_html !== undefined) updateData.body_html = params.body_html;
      if (params.vendor !== undefined) updateData.vendor = params.vendor;
      if (params.product_type !== undefined) updateData.product_type = params.product_type;
      if (params.tags !== undefined) updateData.tags = params.tags;
      if (params.status !== undefined) updateData.status = params.status;
      if (params.variants !== undefined) updateData.variants = params.variants;

      const response = await fetch(`${baseUrl}/products/${params.productId}.json`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ product: updateData }),
      });

      const data = await response.json();

      if (!response.ok) {
        return NextResponse.json({ success: false, error: data.errors || 'Failed to update product' }, { status: response.status });
      }

      return NextResponse.json({ success: true, data: data.product, message: 'Product updated' });
    }

    case 'delete': {
      if (!params.productId) {
        return NextResponse.json({ success: false, error: 'productId is required' }, { status: 400 });
      }

      const response = await fetch(`${baseUrl}/products/${params.productId}.json`, {
        method: 'DELETE',
        headers,
      });

      if (!response.ok) {
        const data = await response.json();
        return NextResponse.json({ success: false, error: data.errors || 'Failed to delete product' }, { status: response.status });
      }

      return NextResponse.json({ success: true, message: 'Product deleted' });
    }

    default:
      return NextResponse.json({ success: false, error: `Unknown product action: ${action}` }, { status: 400 });
  }
}

// ============================================================================
// CUSTOMERS
// ============================================================================

async function handleCustomers(
  baseUrl: string,
  headers: Record<string, string>,
  action: string,
  params: any
) {
  switch (action) {
    case 'list':
    case 'getAll': {
      const url = new URL(`${baseUrl}/customers.json`);
      if (params.limit) url.searchParams.set('limit', String(params.limit));

      const response = await fetch(url.toString(), { headers });
      const data = await response.json();

      if (!response.ok) {
        return NextResponse.json({ success: false, error: data.errors || 'Failed to list customers' }, { status: response.status });
      }

      return NextResponse.json({ success: true, data: data.customers, count: data.customers.length });
    }

    case 'get': {
      if (!params.customerId) {
        return NextResponse.json({ success: false, error: 'customerId is required' }, { status: 400 });
      }

      const response = await fetch(`${baseUrl}/customers/${params.customerId}.json`, { headers });
      const data = await response.json();

      if (!response.ok) {
        return NextResponse.json({ success: false, error: data.errors || 'Customer not found' }, { status: response.status });
      }

      return NextResponse.json({ success: true, data: data.customer });
    }

    case 'search': {
      if (!params.query) {
        return NextResponse.json({ success: false, error: 'query is required' }, { status: 400 });
      }

      const url = new URL(`${baseUrl}/customers/search.json`);
      url.searchParams.set('query', params.query);
      if (params.limit) url.searchParams.set('limit', String(params.limit));

      const response = await fetch(url.toString(), { headers });
      const data = await response.json();

      if (!response.ok) {
        return NextResponse.json({ success: false, error: data.errors || 'Search failed' }, { status: response.status });
      }

      return NextResponse.json({ success: true, data: data.customers, count: data.customers.length });
    }

    default:
      return NextResponse.json({ success: false, error: `Unknown customer action: ${action}` }, { status: 400 });
  }
}

// ============================================================================
// INVENTORY
// ============================================================================

async function handleInventory(
  baseUrl: string,
  headers: Record<string, string>,
  action: string,
  params: any
) {
  switch (action) {
    case 'getLevel': {
      if (!params.inventoryItemId) {
        return NextResponse.json({ success: false, error: 'inventoryItemId is required' }, { status: 400 });
      }

      const url = new URL(`${baseUrl}/inventory_levels.json`);
      url.searchParams.set('inventory_item_ids', params.inventoryItemId);

      const response = await fetch(url.toString(), { headers });
      const data = await response.json();

      if (!response.ok) {
        return NextResponse.json({ success: false, error: data.errors || 'Failed to get inventory level' }, { status: response.status });
      }

      return NextResponse.json({ success: true, data: data.inventory_levels });
    }

    case 'adjust': {
      if (!params.inventoryItemId || !params.locationId || params.adjustment === undefined) {
        return NextResponse.json({ success: false, error: 'inventoryItemId, locationId, and adjustment are required' }, { status: 400 });
      }

      const response = await fetch(`${baseUrl}/inventory_levels/adjust.json`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          inventory_item_id: params.inventoryItemId,
          location_id: params.locationId,
          available_adjustment: params.adjustment,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        return NextResponse.json({ success: false, error: data.errors || 'Failed to adjust inventory' }, { status: response.status });
      }

      return NextResponse.json({ success: true, data: data.inventory_level, message: 'Inventory adjusted' });
    }

    case 'set': {
      if (!params.inventoryItemId || !params.locationId || params.available === undefined) {
        return NextResponse.json({ success: false, error: 'inventoryItemId, locationId, and available are required' }, { status: 400 });
      }

      const response = await fetch(`${baseUrl}/inventory_levels/set.json`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          inventory_item_id: params.inventoryItemId,
          location_id: params.locationId,
          available: params.available,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        return NextResponse.json({ success: false, error: data.errors || 'Failed to set inventory' }, { status: response.status });
      }

      return NextResponse.json({ success: true, data: data.inventory_level, message: 'Inventory set' });
    }

    default:
      return NextResponse.json({ success: false, error: `Unknown inventory action: ${action}` }, { status: 400 });
  }
}