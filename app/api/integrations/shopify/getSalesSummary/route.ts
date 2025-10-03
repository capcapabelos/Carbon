// app/api/integrations/shopify/getSalesSummary/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
// Eliminamos la importación de SHOPIFY_API_VERSION
import { getShopifyGqlClient } from '@/utils/shopifyGqlClient'; // ✅ Importamos el cliente GraphQL

/**
 * Define la consulta GraphQL para obtener órdenes con el total y la moneda.
 * Es crucial usar 'first' con un valor alto (250) para obtener la mayor cantidad de datos posible.
 */
const SALES_SUMMARY_QUERY = `
  query SalesSummary($first: Int!, $query: String) {
    orders(first: $first, query: $query, sortKey: CREATED_AT, reverse: true) {
      edges {
        node {
          id
          totalPriceSet {
            presentmentMoney {
              amount
              currencyCode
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

// Auxiliary function to get start and end dates based on the period
// Esta función auxiliar se mantiene sin cambios
function getDateRange(period: string): { created_at_min?: string; created_at_max?: string } {
  const now = new Date();
  let startDate: Date;
  let endDate: Date;

  const startOfDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0));
  const endOfDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 23, 59, 59, 999));

  switch (period.toLowerCase()) {
    case 'hoy': // today
      startDate = startOfDay(now);
      endDate = endOfDay(now);
      break;
    case 'ayer': // yesterday
      startDate = new Date(now);
      startDate.setDate(now.getDate() - 1);
      startDate = startOfDay(startDate);
      endDate = endOfDay(startDate); 
      break;
    case 'últimos 7 días': // last 7 days
      startDate = new Date(now);
      startDate.setDate(now.getDate() - 7);
      startDate = startOfDay(startDate);
      endDate = endOfDay(now);
      break;
    case 'este mes': // this month
      startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0));
      endDate = endOfDay(now);
      break;
    case 'el mes pasado': // last month
      startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1, 0, 0, 0));
      endDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0, 23, 59, 59, 999)); // Last day of last month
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
      return {}; 
  }

  // Shopify GraphQL requiere el formato ISO 8601 para la fecha, que es lo que toISOString() genera.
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
    // 1. Obtener la conexión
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
    
    const shopifyGqlClient = getShopifyGqlClient(shop_domain, access_token);

    // 2. Generar el rango de fechas y la cadena de consulta GraphQL
    const dateRange = getDateRange(period);
    
    // Filtro para el estado financiero (solo pagado) y el rango de fechas.
    let queryFilter = 'financial_status:PAID';

    if (dateRange.created_at_min) {
      // Formato GraphQL: created_at:>='2024-01-01T00:00:00Z'
      queryFilter += ` created_at:>=${dateRange.created_at_min}`;
    }
    if (dateRange.created_at_max) {
      queryFilter += ` created_at:<=${dateRange.created_at_max}`;
    }

    // Usamos el límite máximo de 'first' para GraphQL (250)
    const variables = {
      first: 250, 
      query: queryFilter,
    };

    console.log(`Fetching Shopify sales summary using GraphQL filter: ${variables.query}`);
    
    // 3. Llamada a la API de Shopify (GraphQL)
    const gqlResponse = await shopifyGqlClient(SALES_SUMMARY_QUERY, variables);
    const ordersEdges = gqlResponse.data.orders.edges;

    // NOTA: Para tiendas con más de 250 órdenes, se requeriría paginación (usando pageInfo.endCursor
    // y llamando la API en bucle), pero para esta implementación inicial, asumimos el límite de 250 es suficiente.
    
    const orders = ordersEdges.map((edge: any) => edge.node);

    if (orders.length === 0) {
      return NextResponse.json({ status: "success", message: `No paid sales found for the period "${period}".` }, { status: 200 });
    }

    // 4. Calcular el resumen de ventas (Lógica local, se mantiene igual)
    let totalSales = 0;
    let totalOrders = 0;
    let currency = 'USD'; // Valor predeterminado

    orders.forEach((order: any) => {
      // Acceso a los datos usando la nueva estructura GraphQL
      const priceAmount = order.totalPriceSet?.presentmentMoney?.amount;
      const priceCurrency = order.totalPriceSet?.presentmentMoney?.currencyCode;

      if (priceAmount) {
        totalSales += parseFloat(priceAmount);
        totalOrders += 1;
        // Asume la moneda del primer pedido encontrado
        if (totalOrders === 1 && priceCurrency) {
          currency = priceCurrency;
        }
      }
    });

    const averageOrderValue = totalOrders > 0 ? totalSales / totalOrders : 0;

    // 5. Respuesta final
    const message = `Sales summary for "${period}": Total Revenue: ${totalSales.toFixed(2)} ${currency}, Number of Orders: ${totalOrders}, Average Order Value: ${averageOrderValue.toFixed(2)} ${currency}.`;

    return NextResponse.json({
      status: "success",
      message: message,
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