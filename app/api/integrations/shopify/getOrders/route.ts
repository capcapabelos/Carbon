// app/api/integrations/shopify/getOrders/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
// Eliminamos la importación de SHOPIFY_API_VERSION ya que usaremos el cliente GraphQL
// import { SHOPIFY_API_VERSION } from '@/lib/shopify/config'; 
import { getShopifyGqlClient } from '@/utils/shopifyGqlClient'; // ✅ Importamos el cliente GraphQL

/**
 * Define la consulta GraphQL para obtener órdenes.
 * Usamos 'first' para el límite y un filtro en el campo 'query'.
 */
const GET_ORDERS_QUERY = `
  query GetOrders($first: Int!, $query: String) {
    orders(first: $first, query: $query, sortKey: CREATED_AT, reverse: true) {
      edges {
        node {
          id
          name
          totalPriceSet {
            presentmentMoney {
              amount
              currencyCode
            }
          }
          displayFinancialStatus
          displayFulfillmentStatus
          createdAt
          customer {
            email
          }
          lineItems(first: 50) {
            edges {
              node {
                quantity
                title
              }
            }
          }
        }
      }
    }
  }
`;

/**
 * Maneja la solicitud GET para obtener órdenes de Shopify usando GraphQL.
 */
export async function GET(req: Request) {
  // 1. Validación de usuario y parámetros
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const status = searchParams.get('status') || 'any'; // 'any', 'open', 'closed'
  const limit = parseInt(searchParams.get('limit') || '5', 10); // Máximo 250 en REST, pero GraphQL usa 'first'

  if (isNaN(limit) || limit <= 0 || limit > 250) { 
    return NextResponse.json({ status: "error", message: "The order limit must be a number between 1 and 250." }, { status: 400 });
  }

  try {
    // 2. Obtener la conexión de Shopify (se mantiene igual)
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
    
    // Inicializar el cliente GraphQL
    const shopifyGqlClient = getShopifyGqlClient(shop_domain, access_token);

    // 3. Preparar las variables GraphQL
    let statusQuery = '';
    
    // Mapeo del parámetro 'status' de REST a la sintaxis 'query' de GraphQL
    if (status === 'open') {
      statusQuery = 'status:OPEN';
    } else if (status === 'closed') {
      statusQuery = 'status:CLOSED';
    } 
    // Si 'any' o cualquier otro valor, se omite el filtro de status.

    const variables = {
      first: limit,
      query: statusQuery.trim(),
    };

    console.log(`Fetching Shopify orders using GraphQL query: ${variables.query}`);

    // 4. Llamada a la API de Shopify (GraphQL)
    const gqlResponse = await shopifyGqlClient(GET_ORDERS_QUERY, variables);
    
    // Si la llamada falló, el cliente ya lanzó un error y fue capturado por el catch

    const ordersEdges = gqlResponse.data.orders.edges;

    if (ordersEdges.length === 0) {
      return NextResponse.json({ status: "success", message: `No orders found with status "${status}".` }, { status: 200 });
    }

    // 5. Formatear la respuesta (desenvolviendo los nodos de GraphQL)
    const formattedOrders = ordersEdges.map((edge: any) => {
      const order = edge.node;
      
      const lineItemsSummary = order.lineItems.edges
        .map((itemEdge: any) => `${itemEdge.node.quantity} x ${itemEdge.node.title}`)
        .join(', ');

      return {
        id: order.id,
        name: order.name, 
        // Usamos totalPriceSet para obtener el precio total, que es el estándar en GraphQL
        total_price: parseFloat(order.totalPriceSet.presentmentMoney.amount),
        currency: order.totalPriceSet.presentmentMoney.currencyCode,
        financial_status: order.displayFinancialStatus,
        fulfillment_status: order.displayFulfillmentStatus || 'unfulfilled', 
        created_at: new Date(order.createdAt).toLocaleString('en-US'),
        customer_email: order.customer?.email || 'N/A', // Usamos encadenamiento opcional para el cliente
        line_items_summary: lineItemsSummary
      };
    });

    // 6. Respuesta final
    const message = `Found ${formattedOrders.length} orders with status "${status}":\n\n` +
                     formattedOrders.map((order: any) =>
                       `Order #${order.name} (ID: ${order.id}): Total: ${order.total_price} ${order.currency}, Financial Status: ${order.financial_status}, Fulfillment Status: ${order.fulfillment_status}, Created: ${order.created_at}. Items: ${order.line_items_summary}.`
                     ).join('\n\n');

    return NextResponse.json({
      status: "success",
      message: message,
      data: formattedOrders
    }, { status: 200 });

  } catch (e: any) {
    // El cliente GraphQL maneja los errores HTTP y API, los relanzamos aquí.
    console.error(`Unexpected error fetching Shopify orders for user ${userId}:`, e.message);
    return NextResponse.json({ status: "error", message: `Unexpected error: ${e.message}. Could not retrieve Shopify orders.` }, { status: 200 });
  }
}

/**
 * Maneja la solicitud POST para este endpoint (método no permitido).
 */
export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}