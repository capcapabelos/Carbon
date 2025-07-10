// app/api/shopify-tracker/route.ts
import { NextResponse } from 'next/server';
import pool from '@/lib/db/client'; // Importa tu pool de conexión a Neon

// Credenciales y versión de la API de Shopify desde tus variables de entorno
const SHOPIFY_API_KEY = process.env.SHOPIFY_API_KEY;
const SHOPIFY_API_VERSION = process.env.SHOPIFY_API_VERSION || '2024-04'; // Usa tu versión definida

// Tu dominio de tienda real
const YOUR_SHOPIFY_STORE_DOMAIN = 'prueba-storely.myshopify.com';

// Interfaz para un producto simplificado (para los topProducts del tracker)
interface TrackerProduct {
  id: string;
  name: string;
  imageUrl: string;
  price: number;
  sales: number; // Ventas dentro del periodo de seguimiento
}

// Interfaz para los datos de ventas diarias
interface DailySale {
  date: string;
  revenue: number;
  sales: number;
}

// Interfaz para los datos de seguimiento de la tienda/producto
interface TrackerData {
  storeUrl: string;
  storeName: string;
  totalRevenue: number;
  totalSales: number;
  uniqueProducts: number;
  dailySales: DailySale[];
  topProducts: TrackerProduct[];
  storeApps: string[];
  storeTheme: string;
  lastUpdated: string;
  dataType: 'real' | 'mock'; // Añadir para distinguir
}

// Función para obtener el token de acceso de Shopify desde Neon
// ASUNCION: Tienes una tabla llamada 'shopify_stores' con 'store_domain' y 'access_token'
async function getShopifyAccessTokenFromNeon(storeDomain: string): Promise<string | null> {
  try {
    const res = await pool.query(
      `SELECT access_token FROM shopify_stores WHERE store_domain = $1`,
      [storeDomain]
    );
    if (res.rows.length > 0) {
      return res.rows[0].access_token;
    }
    return null;
  } catch (error) {
    console.error("Error al obtener el token de Shopify de Neon:", error);
    return null;
  }
}

// Función para generar datos de ventas diarias simulados (para tiendas de terceros)
const generateMockDailySales = (days: number): DailySale[] => {
  const sales: DailySale[] = [];
  let currentDate = new Date();
  for (let i = 0; i < days; i++) {
    const date = new Date(currentDate);
    date.setDate(currentDate.getDate() - i);
    const revenue = parseFloat((Math.random() * (5000 - 500) + 500).toFixed(2));
    const unitsSold = Math.floor(Math.random() * (100 - 10) + 10);
    sales.unshift({
      date: date.toISOString().split('T')[0],
      revenue: revenue,
      sales: unitsSold,
    });
  }
  return sales;
};

// Función para generar productos principales simulados (para tiendas de terceros)
const generateMockTopProducts = (count: number, storeName: string): TrackerProduct[] => {
  const products: TrackerProduct[] = [];
  const productNames = [
    'Smartwatch Ultra', 'Auriculares Inalámbricos Pro', 'Cámara de Seguridad 4K', 'Robot Aspirador Inteligente',
    'Licuadora Portátil', 'Set de Bandas de Resistencia', 'Lámpara LED de Escritorio', 'Mochila Antirrobo',
    'Teclado Mecánico RGB', 'Mouse Ergonómico Vertical'
  ];
  for (let i = 0; i < count; i++) {
    const id = `${storeName.replace(/\s/g, '-')}-${i + 1}`;
    const name = productNames[Math.floor(Math.random() * productNames.length)];
    const price = parseFloat((Math.random() * (150 - 20) + 20).toFixed(2));
    const sales = Math.floor(Math.random() * (500 - 50) + 50);
    products.push({
      id: id,
      name: `${name} (${id.substring(id.length - 4)})`,
      imageUrl: `https://picsum.photos/id/${(id.charCodeAt(0) + i) % 100}/100/100`,
      price: price,
      sales: sales,
    });
  }
  return products;
};


