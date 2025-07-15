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
  const status = searchParams.get('status') || 'any'; // Default a 'any'
  const limit = parseInt(searchParams.get('limit') || '5', 10); // Default a 5 órdenes, parseado a entero

  if (isNaN(limit) || limit <= 0 || limit > 250) { // Shopify API max limit is 250
    return NextResponse.json({ status: "error", message: "El límite de pedidos debe ser un número entre 1 y 250." }, { status: 400 });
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
      return NextResponse.json({ status: "error", message: "No Shopify connection found for this user. Por favor, conecta tu tienda Shopify." }, { status: 200 });
    }

    const { access_token, shop_domain } = connectionData;
    if (!access_token || !shop_domain) {
      return NextResponse.json({ status: "error", message: "Shopify access token or domain is missing in DB. Por favor, reconecta tu tienda Shopify." }, { status: 200 });
    }

    const queryParams = new URLSearchParams({
      status: status,
      limit: limit.toString(),
      // Considerar añadir 'created_at_min', 'created_at_max' si se desea filtrar por fecha en el futuro
      // fields: 'id,name,total_price,financial_status,fulfillment_status,created_at,line_items' // Campos para limitar la respuesta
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
      return NextResponse.json({ status: "error", message: `Error al obtener pedidos de Shopify: ${errorData.errors ? JSON.stringify(errorData.errors) : (errorData.error_description || 'Error desconocido de Shopify.')}` }, { status: 200 });
    }

    const data = await response.json();
    const orders = data.orders || [];

    if (orders.length === 0) {
      return NextResponse.json({ status: "success", message: `No se encontraron pedidos con estado "${status}".` }, { status: 200 });
    }

    // Formatear la información de los pedidos para el LLM
    const formattedOrders = orders.map((order: any) => ({
      id: order.id,
      name: order.name, // #Pedido
      total_price: parseFloat(order.total_price),
      currency: order.currency,
      financial_status: order.financial_status,
      fulfillment_status: order.fulfillment_status || 'unfulfilled', // Por defecto si es null
      created_at: new Date(order.created_at).toLocaleString('es-ES'),
      customer_email: order.email,
      line_items_summary: order.line_items.map((item: any) => `${item.quantity} x ${item.title}`).join(', ')
    }));

    const message = `Se encontraron ${orders.length} pedidos con estado "${status}":\n\n` +
                    formattedOrders.map((order: any) =>
                      `Pedido #${order.name} (ID: ${order.id}): Total: ${order.total_price} ${order.currency}, Estado Financiero: ${order.financial_status}, Estado de Cumplimiento: ${order.fulfillment_status}, Creado: ${order.created_at}. Artículos: ${order.line_items_summary}.`
                    ).join('\n\n');

    return NextResponse.json({
      status: "success",
      message: message,
      data: formattedOrders
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Error inesperado al obtener pedidos de Shopify para user ${userId}:`, e.message);
    return NextResponse.json({ status: "error", message: `Error inesperado: ${e.message}. No se pudieron obtener los pedidos de Shopify.` }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}