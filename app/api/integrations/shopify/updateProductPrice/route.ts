// app/api/integrations/shopify/updateProductPrice/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
// Eliminamos la importación de SHOPIFY_API_VERSION
import { getShopifyGqlClient } from '@/utils/shopifyGqlClient';

/**
 * Consulta GraphQL para obtener el GID de la variante principal (primera) de un producto.
 */
const GET_VARIANT_ID_QUERY = `
  query GetFirstVariant($id: ID!) {
    product(id: $id) {
      id
      title
      variants(first: 1) {
        edges {
          node {
            id # ID GID de la variante
            price # Precio actual para confirmación
          }
        }
      }
    }
  }
`;

/**
 * Mutación GraphQL para actualizar el precio de una variante de producto.
 * Usamos ProductVariantsBulkUpdate, el método recomendado por Shopify para actualizar variantes.
 */
const VARIANT_PRICE_UPDATE_MUTATION = `
  mutation productVariantsBulkUpdate($variants: [ProductVariantsBulkInput!]!, $productId: ID!) {
    productVariantsBulkUpdate(variants: $variants, productId: $productId) {
      productVariants {
        id
        price
      }
      userErrors {
        field
        message
      }
    }
  }
`;

/**
 * Maneja la solicitud POST para actualizar el precio de la primera variante de un producto en Shopify.
 */
export async function POST(req: Request) { 
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { productId, newPrice } = await req.json();

  if (!productId || typeof productId !== 'string' || !/^\d+$/.test(productId)) {
    // Validamos que sea un ID numérico (el formato REST que esperamos)
    return NextResponse.json({ status: "error", message: "The product ID is mandatory and must be a numeric string." }, { status: 400 });
  }
  if (typeof newPrice !== 'number' || newPrice <= 0) {
    return NextResponse.json({ status: "error", message: "The new price must be a positive number." }, { status: 400 });
  }

  // Convertimos el ID numérico REST a ID Global (GID) de GraphQL
  const productGid = `gid://shopify/Product/${productId}`;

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

    // ----------------------------------------------------------------------
    // --- PASO 1: OBTENER EL ID GID DE LA VARIANTE PRINCIPAL ---
    // ----------------------------------------------------------------------
    const variantQueryVariables = {
      id: productGid,
    };
    
    const variantGqlResponse = await shopifyGqlClient(GET_VARIANT_ID_QUERY, variantQueryVariables);
    const productData = variantGqlResponse.data.product;

    if (!productData) {
      return NextResponse.json({ status: "error", message: `Product with ID ${productId} not found on Shopify.` }, { status: 200 });
    }

    const firstVariantNode = productData.variants.edges[0]?.node;

    if (!firstVariantNode || !firstVariantNode.id) {
      return NextResponse.json({ status: "error", message: `Product "${productData.title}" has no variants.` }, { status: 200 });
    }

    const variantId = firstVariantNode.id; // GID de la variante

    console.log(`Updating price for Product GID: ${productGid}, Variant GID: ${variantId}`);

    // ----------------------------------------------------------------------
    // --- PASO 2: ACTUALIZAR EL PRECIO DE LA VARIANTE USANDO Bulk Update ---
    // ----------------------------------------------------------------------

    const updateVariables = {
      productId: productGid,
      variants: [{
        id: variantId, // Usamos el GID de la variante
        price: newPrice.toFixed(2), // Precio como string con 2 decimales
      }],
    };

    const updateGqlResponse = await shopifyGqlClient(VARIANT_PRICE_UPDATE_MUTATION, updateVariables);
    const updateResult = updateGqlResponse.data.productVariantsBulkUpdate;

    if (updateResult.userErrors && updateResult.userErrors.length > 0) {
      const errors = updateResult.userErrors.map((e: any) => `${e.field.join('. ')}: ${e.message}`).join(', ');
      console.error(`Shopify GraphQL user errors updating price for variant ${variantId}:`, errors);
      return NextResponse.json({ status: "error", message: `Error updating price for Product ID ${productId}: ${errors}` }, { status: 200 });
    }

    const updatedVariant = updateResult.productVariants[0];
    const newVariantPrice = updatedVariant.price;

    return NextResponse.json({
      status: "success",
      message: `Product ID "${productId}" price successfully updated to ${newVariantPrice} USD!`,
      data: updatedVariant
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Unexpected error updating Shopify price for user ${userId}:`, e.message);
    return NextResponse.json({ status: "error", message: `Unexpected error: ${e.message}. Could not update the product price.` }, { status: 200 });
  }
}

/**
 * Maneja la solicitud GET para este endpoint (método no permitido).
 */
export async function GET() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}