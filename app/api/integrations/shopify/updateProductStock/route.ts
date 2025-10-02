import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';

// Importamos el cliente GraphQL
import { getShopifyGqlClient } from '@/utils/shopifyGqlClient';

// 1. Consulta para obtener los GIDs necesarios (Producto, Variante, Artículo de Inventario)
const GET_INVENTORY_GIDS_QUERY = `
  query getInventoryGIDs($id: ID!) {
    product(id: $id) {
      title
      variants(first: 1) {
        edges {
          node {
            id # Variant GID
            title
            inventoryItem {
              id # Inventory Item GID (CLAVE para stock)
              tracked
            }
          }
        }
      }
    }
  }
`;

// 2. Consulta de fallback para obtener el GID de la primera ubicación de inventario
const GET_FIRST_LOCATION_QUERY = `
  query getFirstLocation {
    locations(first: 1) {
      edges {
        node {
          id # Location GID
          name
        }
      }
    }
  }
`;

// 3. Mutación GraphQL para establecer la cantidad de stock
const SET_INVENTORY_MUTATION = `
  mutation inventorySetOnHand($input: InventorySetOnHandQuantitiesInput!) {
    inventorySetOnHandQuantities(input: $input) {
      inventoryAdjustmentGroup {
        changes {
          quantity
          location {
            name
          }
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

// Función auxiliar para obtener el GID de la ubicación
async function getEffectiveLocationGid(gqlClient: Function): Promise<string> {
    const locationId = process.env.SHOPIFY_DEFAULT_LOCATION_ID; 
    let effectiveLocationGid = '';
    
    // Si la ID de ubicación está configurada en el entorno (asumimos que ya es un GID o ID numérico que funciona)
    if (locationId) {
        // En un sistema robusto, convertiríamos el ID numérico a GID si es necesario.
        // Por ahora, asumimos que locationId es un GID o que será tratado como tal.
        effectiveLocationGid = locationId.startsWith('gid://') ? locationId : `gid://shopify/Location/${locationId}`;
        console.log(`Usando la ubicación de inventario configurada: ${effectiveLocationGid}`);
        return effectiveLocationGid;
    }

    // Fallback: Si no hay ID configurada, obtenemos la primera ubicación vía GraphQL (mimando el REST original)
    console.warn("SHOPIFY_DEFAULT_LOCATION_ID no configurada. Obteniendo la primera ubicación disponible vía GraphQL.");
    
    const locationsResponse = await gqlClient(GET_FIRST_LOCATION_QUERY, {});
    const locationNode = locationsResponse.data.locations.edges[0]?.node;

    if (locationNode) {
        effectiveLocationGid = locationNode.id;
        console.log(`Usando la primera ubicación encontrada: ${locationNode.name} (${effectiveLocationGid})`);
        return effectiveLocationGid;
    }
    
    throw new Error("No se pudo determinar una ubicación de inventario válida.");
}


export async function POST(req: Request) {
    const userId = req.headers.get('X-User-Id');
    if (!userId) {
        return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
    }

    const { productId, newStock } = await req.json();

    if (!productId || typeof productId !== 'string') {
        return NextResponse.json({ status: "error", message: "The product ID is mandatory and must be a string." }, { status: 400 });
    }
    if (typeof newStock !== 'number' || newStock < 0 || !Number.isInteger(newStock)) {
        return NextResponse.json({ status: "error", message: "The new stock must be a non-negative integer." }, { status: 400 });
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
        const gqlClient = getShopifyGqlClient(shop_domain, access_token);
        
        const productGid = `gid://shopify/Product/${productId}`;
        
        // 1. Obtener GIDs de Variante y Artículo de Inventario (Inventory Item)
        const inventoryGidResponse = await gqlClient(GET_INVENTORY_GIDS_QUERY, { id: productGid });
        const productData = inventoryGidResponse.data.product;

        if (!productData || !productData.variants.edges[0]) {
             return NextResponse.json({ status: "error", message: `Product with ID ${productId} not found or has no variants.` }, { status: 200 });
        }

        const firstVariantNode = productData.variants.edges[0].node;
        const inventoryItemGid = firstVariantNode.inventoryItem?.id;
        const productTitle = productData.title;

        if (!inventoryItemGid) {
            return NextResponse.json({ status: "error", message: `The product variant (${productTitle}) is not tracked, so stock cannot be updated.` }, { status: 200 });
        }
        
        // 2. Obtener el GID de la ubicación de inventario
        const locationGid = await getEffectiveLocationGid(gqlClient);

        // 3. Ejecutar la Mutación para actualizar el stock
        const mutationVariables = {
            input: {
                reason: "adjustment", // Razón estandarizada
                setQuantities: [{
                    inventoryItemId: inventoryItemGid,
                    locationId: locationGid,
                    quantity: newStock,
                }]
            }
        };

        const mutationResponse = await gqlClient(SET_INVENTORY_MUTATION, mutationVariables);
        const updateResult = mutationResponse.data.inventorySetOnHandQuantities;

        // 4. Manejar Errores Específicos de la Lógica (userErrors)
        if (updateResult.userErrors && updateResult.userErrors.length > 0) {
            const errorMsg = updateResult.userErrors.map((e: any) => `${e.field}: ${e.message}`).join('; ');
            console.error(`Shopify GraphQL user error updating stock:`, errorMsg);
            return NextResponse.json({ 
                status: "error", 
                message: `Error updating product stock: ${errorMsg}` 
            }, { status: 200 });
        }

        const locationName = updateResult.inventoryAdjustmentGroup.changes[0]?.location?.name || 'la ubicación principal';
        
        // 5. Devolver la respuesta de éxito
        return NextResponse.json({
            status: "success",
            message: `The stock for product "${productTitle}" (ID: ${productId}) was successfully updated to ${newStock} units at ${locationName}!`,
            data: {
                product_id: productId,
                product_title: productTitle,
                new_stock: newStock,
                location_name: locationName
            }
        }, { status: 200 });

    } catch (e: any) {
        console.error(`Unexpected error updating Shopify stock for user ${userId}:`, e.message);
        return NextResponse.json({ status: "error", message: `Unexpected error: ${e.message}. Could not update stock.` }, { status: 200 });
    }
}

export async function GET() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}