export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const storeUrl = searchParams.get('storeUrl');

  if (!storeUrl) {
    return NextResponse.json({ message: 'storeUrl parameter is required' }, { status: 400 });
  }

  // Simular un retraso de red
  await new Promise(resolve => setTimeout(resolve, 1000 + Math.random() * 500));

  const normalizedStoreUrl = storeUrl.toLowerCase().replace(/^(https?:\/\/)?/, '');

  // --- LÓGICA PARA DATOS REALES (SI ES TU TIENDA) ---
  if (normalizedStoreUrl === YOUR_SHOPIFY_STORE_DOMAIN) {
    console.log(`Intentando obtener datos REALES para ${normalizedStoreUrl}`);
    try {
      const accessToken = await getShopifyAccessTokenFromNeon(normalizedStoreUrl);

      if (!accessToken) {
        throw new Error(`Token de acceso no encontrado para ${normalizedStoreUrl}`);
      }

      const shopifyAdminApiBase = `https://${normalizedStoreUrl}/admin/api/${SHOPIFY_API_VERSION}`;

      // 1. Obtener pedidos recientes para calcular ventas e ingresos
      const ordersResponse = await fetch(`${shopifyAdminApiBase}/orders.json?status=any&limit=100&fields=total_price,line_items,created_at`, {
        headers: {
          'X-Shopify-Access-Token': accessToken,
        },
      });
      if (!ordersResponse.ok) {
        const errorText = await ordersResponse.text();
        throw new Error(`Error al obtener pedidos de Shopify: ${ordersResponse.status} - ${errorText}`);
      }
      const ordersData = await ordersResponse.json();
      const orders = ordersData.orders;

      let totalRevenue = 0;
      let totalSales = 0;
      const uniqueProductsMap = new Map<string, TrackerProduct>();
      const dailySalesMap = new Map<string, { revenue: number; sales: number }>();

      orders.forEach((order: any) => {
        const orderDate = new Date(order.created_at).toISOString().split('T')[0];
        const revenue = parseFloat(order.total_price);
        
        totalRevenue += revenue;
        totalSales += order.line_items.length; // Cada line_item es una venta unitaria

        // Agregación de ventas diarias
        if (!dailySalesMap.has(orderDate)) {
          dailySalesMap.set(orderDate, { revenue: 0, sales: 0 });
        }
        const currentDailySales = dailySalesMap.get(orderDate)!;
        currentDailySales.revenue += revenue;
        currentDailySales.sales += order.line_items.length;


        // Recopilar top products (simplificado, basándonos en line_items)
        order.line_items.forEach((item: any) => {
          if (!uniqueProductsMap.has(item.product_id)) {
            uniqueProductsMap.set(item.product_id, {
              id: item.product_id,
              name: item.name,
              imageUrl: item.image?.src || 'https://via.placeholder.com/100', // Usar imagen del producto o placeholder
              price: parseFloat(item.price),
              sales: item.quantity,
            });
          } else {
            uniqueProductsMap.get(item.product_id)!.sales += item.quantity;
          }
        });
      });

      // Convertir dailySalesMap a array ordenado y rellenar días sin ventas
      const sortedDailySales: DailySale[] = [];
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30); // Últimos 30 días para el gráfico

      for (let i = 0; i < 30; i++) {
        const date = new Date(thirtyDaysAgo);
        date.setDate(thirtyDaysAgo.getDate() + i);
        const dateString = date.toISOString().split('T')[0];
        sortedDailySales.push({
          date: dateString,
          revenue: dailySalesMap.get(dateString)?.revenue || 0,
          sales: dailySalesMap.get(dateString)?.sales || 0,
        });
      }

      // Ordenar top products por ventas (descendente)
      const topProducts = Array.from(uniqueProductsMap.values())
        .sort((a, b) => b.sales - a.sales)
        .slice(0, 5); // Tomar los 5 principales

      const realData: TrackerData = {
        storeUrl: storeUrl,
        storeName: `Tu Tienda (${YOUR_SHOPIFY_STORE_DOMAIN})`, // Nombre más explícito
        totalRevenue: parseFloat(totalRevenue.toFixed(2)),
        totalSales: totalSales,
        uniqueProducts: uniqueProductsMap.size,
        dailySales: sortedDailySales,
        topProducts: topProducts,
        storeApps: ['Aplicación 1 (Real)', 'Aplicación 2 (Real)'], // No accesible via API, mockeado o scraped
        storeTheme: 'Tema Real (No API)', // No accesible via API, mockeado o scraped
        lastUpdated: new Date().toISOString(),
        dataType: 'real',
      };

      return NextResponse.json(realData, { status: 200 });

    } catch (error: any) {
      console.error(`Error al obtener datos reales de Shopify para ${normalizedStoreUrl}:`, error);
      // Fallback a datos mock si hay un error con la API real
      return getMockTrackerData(storeUrl, `Error API real: ${error.message}`);
    }
  }
  // --- LÓGICA PARA DATOS MOCK (PARA TIENDAS DE TERCEROS O FALLBACK) ---
  else {
    console.log(`Generando datos MOCK para ${normalizedStoreUrl}`);
    return getMockTrackerData(storeUrl);
  }
}

// Función auxiliar para generar datos mock
function getMockTrackerData(storeUrl: string, errorMessage?: string): NextResponse<TrackerData> {
  const seed = storeUrl.length % 10;
  const storeName = `Tienda ${storeUrl.substring(storeUrl.lastIndexOf('/') + 1).replace('.myshopify.com', '').replace('.com', '') || 'Genérica'}`;

  const dailySales = generateMockDailySales(30);
  const topProducts = generateMockTopProducts(5, storeName);
  const totalRevenue = dailySales.reduce((sum, day) => sum + day.revenue, 0);
  const totalSales = dailySales.reduce((sum, day) => sum + day.sales, 0);
  const uniqueProducts = topProducts.length + Math.floor(Math.random() * 10);

  const storeApps = ['Loox Reviews', 'ReConvert Upsell & Cross Sell', 'PageFly Landing Page Builder', 'Klaviyo Email Marketing'];
  const storeTheme = ['Dawn', 'Sense', 'Refresh', 'Craft'][seed % 4];

  const mockData: TrackerData = {
    storeUrl: storeUrl,
    storeName: storeName + (errorMessage ? ` (FALLBACK - ${errorMessage})` : ' (MOCK)'),
    totalRevenue: parseFloat(totalRevenue.toFixed(2)),
    totalSales: totalSales,
    uniqueProducts: uniqueProducts,
    dailySales: dailySales,
    topProducts: topProducts,
    storeApps: storeApps.slice(0, seed % 4 + 1),
    storeTheme: storeTheme,
    lastUpdated: new Date().toISOString(),
    dataType: 'mock',
  };

  return NextResponse.json(mockData, { status: 200 });
}