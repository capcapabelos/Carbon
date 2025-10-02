import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';

// ✨ IMPORTACIÓN CLAVE: Importamos el cliente GraphQL
import { getShopifyGqlClient } from '@/utils/shopifyGqlClient';

// ⚠️ NOTA: El endpoint REST para órdenes usa 'status' (any, open, closed).
// GraphQL usa el argumento 'query' con filtros específicos.
// Aquí usaremos 'query: "status:open"' o "status:closed" o no enviaremos query si es 'any'.

// Consulta GraphQL para obtener órdenes. Usamos 'first' para limitar y 'query' para filtrar.
const ORDERS_QUERY = `
  query getOrders($limit: Int!, $query: String) {
    orders(first: $limit, query: $query) {
      edges {
        node {
          id
          name
          createdAt
          email
          totalPriceSet {
            shopMoney {
              amount
              currencyCode
            }
          }
          displayFinancialStatus
          displayFulfillmentStatus
          lineItems(first: 50) {
            edges {
              node {
                title
                quantity
              }
            }
          }
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

export async function GET(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const status = searchParams.get('status') || 'any';
  const limit = parseInt(searchParams.get('limit') || '5', 10);

  // Validación de límite (se mantiene)
  if (isNaN(limit) || limit <= 0 || limit > 250) {
    return NextResponse.json({ status: "error", message: "The order limit must be a number between 1 and 250." }, { status: 400 });
  }

  try {
    // 1. Obtener la conexión (se mantiene)
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token, shop_domain')
      .eq('user_id', userId)
      .eq('service_type', 'shopify')
      .single();

    if (fetchError || !connectionData || !connectionData.access_token || !connectionData.shop_domain) {
      console.error(`Shopify connection not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "No Shopify connection found for this user. Please connect your Shopify store." }, { status: 200 });
    }

    const { access_token, shop_domain } = connectionData;

    // 2. Definir las variables GraphQL
    let gqlQueryString = '';
    
    // GraphQL no usa 'status=open', sino una query en el argumento 'query'.
    // Los filtros más comunes son: 'status:open' o 'status:closed'.
    if (status === 'open' || status === 'closed') {
        gqlQueryString = `status:${status}`;
    } else if (status !== 'any') {
         // Si el status es desconocido, podríamos filtrar por financial_status, etc.
         // Por simplicidad, si no es 'open' o 'closed', lo tratamos como 'any'.
         console.warn(`Unknown status filter "${status}". Fetching all orders.`);
    }

    const variables = {
        limit: limit,
        query: gqlQueryString // Solo incluimos la query si hay un filtro válido
    };
    
    // 3. Inicializar el cliente GraphQL y ejecutar la consulta
    const gqlClient = getShopifyGqlClient(shop_domain, access_token);
    const gqlResponse = await gqlClient(ORDERS_QUERY, variables);
    
    const ordersEdges = gqlResponse.data.orders.edges || [];
    
    const orders = ordersEdges.map((edge: any) => edge.node);

    if (orders.length === 0) {
      return NextResponse.json({ status: "success", message: `No orders found with status "${status}".` }, { status: 200 });
    }

    // 4. Formatear la información de la orden (Adaptada a la estructura GraphQL)
    const formattedOrders = orders.map((order: any) => {
        const lineItemsSummary = order.lineItems.edges.map((edge: any) => 
            `${edge.node.quantity} x ${edge.node.title}`
        ).join(', ');

        return ({
            id: order.id.split('/').pop(), // Convertir GID a ID numérico
            name: order.name, 
            total_price: parseFloat(order.totalPriceSet.shopMoney.amount),
            currency: order.totalPriceSet.shopMoney.currencyCode,
            financial_status: order.displayFinancialStatus,
            fulfillment_status: order.displayFulfillmentStatus || 'UNFULFILLED', 
            created_at: new Date(order.createdAt).toLocaleString('en-US'),
            customer_email: order.email,
            line_items_summary: lineItemsSummary
        });
    });

    const message = `Found ${orders.length} orders with status "${status}":\n\n` +
          formattedOrders.map((order: any) =>
            `Order #${order.name} (ID: ${order.id}): Total: ${order.total_price} ${order.currency}, Financial Status: ${order.financial_status}, Fulfillment Status: ${order.fulfillment_status}, Created: ${order.created_at}. Items: ${order.line_items_summary}.`
          ).join('\n\n');

    return NextResponse.json({
      status: "success",
      message: message,
      data: formattedOrders,
      // Información de paginación útil para el frontend:
      pagination: gqlResponse.data.orders.pageInfo 
    }, { status: 200 });

  } catch (e: any) {
    // 5. Manejo de errores (similar al checkConnection)
    const errorMessage = e.message || 'Unknown error';
    console.error(`Unexpected error fetching Shopify orders for user ${userId}:`, errorMessage);
    
    // Aquí puedes incluir la lógica para invalidar el token si el error es 401/Unauthorized.
    
    return NextResponse.json({ status: "error", message: `Unexpected error: ${errorMessage}. Could not retrieve Shopify orders.` }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}