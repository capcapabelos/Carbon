import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';

// Importamos el cliente GraphQL
import { getShopifyGqlClient } from '@/utils/shopifyGqlClient';

// Consulta GraphQL para obtener las órdenes en un rango de tiempo para calcular métricas.
// Usamos 'query' para filtrar por fecha y financial_status.
const SALES_SUMMARY_QUERY = `
  query getSalesSummary($limit: Int!, $query: String) {
    orders(first: $limit, query: $query) {
      edges {
        node {
          totalPriceSet {
            shopMoney {
              amount
              currencyCode
            }
          }
          displayFinancialStatus
        }
      }
    }
  }
`;

// Función auxiliar para obtener el rango de fechas en formato ISO para GraphQL
function getDateRange(period: string): { created_at_min?: string; created_at_max?: string; error?: string } {
    const now = new Date();
    let startDate: Date;
    let endDate: Date;

    // Función auxiliar para obtener el inicio y fin de un día en UTC, asegurando formato ISO
    const startOfDayUTC = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0));
    const endOfTodayUTC = () => new Date(); // Usamos la hora actual para el fin del rango, ya que es el límite superior.
    
    // Normalizamos 'now' a medianoche del día actual en UTC para cálculos consistentes
    const todayStart = startOfDayUTC(now);

    switch (period) {
        case 'hoy': // today
            startDate = startOfDayUTC(now);
            endDate = endOfTodayUTC();
            break;
        case 'ayer': // yesterday
            startDate = new Date(todayStart);
            startDate.setDate(todayStart.getDate() - 1);
            endDate = startOfDayUTC(now); // El fin es justo el inicio de hoy
            break;
        case 'últimos 7 días': // last 7 days (incluyendo hoy)
            startDate = new Date(todayStart);
            startDate.setDate(todayStart.getDate() - 7);
            endDate = endOfTodayUTC();
            break;
        case 'este mes': // this month
            startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0));
            endDate = endOfTodayUTC();
            break;
        case 'el mes pasado': // last month
            startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1, 0, 0, 0));
            endDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0, 23, 59, 59, 999));
            break;
        case 'este año': // this year
            startDate = new Date(Date.UTC(now.getUTCFullYear(), 0, 1, 0, 0, 0));
            endDate = endOfTodayUTC();
            break;
        case 'el año pasado': // last year
            startDate = new Date(Date.UTC(now.getUTCFullYear() - 1, 0, 1, 0, 0, 0));
            endDate = new Date(Date.UTC(now.getUTCFullYear(), 0, 1, 0, 0, 0)); // Fin justo antes del 1ro de Enero de este año
            break;
        default:
            return { error: "Periodo de tiempo no reconocido." }; 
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
        // 1. Obtener la conexión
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

        // 2. Obtener el rango de fechas y validar
        const dateRange = getDateRange(period);
        if (dateRange.error) {
             return NextResponse.json({ status: "error", message: dateRange.error }, { status: 400 });
        }

        // 3. Construir la cadena de filtro GraphQL (query)
        // Filtramos por fecha y por estado financiero pagado
        const gqlQueryFilters: string[] = ['financial_status:paid'];
        
        if (dateRange.created_at_min) {
            gqlQueryFilters.push(`created_at:>=${dateRange.created_at_min}`);
        }
        if (dateRange.created_at_max) {
            // Usamos un filtro de tiempo justo antes del max, o usamos el max tal cual.
            gqlQueryFilters.push(`created_at:<=${dateRange.created_at_max}`);
        }

        const gqlQueryString = gqlQueryFilters.join(' AND ');
        
        // 4. Inicializar el cliente GraphQL y definir variables
        const gqlClient = getShopifyGqlClient(shop_domain, access_token);
        
        // Usamos un límite alto (250 es el límite REST, GraphQL puede manejar más con paginación)
        // Para este sumario, usaremos 250 para evitar la complejidad de la paginación múltiple en una sola solicitud.
        const variables = { 
            limit: 250, 
            query: gqlQueryString 
        }; 

        // 5. Ejecutar la Consulta GraphQL
        const gqlResponse = await gqlClient(SALES_SUMMARY_QUERY, variables);
        
        const ordersEdges = gqlResponse.data.orders.edges || [];
        
        const orders = ordersEdges.map((edge: any) => edge.node);

        if (orders.length === 0) {
            return NextResponse.json({ status: "success", message: `No paid sales found for the period "${period}".` }, { status: 200 });
        }

        let totalSales = 0;
        let totalOrders = 0;
        const currency = orders[0]?.totalPriceSet.shopMoney.currencyCode || 'USD'; 

        // 6. Calcular métricas
        orders.forEach((order: any) => {
            // Solo procesamos órdenes pagadas, que ya están filtradas por la query
            totalSales += parseFloat(order.totalPriceSet.shopMoney.amount);
            totalOrders += 1;
        });

        const averageOrderValue = totalOrders > 0 ? totalSales / totalOrders : 0;

        // 7. Devolver el resumen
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
        // Manejo de errores (similar a los demás handlers)
        console.error(`Unexpected error fetching Shopify sales summary for user ${userId}:`, e.message);
        return NextResponse.json({ status: "error", message: `Unexpected error: ${e.message}. Could not retrieve Shopify sales summary.` }, { status: 200 });
    }
}

export async function POST() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}