// app/api/integrations/shopify/getProductDetails/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
// Eliminamos la importación de SHOPIFY_API_VERSION
import { getShopifyGqlClient } from '@/utils/shopifyGqlClient'; // ✅ Importamos el cliente GraphQL

/**
 * Define la consulta GraphQL para obtener detalles de un producto por su ID.
 * Usamos el ID global (GID) para la consulta.
 */
const GET_PRODUCT_DETAILS_QUERY = `
  query GetProductDetails($id: ID!) {
    product(id: $id) {
      id
      title
      vendor
      productType
      status
      createdAt
      updatedAt
      tags
      descriptionHtml # Usamos descriptionHtml en lugar de body_html
      variants(first: 50) {
        edges {
          node {
            id
            title
            sku
            price
            compareAtPrice
            inventoryQuantity # Cantidad de inventario disponible
          }
        }
      }
      images(first: 5) {
        edges {
          node {
            id
            url # Usamos 'url' en lugar de 'src'
          }
        }
      }
    }
  }
`;

/**
 * Maneja la solicitud GET para obtener detalles de un producto de Shopify usando GraphQL.
 */
export async function GET(req: Request) {
  // 1. Validación de usuario y parámetros
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const productId = searchParams.get('productId');

  if (!productId || typeof productId !== 'string' || !/^\d+$/.test(productId)) {
    // Validamos que sea un ID numérico (el formato REST que esperamos)
    return NextResponse.json({ status: "error", message: "The product ID is mandatory and must be a numeric string." }, { status: 400 });
  }

  // ✅ Conversión del ID numérico REST a ID Global (GID) de GraphQL
  const productGid = `gid://shopify/Product/${productId}`;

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
    const variables = {
      id: productGid,
    };

    console.log(`Fetching Shopify product details using GraphQL for GID: ${productGid}`);

    // 4. Llamada a la API de Shopify (GraphQL)
    const gqlResponse = await shopifyGqlClient(GET_PRODUCT_DETAILS_QUERY, variables);
    const product = gqlResponse.data.product;

    if (!product) {
      return NextResponse.json({ status: "success", message: `Product with ID ${productId} not found on Shopify.` }, { status: 200 });
    }

    // 5. Formatear la respuesta (adaptando a la estructura GraphQL)
    
    const variants = product.variants.edges.map((edge: any) => ({
      id: edge.node.id, // GID
      title: edge.node.title,
      price: parseFloat(edge.node.price),
      sku: edge.node.sku,
      inventory_quantity: edge.node.inventoryQuantity,
      compare_at_price: parseFloat(edge.node.compareAtPrice) || null,
    }));

    const images = product.images.edges.map((edge: any) => ({
      id: edge.node.id, // GID
      src: edge.node.url,
    }));
    
    // Formato de los detalles para el LLM
    const formattedDetails = {
      id: product.id, // GID del producto
      title: product.title,
      vendor: product.vendor,
      product_type: product.productType, // GraphQL usa productType (camelCase)
      status: product.status,
      created_at: new Date(product.createdAt).toLocaleString('en-US'),
      updated_at: new Date(product.updatedAt).toLocaleString('en-US'),
      tags: product.tags.join(', '), // GraphQL devuelve un array de tags
      variants: variants,
      images: images,
      // Usamos descriptionHtml en lugar de body_html
      body_html_snippet: product.descriptionHtml ? product.descriptionHtml.substring(0, 200) + '...' : 'No description.', 
    };

    // 6. Construir el mensaje de respuesta (usando los nuevos campos)
    const message = `Details for product "${formattedDetails.title}" (GID: ${formattedDetails.id}):\n` +
                      `Status: ${formattedDetails.status}\n` +
                      `Type: ${formattedDetails.product_type}\n` +
                      `Vendor: ${formattedDetails.vendor}\n` +
                      `Created on: ${formattedDetails.created_at}\n` +
                      `Tags: ${formattedDetails.tags || 'None'}\n` +
                      `Variants:\n` +
                      formattedDetails.variants.map((v: any) =>
                        ` - ${v.title} (ID: ${v.id.split('/').pop()}): Price: ${v.price}, Stock: ${v.inventory_quantity || 'N/A'}, SKU: ${v.sku || 'N/A'}`
                      ).join('\n') + `\nDescription (snippet): ${formattedDetails.body_html_snippet}`;


    return NextResponse.json({
      status: "success",
      message: message,
      data: formattedDetails
    }, { status: 200 });

  } catch (e: any) {
    // Manejo de errores que ya está corregido para manejar errores de GraphQL
    console.error(`Unexpected error fetching Shopify product details for user ${userId}:`, e.message);
    return NextResponse.json({ status: "error", message: `Unexpected error: ${e.message}. Could not retrieve Shopify product details.` }, { status: 200 });
  }
}

/**
 * Maneja la solicitud POST para este endpoint (método no permitido).
 */
export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}