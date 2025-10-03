// app/api/integrations/shopify/searchProduct/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
// Eliminamos la importación de SHOPIFY_API_VERSION
import { getShopifyGqlClient } from '@/utils/shopifyGqlClient'; // ✅ Importamos el cliente GraphQL

/**
 * Define la consulta GraphQL para buscar productos.
 * Usamos 'first: 20' como límite y el campo 'query' para la búsqueda por título.
 */
const SEARCH_PRODUCTS_QUERY = `
  query SearchProducts($first: Int!, $query: String!) {
    products(first: $first, query: $query) {
      edges {
        node {
          id
          title
          status
          # Solicitamos la primera variante para obtener el precio y SKU
          variants(first: 1) {
            edges {
              node {
                price
                sku
                inventoryQuantity
              }
            }
          }
        }
      }
    }
  }
`;

/**
 * Maneja la solicitud GET para buscar productos de Shopify usando GraphQL.
 */
export async function GET(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const query = searchParams.get('query'); // La cadena de búsqueda del producto

  if (!query || typeof query !== 'string' || query.trim() === '') {
    return NextResponse.json({ status: "error", message: "The search query is mandatory and must be a string." }, { status: 400 });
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

    // 2. Preparar las variables GraphQL
    
    // En GraphQL, la cadena de búsqueda debe pasarse al argumento 'query'. 
    // Para buscar por título, la sintaxis es 'title:*"search term"*'.
    // Usaremos solo la cadena de búsqueda simple, ya que Shopify aplica el filtro de forma amplia por defecto.
    const searchQuery = query.trim();

    const variables = {
      first: 20, // Límite de resultados
      query: searchQuery, 
    };

    console.log(`Searching Shopify products using GraphQL filter: ${variables.query}`);

    // 3. Llamada a la API de Shopify (GraphQL)
    const gqlResponse = await shopifyGqlClient(SEARCH_PRODUCTS_QUERY, variables);
    const productsEdges = gqlResponse.data.products.edges;
    
    const products = productsEdges.map((edge: any) => edge.node);

    if (products.length === 0) {
      return NextResponse.json({ status: "success", message: `No products were found matching the search: "${query}".` }, { status: 200 });
    }

    // 4. Formatear la información de los productos encontrados
    const formattedProducts = products.map((product: any) => {
      // Acceso seguro a la primera variante (que siempre debe existir si el producto existe)
      const firstVariantNode = product.variants.edges[0]?.node;
      
      const price = firstVariantNode?.price ? parseFloat(firstVariantNode.price) : null;
      const sku = firstVariantNode?.sku || null;
      const inventory = firstVariantNode?.inventoryQuantity || null;

      return {
        id: product.id,
        title: product.title,
        status: product.status,
        first_variant_price: price,
        first_variant_sku: sku,
        first_variant_inventory: inventory,
      };
    });

    // 5. Construir el mensaje de respuesta
    let message = `Found ${formattedProducts.length} products matching "${query}":\n\n`;
    formattedProducts.forEach((p: any) => {
      message += `- Title: "${p.title}" (ID GID: ${p.id}, Status: ${p.status}`;
      if (p.first_variant_price) message += `, Price: ${p.first_variant_price}`;
      if (p.first_variant_sku) message += `, SKU: ${p.first_variant_sku}`;
      if (p.first_variant_inventory !== null) message += `, Stock: ${p.first_variant_inventory}`;
      message += `)\n`;
    });

    return NextResponse.json({
      status: "success",
      message: message,
      data: formattedProducts
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Unexpected error searching products on Shopify for user ${userId}:`, e.message);
    return NextResponse.json({ status: "error", message: `Unexpected error: ${e.message}. Could not search for products on Shopify.` }, { status: 200 });
  }
}

/**
 * Maneja la solicitud POST para este endpoint (método no permitido).
 */
export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}