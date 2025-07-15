// app/api/integrations/shopify/getSalesSummary/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import { SHOPIFY_API_VERSION } from '@/lib/shopify/config';

// Función auxiliar para obtener las fechas de inicio y fin basadas en el período
function getDateRange(period: string): { created_at_min?: string; created_at_max?: string } {
  const now = new Date();
  let startDate: Date;
  let endDate: Date;

  // Normalizar la fecha a la zona horaria de Shopify (UTC, si no se especifica) o la hora local de la tienda.
  // Para simplicidad, usaremos UTC y solo consideraremos el día.
  const startOfDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0));
  const endOfDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 23, 59, 59, 999));

  switch (period) {
    case 'hoy':
      startDate = startOfDay(now);
      endDate = endOfDay(now);
      break;
    case 'ayer':
      startDate = new Date(now);
      startDate.setDate(now.getDate() - 1);
      startDate = startOfDay(startDate);
      endDate = endOfDay(startDate); // Ayer termina al final del día de ayer
      break;
    case 'últimos 7 días':
      startDate = new Date(now);
      startDate.setDate(now.getDate() - 7);
      startDate = startOfDay(startDate);
      endDate = endOfDay(now);
      break;
    case 'este mes':
      startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0));
      endDate = endOfDay(now); // Hasta el final del día de hoy en el mes actual
      break;
    case 'el mes pasado':
      startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1, 0, 0, 0));
      endDate = new Date(startDate.getUTCFullYear(), startDate.getUTCMonth() + 1, 0, 23, 59, 59, 999); // Último día del mes pasado
      break;
    case 'este año':
      startDate = new Date(Date.UTC(now.getUTCFullYear(), 0, 1, 0, 0, 0));
      endDate = endOfDay(now);
      break;
    case 'el año pasado':
      startDate = new Date(Date.UTC(now.getUTCFullYear() - 1, 0, 1, 0, 0, 0));
      endDate = new Date(Date.UTC(now.getUTCFullYear() - 1, 11, 31, 23, 59, 59, 999));
      break;
    default:
      // Si el período no es reconocido, devolver un rango amplio o un error
      return {}; // Sin filtros de fecha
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
    return NextResponse.json({ status: "error", message: "El período de tiempo es obligatorio para obtener el resumen de ventas." }, { status: 400 });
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

    // Obtener el rango de fechas basado en el período
    const dateRange = getDateRange(period);

    // Parámetros de la API de Shopify para filtrar pedidos
    // Usaremos status=any para incluir todos los pedidos para el cálculo de ventas.
    // financial_status=paid para obtener solo los ingresos pagados.
    const queryParams = new URLSearchParams({
      status: 'any', // Obtener todos los pedidos para calcular el volumen total
      financial_status: 'paid', // Solo pedidos que han sido pagados
      limit: '250', // Shopify API default max is 250, might need pagination for very large stores
      // created_at_min: '2024-01-01T00:00:00-00:00', // Ejemplo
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
      return NextResponse.json({ status: "error", message: `Error al obtener el resumen de ventas de Shopify: ${errorData.errors ? JSON.stringify(errorData.errors) : (errorData.error_description || 'Error desconocido de Shopify.')}` }, { status: 200 });
    }

    const data = await response.json();
    const orders = data.orders || [];

    if (orders.length === 0) {
      return NextResponse.json({ status: "success", message: `No se encontraron ventas pagadas para el período "${period}".` }, { status: 200 });
    }

    let totalSales = 0;
    let totalOrders = 0;

    // Calcular ventas y número de pedidos
    orders.forEach((order: any) => {
      totalSales += parseFloat(order.total_price);
      totalOrders += 1;
    });

    const averageOrderValue = totalOrders > 0 ? totalSales / totalOrders : 0;
    const currency = orders[0]?.currency || 'USD'; // Asume la moneda del primer pedido o USD por defecto

    return NextResponse.json({
      status: "success",
      message: `Resumen de ventas para "${period}": Ingresos Totales: ${totalSales.toFixed(2)} ${currency}, Número de Pedidos: ${totalOrders}, Valor Medio del Pedido: ${averageOrderValue.toFixed(2)} ${currency}.`,
      data: {
        total_sales: totalSales.toFixed(2),
        total_orders: totalOrders,
        average_order_value: averageOrderValue.toFixed(2),
        currency: currency,
        period: period
      }
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Error inesperado al obtener el resumen de ventas de Shopify para user ${userId}:`, e.message);
    return NextResponse.json({ status: "error", message: `Error inesperado: ${e.message}. No se pudo obtener el resumen de ventas de Shopify.` }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}