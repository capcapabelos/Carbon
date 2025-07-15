// app/api/integrations/shopify/searchProduct/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import { SHOPIFY_API_VERSION } from '@/lib/shopify/config';

export async function GET(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const query = searchParams.get('query'); // La cadena de búsqueda del producto

  if (!query || typeof query !== 'string' || query.trim() === '') {
    return NextResponse.json({ status: "error", message: "La consulta de búsqueda es obligatoria y debe ser una cadena de texto." }, { status: 400 });
  }

  try {
    // 1. Obtener el access_token y shop_domain del usuario desde Supabase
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

    // 2. Realizar la llamada GET a la API de Shopify para buscar productos por título
    // Usaremos el parámetro 'title' para una búsqueda simple por nombre.
    // También se podría usar el parámetro 'query' para una búsqueda más avanzada (ej: 'query=title:camisa status:active')
    const shopifyApiUrl = `https://${shop_domain}/admin/api/${SHOPIFY_API_VERSION}/products.json?title=${encodeURIComponent(query)}`;
    // Alternativa más potente: products.json?query=title:"${encodeURIComponent(query)}"* (para búsqueda "contiene")
    // O si quieres que devuelva pocos campos para ser ligero: &fields=id,title

    console.log(`Searching Shopify products from: ${shopifyApiUrl}`);

    const response = await fetch(shopifyApiUrl, {
      method: 'GET',
      headers: {
        'X-Shopify-Access-Token': access_token,
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      const errorData = await response.json();
      console.error(`Shopify API error (${response.status}) searching products for user ${userId}:`, errorData);
      return NextResponse.json({ status: "error", message: `Error al buscar productos en Shopify: ${errorData.errors ? JSON.stringify(errorData.errors) : (errorData.error_description || 'Error desconocido de Shopify.')}` }, { status: 200 });
    }

    const data = await response.json();
    const products = data.products || [];

    if (products.length === 0) {
      return NextResponse.json({ status: "success", message: `No se encontraron productos que coincidan con la búsqueda: "${query}".` }, { status: 200 });
    }

    // 3. Formatear la información de los productos encontrados para el LLM
    const formattedProducts = products.map((product: any) => ({
      id: product.id,
      title: product.title,
      status: product.status,
      // Puedes añadir más campos útiles como precio de la primera variante, SKU, etc.
      first_variant_price: product.variants && product.variants.length > 0 ? parseFloat(product.variants[0].price) : null,
      first_variant_sku: product.variants && product.variants.length > 0 ? product.variants[0].sku : null,
    }));

    let message = `Se encontraron ${products.length} productos que coinciden con "${query}":\n\n`;
    formattedProducts.forEach((p: any) => {
      message += `- Título: "${p.title}" (ID: ${p.id}, Estado: ${p.status}`;
      if (p.first_variant_price) message += `, Precio: ${p.first_variant_price}`;
      if (p.first_variant_sku) message += `, SKU: ${p.first_variant_sku}`;
      message += `)\n`;
    });

    return NextResponse.json({
      status: "success",
      message: message,
      data: formattedProducts
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Error inesperado al buscar productos en Shopify para user ${userId}:`, e.message);
    return NextResponse.json({ status: "error", message: `Error inesperado: ${e.message}. No se pudieron buscar productos en Shopify.` }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}