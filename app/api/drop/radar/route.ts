// app/api/drop/radar/route.ts

import { NextResponse } from 'next/server';
// Importa el cliente de Supabase que acabas de configurar
import supabaseAdmin from '@/lib/db/client'; // ASEGÚRATE DE QUE ESTA RUTA ES CORRECTA
// import OpenAI from 'openai'; // Descomentar si usas OpenAI

// --- Definiciones de Tipos de Datos (Interfaces) ---
// Estas interfaces deben coincidir con las columnas de tus tablas en Supabase
interface ProductData {
  id: number;
  image: string;
  name: string;
  niche: string;
  estimated_sales: string; // O number, si cambias el tipo en DB
  engagement: string;
  trend: string;
  link: string;
}

interface AdsData {
  id: number;
  platform: string;
  type: string;
  spend: string; // O number
  engagement: string;
  creative: string;
  link: string;
}

interface StoreData {
  id: number;
  logo: string;
  name: string;
  niche: string;
  estimated_traffic: string; // O number
  apps: string[];
  link: string;
}

type RadarDataType = ProductData[] | AdsData[] | StoreData[];

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const activeTab = searchParams.get('tab') || 'products';
    const searchTerm = searchParams.get('search') || '';
    const category = searchParams.get('category') || '';
    const salesRange = searchParams.get('sales') || ''; // Ej: "10k-50k"

    console.log(`Recibiendo solicitud para el Radar:
      Tab: ${activeTab},
      Búsqueda: ${searchTerm},
      Categoría: ${category},
      Rango de Ventas: ${salesRange}`
    );

    let data: RadarDataType = [];

    switch (activeTab) {
      case 'products':
        // --- Consulta real a Supabase para productos ---
        let productQuery = supabaseAdmin
          .from('products') // Nombre de tu tabla en Supabase
          .select('*'); // Selecciona todas las columnas

        // Aplicar filtros
        if (searchTerm) {
          // Busca en nombre o nicho (ajusta según tus columnas)
          productQuery = productQuery.or(`name.ilike.%${searchTerm}%,niche.ilike.%${searchTerm}%`);
        }
        if (category) {
          productQuery = productQuery.eq('niche', category);
        }
        if (salesRange) {
            // Lógica para filtrar por rango de ventas (asumiendo formato string como "$Xk" o "X")
            // Esto es un ejemplo BÁSICO. Idealmente, estimated_sales debería ser NUMERIC.
            // Si es NUMERIC, harías: .gte('estimated_sales', minVal).lte('estimated_sales', maxVal)
            const [min, max] = salesRange.split('-').map(s => parseInt(s.replace(/\$|k/g, '')) * (s.includes('k') ? 1000 : 1));
            // Ejemplo de filtro muy básico para string, se recomienda cambiar a numérico en DB:
            // productQuery = productQuery.or(`estimated_sales.gte.${min},estimated_sales.lte.${max}`); // Esto solo si estimated_sales es NUMERIC
            // Para TEXT como está, tendrías que filtrar después de traer los datos o usar funciones PostgreSQL complejas
            // Por simplicidad en este ejemplo, si es texto, solo podemos hacer un filtro básico de búsqueda,
            // o lo más sensato es cambiar 'estimated_sales' a NUMERIC en tu tabla de Supabase.
            // Para el ejemplo actual con TEXT, no lo aplicaremos directamente aquí,
            // ya que el filtro .or() con números en texto es complicado.
            // Mejorar esto es el "siguiente paso inmediato" que te comentaba antes.
        }

        const { data: productsData, error: productsError } = await productQuery;

        if (productsError) {
          console.error('Error fetching products from Supabase:', productsError);
          throw new Error('No se pudieron cargar los productos.');
        }
        data = productsData as ProductData[];
        break;

      case 'ads':
        // --- Consulta real a Supabase para anuncios ---
        let adQuery = supabaseAdmin
          .from('ads')
          .select('*');

        if (searchTerm) {
          adQuery = adQuery.ilike('creative', `%${searchTerm}%`);
          // Podrías añadir más campos para buscar, ej: .or(`creative.ilike.%${searchTerm}%,platform.ilike.%${searchTerm}%`);
        }

        const { data: adsData, error: adsError } = await adQuery;

        if (adsError) {
          console.error('Error fetching ads from Supabase:', adsError);
          throw new Error('No se pudieron cargar los anuncios.');
        }
        data = adsData as AdsData[];
        break;

      case 'stores':
        // --- Consulta real a Supabase para tiendas ---
        let storeQuery = supabaseAdmin
          .from('stores')
          .select('*');

        if (searchTerm) {
          storeQuery = storeQuery.or(`name.ilike.%${searchTerm}%,niche.ilike.%${searchTerm}%`);
        }
        if (category) {
          storeQuery = storeQuery.eq('niche', category);
        }

        const { data: storesData, error: storesError } = await storeQuery;

        if (storesError) {
          console.error('Error fetching stores from Supabase:', storesError);
          throw new Error('No se pudieron cargar las tiendas.');
        }
        data = storesData as StoreData[];
        break;

      default:
        data = []; // Caso por defecto si la pestaña no es reconocida
    }

    // Ya no necesitas el retraso simulado si estás obteniendo datos reales
    // await new Promise(resolve => setTimeout(resolve, 500));

    return NextResponse.json({ success: true, data });

  } catch (error: any) {
    console.error('Error en la API de Radar:', error);
    return NextResponse.json(
      { success: false, message: error.message || 'Error interno del servidor.' },
      { status: 500 }
    );
  }
}