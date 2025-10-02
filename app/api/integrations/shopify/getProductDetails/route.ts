// app/api/integrations/shopify/getProductDetails/route.ts (Versión Migrada)

import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';

// Importamos el cliente GraphQL
import { getShopifyGqlClient } from '@/utils/shopifyGqlClient';

// Consulta GraphQL para obtener detalles completos de un producto por su ID
const PRODUCT_DETAILS_QUERY = `
  query getProductDetails($id: ID!) {
    product(id: $id) {
      id
      title
      vendor
      productType
      status
      createdAt
      updatedAt
      tags
      bodyHtml
      variants(first: 50) { # Limitamos las variantes
        edges {
          node {
            id
            title
            price
            sku
            inventoryQuantity
            compareAtPrice
          }
        }
      }
      images(first: 10) { # Limitamos las imágenes
        edges {
          node {
            id
            src
          }
        }
      }
    }
  }
`;

export async function GET(req: Request) {
  // ... (Verificaciones iniciales de userId y productId se mantienen) ...
  const userId = req.headers.get('X-User-Id');
  // ... (El bloque try/catch inicial y la obtención de access_token/shop_domain se mantienen) ...

  const { searchParams } = new URL(req.url);
  const productId = searchParams.get('productId');

  if (!productId || typeof productId !== 'string') {
    return NextResponse.json({ status: "error", message: "The product ID is mandatory and must be a string." }, { status: 400 });
  }

  try {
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

    // 1. Convertir el ID Numérico a GID (Global ID)
    // Asumimos que el productId es el ID numérico (ej. 123456)
    const productGid = `gid://shopify/Product/${productId}`;

    // 2. Inicializar el cliente GraphQL y definir variables
    const gqlClient = getShopifyGqlClient(shop_domain, access_token);
    const variables = { id: productGid };

    let productDetailsData: any;

    try {
        // 3. Ejecutar la consulta GraphQL
        const gqlResponse = await gqlClient(PRODUCT_DETAILS_QUERY, variables);
        productDetailsData = gqlResponse.data.product;

    } catch (gqlError: any) {
        console.error(`Shopify GraphQL error fetching product ${productId} for user ${userId}:`, gqlError.message);
        return NextResponse.json({ 
            status: "error", 
            message: `Error fetching product details (ID: ${productId}): ${gqlError.message}` 
        }, { status: 200 });
    }

    const product = productDetailsData;

    if (!product) {
      return NextResponse.json({ status: "success", message: `Product with ID ${productId} not found on Shopify.` }, { status: 200 });
    }

    // 4. Formato de los detalles (Adaptado a la estructura GraphQL)
    const formattedDetails = {
      id: productId, // Devolvemos el ID numérico original para consistencia
      gid: product.id,
      title: product.title,
      vendor: product.vendor,
      product_type: product.productType, // GraphQL usa camelCase
      status: product.status,
      created_at: new Date(product.createdAt).toLocaleString('en-US'),
      updated_at: new Date(product.updatedAt).toLocaleString('en-US'),
      tags: product.tags,
      variants: product.variants.edges.map((edge: any) => ({
        id: edge.node.id.split('/').pop(), // Convertir variant GID a ID numérico
        title: edge.node.title,
        price: parseFloat(edge.node.price),
        sku: edge.node.sku,
        inventory_quantity: edge.node.inventoryQuantity,
        compare_at_price: parseFloat(edge.node.compareAtPrice) || null,
      })),
      images: product.images.edges.map((edge: any) => ({
        id: edge.node.id.split('/').pop(), // Convertir image GID a ID numérico
        src: edge.node.src,
      })),
      body_html_snippet: product.bodyHtml ? product.bodyHtml.substring(0, 200) + '...' : 'No description.',
    };

    // 5. Construcción del mensaje de respuesta (se mantiene)
    const message = `Details for product "${formattedDetails.title}" (ID: ${formattedDetails.id}):\n` +
                     `Status: ${formattedDetails.status}\n` +
                     `Type: ${formattedDetails.product_type}\n` +
                     `Vendor: ${formattedDetails.vendor}\n` +
                     `Created on: ${formattedDetails.created_at}\n` +
                     `Tags: ${formattedDetails.tags || 'None'}\n` +
                     `Variants:\n` +
                     formattedDetails.variants.map((v: any) =>
                       ` - ${v.title} (ID: ${v.id}): Price: ${v.price}, Stock: ${v.inventory_quantity || 'N/A'}, SKU: ${v.sku || 'N/A'}`
                     ).join('\n') + `\nDescription (snippet): ${formattedDetails.body_html_snippet}`;


    return NextResponse.json({
      status: "success",
      message: message,
      data: formattedDetails
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Unexpected error fetching Shopify product details for user ${userId}:`, e.message);
    return NextResponse.json({ status: "error", message: `Unexpected error: ${e.message}. Could not retrieve Shopify product details.` }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}