import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';

// Importamos el cliente GraphQL
import { getShopifyGqlClient } from '@/utils/shopifyGqlClient';

// Consulta GraphQL para buscar productos por título y obtener detalles clave
const SEARCH_PRODUCTS_QUERY = `
  query searchProducts($limit: Int!, $query: String) {
    products(first: $limit, query: $query) {
      edges {
        node {
          id
          title
          status
          variants(first: 1) { # Solo necesitamos la primera variante para el precio/SKU
            edges {
              node {
                price
                sku
              }
            }
          }
        }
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
  const query = searchParams.get('query'); // The product search string

  if (!query || typeof query !== 'string' || query.trim() === '') {
    return NextResponse.json({ status: "error", message: "The search query is mandatory and must be a string." }, { status: 400 });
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
    // GraphQL usa 'title:*search term*' en el argumento 'query' para la búsqueda por título.
    const gqlQueryString = `title:*${query.trim()}*`;
    
    // El límite de resultados lo fijamos a un valor razonable (ej. 10 para una búsqueda inicial)
    const variables = {
        limit: 10, 
        query: gqlQueryString
    }; 
    
    // 3. Inicializar el cliente GraphQL y ejecutar la consulta
    const gqlClient = getShopifyGqlClient(shop_domain, access_token);
    const gqlResponse = await gqlClient(SEARCH_PRODUCTS_QUERY, variables);
    
    const productsEdges = gqlResponse.data.products.edges || [];
    const products = productsEdges.map((edge: any) => edge.node);

    if (products.length === 0) {
      return NextResponse.json({ status: "success", message: `No products were found matching the search: "${query}".` }, { status: 200 });
    }

    // 4. Formatear la información de los productos (Adaptada a la estructura GraphQL)
    const formattedProducts = products.map((product: any) => {
        const firstVariantNode = product.variants.edges[0]?.node;

        return ({
            id: product.id.split('/').pop(), // Convertir GID a ID numérico
            title: product.title,
            status: product.status,
            first_variant_price: firstVariantNode ? parseFloat(firstVariantNode.price) : null,
            first_variant_sku: firstVariantNode ? firstVariantNode.sku : null,
        });
    });

    // 5. Construcción del mensaje de respuesta (se adapta a la nueva estructura)
    let message = `Found ${products.length} products matching "${query}":\n\n`;
    formattedProducts.forEach((p: any) => {
      message += `- Title: "${p.title}" (ID: ${p.id}, Status: ${p.status}`;
      if (p.first_variant_price) message += `, Price: ${p.first_variant_price}`;
      if (p.first_variant_sku) message += `, SKU: ${p.first_variant_sku}`;
      message += `)\n`;
    });

    return NextResponse.json({
      status: "success",
      message: message,
      data: formattedProducts
    }, { status: 200 });

  } catch (e: any) {
    // Manejo de errores (similar a los demás handlers)
    console.error(`Unexpected error searching products on Shopify for user ${userId}:`, e.message);
    return NextResponse.json({ status: "error", message: `Unexpected error: ${e.message}. Could not search for products on Shopify.` }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}