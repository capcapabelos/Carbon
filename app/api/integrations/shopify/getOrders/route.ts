// app/api/integrations/shopify/getOrders/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import { SHOPIFY_API_VERSION } from '@/lib/shopify/config';

export async function GET(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const status = searchParams.get('status') || 'any'; // Default to 'any'
  const limit = parseInt(searchParams.get('limit') || '5', 10); // Default to 5 orders, parsed to integer

  if (isNaN(limit) || limit <= 0 || limit > 250) { // Shopify API max limit is 250
    return NextResponse.json({ status: "error", message: "The order limit must be a number between 1 and 250." }, { status: 400 });
  }

  try {
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token, shop_domain')
      .eq('user_id', userId)
      .eq('service_type', 'shopify')
      .single();

    if (fetchError || !connectionData) {
      console.error(`Shopify connection not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "No Shopify connection found for this user. Please connect your Shopify store." }, { status: 200 });
    }

    const { access_token, shop_domain } = connectionData;
    if (!access_token || !shop_domain) {
      return NextResponse.json({ status: "error", message: "Shopify access token or domain is missing in DB. Please reconnect your Shopify store." }, { status: 200 });
    }

    const queryParams = new URLSearchParams({
      status: status,
      limit: limit.toString(),
      // Consider adding 'created_at_min', 'created_at_max' if date filtering is desired in the future
      // fields: 'id,name,total_price,financial_status,fulfillment_status,created_at,line_items' // Fields to limit the response
    });

    const shopifyApiUrl = `https://${shop_domain}/admin/api/${SHOPIFY_API_VERSION}/orders.json?${queryParams.toString()}`;
    console.log(`Fetching Shopify orders from: ${shopifyApiUrl}`);

    const response = await fetch(shopifyApiUrl, {
      method: 'GET',
      headers: {
        'X-Shopify-Access-Token': access_token,
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      const errorData = await response.json();
      console.error(`Shopify API error (${response.status}) fetching orders for user ${userId}:`, errorData);
      return NextResponse.json({ status: "error", message: `Error fetching Shopify orders: ${errorData.errors ? JSON.stringify(errorData.errors) : (errorData.error_description || 'Unknown Shopify error.')}` }, { status: 200 });
    }

    const data = await response.json();
    const orders = data.orders || [];

    if (orders.length === 0) {
      return NextResponse.json({ status: "success", message: `No orders found with status "${status}".` }, { status: 200 });
    }

    // Format order information for the LLM
    const formattedOrders = orders.map((order: any) => ({
      id: order.id,
      name: order.name, // Order #
      total_price: parseFloat(order.total_price),
      currency: order.currency,
      financial_status: order.financial_status,
      fulfillment_status: order.fulfillment_status || 'unfulfilled', // Default if null
      created_at: new Date(order.created_at).toLocaleString('en-US'), // Changed locale for consistency
      customer_email: order.email,
      line_items_summary: order.line_items.map((item: any) => `${item.quantity} x ${item.title}`).join(', ')
    }));

    const message = `Found ${orders.length} orders with status "${status}":\n\n` +
                      formattedOrders.map((order: any) =>
                        `Order #${order.name} (ID: ${order.id}): Total: ${order.total_price} ${order.currency}, Financial Status: ${order.financial_status}, Fulfillment Status: ${order.fulfillment_status}, Created: ${order.created_at}. Items: ${order.line_items_summary}.`
                      ).join('\n\n');

    return NextResponse.json({
      status: "success",
      message: message,
      data: formattedOrders
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Unexpected error fetching Shopify orders for user ${userId}:`, e.message);
    return NextResponse.json({ status: "error", message: `Unexpected error: ${e.message}. Could not retrieve Shopify orders.` }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}