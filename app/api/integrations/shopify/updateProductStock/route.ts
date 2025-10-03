// app/api/integrations/shopify/updateProductStock/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import { getShopifyGqlClient } from '@/utils/shopifyGqlClient';

/**
 * Consulta GraphQL para obtener GIDs esenciales: Producto, Variante, Item de Inventario, Ubicación.
 */
const GET_INVENTORY_GIDS_QUERY = `
  query GetInventoryGids($id: ID!) {
    product(id: $id) {
      id
      title
      variants(first: 1) {
        edges {
          node {
            id
            inventoryItem {
              id # GID del Item de Inventario
            }
          }
        }
      }
    }
    locations(first: 1, query: "active:true") {
      edges {
        node {
          id # GID de la ubicación
        }
      }
    }
  }
`;

/**
 * Mutación GraphQL para establecer la cantidad de stock para un Inventory Item en una Location.
 */
const UPDATE_STOCK_MUTATION = `
  mutation inventorySetOnHandQuantities($input: InventorySetOnHandQuantitiesInput!) {
    inventorySetOnHandQuantities(input: $input) {
      inventoryAdjustmentGroup {
        id
      }
      userErrors {
        field
        message
      }
    }
  }
`;

/**
 * Maneja la solicitud POST para actualizar el stock de la primera variante de un producto en Shopify.
 */
export async function POST(req: Request) { 
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { productId, newStock } = await req.json();

  if (!productId || typeof productId !== 'string' || !/^\d+$/.test(productId)) {
    return NextResponse.json({ status: "error", message: "The product ID is mandatory and must be a numeric string." }, { status: 400 });
  }
  if (typeof newStock !== 'number' || newStock < 0 || !Number.isInteger(newStock)) {
    return NextResponse.json({ status: "error", message: "The new stock must be a non-negative integer." }, { status: 400 });
  }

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
    // --- PASO 1: OBTENER LOS GIDs NECESARIOS ---
    // ----------------------------------------------------------------------
    const gidsQueryVariables = {
      id: productGid,
    };
    
    const gidsGqlResponse = await shopifyGqlClient(GET_INVENTORY_GIDS_QUERY, gidsQueryVariables);
    const productData = gidsGqlResponse.data.product;
    const locations = gidsGqlResponse.data.locations;

    if (!productData) {
      return NextResponse.json({ status: "error", message: `Product with ID ${productId} not found on Shopify.` }, { status: 200 });
    }

    const firstVariantNode = productData.variants.edges[0]?.node;
    if (!firstVariantNode || !firstVariantNode.inventoryItem) {
        return NextResponse.json({ status: "error", message: `Product "${productData.title}" has no variants or inventory tracking is disabled.` }, { status: 200 });
    }

    const inventoryItemId = firstVariantNode.inventoryItem.id; 
    
    const locationNode = locations.edges[0]?.node;
    if (!locationNode || !locationNode.id) {
        return NextResponse.json({ 
            status: "error", 
            message: `Could not determine an active inventory location to update stock. Ensure the store has at least one active location.` 
        }, { status: 200 });
    }
    const locationId = locationNode.id; 

    console.log(`Updating stock for Item GID: ${inventoryItemId} at Location GID: ${locationId}`);

    // ----------------------------------------------------------------------
    // --- PASO 2: ACTUALIZAR LA CANTIDAD DE STOCK (RAZÓN CORREGIDA) ---
    // ----------------------------------------------------------------------

    const updateVariables = {
      input: {
        // ✅ CORRECCIÓN: Usamos 'correction' en lugar de 'ADJUSTMENT'
        reason: "correction", 
        setQuantities: [{ 
          locationId: locationId, 
          inventoryItemId: inventoryItemId,
          quantity: newStock,
        }],
      },
    };

    const updateGqlResponse = await shopifyGqlClient(UPDATE_STOCK_MUTATION, updateVariables);
    const updateResult = updateGqlResponse.data.inventorySetOnHandQuantities;

    if (updateResult.userErrors && updateResult.userErrors.length > 0) {
      const errors = updateResult.userErrors.map((e: any) => `${e.field.join('. ')}: ${e.message}`).join(', ');
      console.error(`Shopify GraphQL user errors updating stock for product ${productId}:`, errors);
      return NextResponse.json({ status: "error", message: `Error updating stock for Product ID ${productId}: ${errors}` }, { status: 200 });
    }

    return NextResponse.json({
      status: "success",
      message: `Product "${productData.title}" stock successfully updated to ${newStock} units at Location ID ${locationId.split('/').pop()}!`,
      data: {
        product_id: productData.id,
        inventory_item_id: inventoryItemId,
        location_id: locationId,
        new_stock: newStock,
      }
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Unexpected error updating Shopify stock for user ${userId}:`, e.message);
    return NextResponse.json({ status: "error", message: `Unexpected error: ${e.message}. Could not update stock.` }, { status: 200 });
  }
}

/**
 * Maneja la solicitud GET para este endpoint (método no permitido).
 */
export async function GET() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}