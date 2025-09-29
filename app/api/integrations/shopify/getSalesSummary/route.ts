// app/api/integrations/shopify/getSalesSummary/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import { SHOPIFY_API_VERSION } from '@/lib/shopify/config';

// Auxiliary function to get start and end dates based on the period
function getDateRange(period: string): { created_at_min?: string; created_at_max?: string } {
  const now = new Date();
  let startDate: Date;
  let endDate: Date;

  // Normalize the date to Shopify's timezone (UTC, if not specified) or the store's local time.
  // For simplicity, we will use UTC and only consider the day.
  const startOfDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0));
  const endOfDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 23, 59, 59, 999));

  switch (period) {
    case 'hoy': // today
      startDate = startOfDay(now);
      endDate = endOfDay(now);
      break;
    case 'ayer': // yesterday
      startDate = new Date(now);
      startDate.setDate(now.getDate() - 1);
      startDate = startOfDay(startDate);
      endDate = endOfDay(startDate); // Yesterday ends at the end of yesterday's day
      break;
    case 'últimos 7 días': // last 7 days
      startDate = new Date(now);
      startDate.setDate(now.getDate() - 7);
      startDate = startOfDay(startDate);
      endDate = endOfDay(now);
      break;
    case 'este mes': // this month
      startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0));
      endDate = endOfDay(now); // Up to the end of today's day in the current month
      break;
    case 'el mes pasado': // last month
      startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1, 0, 0, 0));
      endDate = new Date(startDate.getUTCFullYear(), startDate.getUTCMonth() + 1, 0, 23, 59, 59, 999); // Last day of last month
      break;
    case 'este año': // this year
      startDate = new Date(Date.UTC(now.getUTCFullYear(), 0, 1, 0, 0, 0));
      endDate = endOfDay(now);
      break;
    case 'el año pasado': // last year
      startDate = new Date(Date.UTC(now.getUTCFullYear() - 1, 0, 1, 0, 0, 0));
      endDate = new Date(Date.UTC(now.getUTCFullYear() - 1, 11, 31, 23, 59, 59, 999));
      break;
    default:
      // If the period is not recognized, return a broad range or an error
      return {}; // No date filters
  }

  return {
    created_at_min: startDate.toISOString(),
    created_at_max: endDate.toISOString(),
  };
}


export async function GET(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const period = searchParams.get('period');

  if (!period) {
    return NextResponse.json({ status: "error", message: "The time period is mandatory to get the sales summary." }, { status: 400 });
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

    // Get the date range based on the period
    const dateRange = getDateRange(period);

    // Shopify API parameters for filtering orders
    // We will use status=any to include all orders for the sales calculation.
    // financial_status=paid to only get paid revenue.
    const queryParams = new URLSearchParams({
      status: 'any', // Get all orders to calculate total volume
      financial_status: 'paid', // Only orders that have been paid
      limit: '250', // Shopify API default max is 250, might need pagination for very large stores
      // created_at_min: '2024-01-01T00:00:00-00:00', // Example
    });

    if (dateRange.created_at_min) {
      queryParams.append('created_at_min', dateRange.created_at_min);
    }
    if (dateRange.created_at_max) {
      queryParams.append('created_at_max', dateRange.created_at_max);
    }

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
      console.error(`Shopify API error (${response.status}) fetching sales summary for user ${userId}:`, errorData);
      return NextResponse.json({ status: "error", message: `Error fetching Shopify sales summary: ${errorData.errors ? JSON.stringify(errorData.errors) : (errorData.error_description || 'Unknown Shopify error.')}` }, { status: 200 });
    }

    const data = await response.json();
    const orders = data.orders || [];

    if (orders.length === 0) {
      return NextResponse.json({ status: "success", message: `No paid sales found for the period "${period}".` }, { status: 200 });
    }

    let totalSales = 0;
    let totalOrders = 0;

    // Calculate sales and number of orders
    orders.forEach((order: any) => {
      totalSales += parseFloat(order.total_price);
      totalOrders += 1;
    });

    const averageOrderValue = totalOrders > 0 ? totalSales / totalOrders : 0;
    const currency = orders[0]?.currency || 'USD'; // Assumes currency from the first order or USD by default

    return NextResponse.json({
      status: "success",
      message: `Sales summary for "${period}": Total Revenue: ${totalSales.toFixed(2)} ${currency}, Number of Orders: ${totalOrders}, Average Order Value: ${averageOrderValue.toFixed(2)} ${currency}.`,
      data: {
        total_sales: totalSales.toFixed(2),
        total_orders: totalOrders,
        average_order_value: averageOrderValue.toFixed(2),
        currency: currency,
        period: period
      }
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Unexpected error fetching Shopify sales summary for user ${userId}:`, e.message);
    return NextResponse.json({ status: "error", message: `Unexpected error: ${e.message}. Could not retrieve Shopify sales summary.` }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}