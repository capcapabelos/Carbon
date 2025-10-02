import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';

// Importamos el cliente GraphQL
import { getShopifyGqlClient } from '@/utils/shopifyGqlClient';

// ⚠️ Usaremos una consulta GraphQL para obtener el GID de la primera variante y el título,
// y luego una MUTACIÓN para actualizar el precio.
const GET_VARIANT_GID_QUERY = `
  query getProductVariant($id: ID!) {
    product(id: $id) {
      id
      title
      variants(first: 1) {
        edges {
          node {
            id
            title
          }
        }
      }
    }
  }
`;

const UPDATE_VARIANT_PRICE_MUTATION = `
  mutation priceUpdate($input: ProductVariantInput!) {
    productVariantUpdate(input: $input) {
      productVariant {
        id
        price
        inventoryItem {
          unitCost {
            currencyCode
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

export async function POST(req: Request) { // Usamos POST para acciones de modificación
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { productId, newPrice } = await req.json();

  if (!productId || typeof productId !== 'string') {
    return NextResponse.json({ status: "error", message: "The product ID is mandatory and must be a string." }, { status: 400 });
  }
  if (typeof newPrice !== 'number' || newPrice <= 0) {
    return NextResponse.json({ status: "error", message: "The new price must be a positive number." }, { status: 400 });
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
    
    // 1. Inicializar el cliente GraphQL
    const gqlClient = getShopifyGqlClient(shop_domain, access_token);
    
    // Convertimos el productId numérico a GID para la búsqueda
    const productGid = `gid://shopify/Product/${productId}`;
    
    let productTitle = "Unknown Product";
    let variantGid: string;

    // 2. PASO 1 GQL: Obtener el GID de la variante principal (y el título)
    try {
        const queryResponse = await gqlClient(GET_VARIANT_GID_QUERY, { id: productGid });
        const productData = queryResponse.data.product;

        if (!productData) {
            return NextResponse.json({ status: "error", message: `Product with ID ${productId} not found.` }, { status: 200 });
        }
        
        productTitle = productData.title;

        const variantEdge = productData.variants.edges[0];
        if (!variantEdge) {
            return NextResponse.json({ status: "error", message: `Product "${productTitle}" (ID: ${productId}) has no variants to update.` }, { status: 200 });
        }
        
        variantGid = variantEdge.node.id;

    } catch (e: any) {
         console.error(`GraphQL Error fetching variant GID for product ${productId}:`, e.message);
         return NextResponse.json({ status: "error", message: `Error fetching variant details: ${e.message}` }, { status: 200 });
    }
    
    // 3. PASO 2 GQL: Ejecutar la Mutación para actualizar el precio
    const mutationVariables = {
        input: {
            id: variantGid,
            price: newPrice.toFixed(2).toString() // Enviar como string
        }
    };
    
    const mutationResponse = await gqlClient(UPDATE_VARIANT_PRICE_MUTATION, mutationVariables);
    const updateResult = mutationResponse.data.productVariantUpdate;

    // 4. Manejar Errores Específicos de la Lógica (userErrors)
    if (updateResult.userErrors && updateResult.userErrors.length > 0) {
        const errorMsg = updateResult.userErrors.map((e: any) => `${e.field}: ${e.message}`).join('; ');
        console.error(`Shopify GraphQL user error updating price:`, errorMsg);
        return NextResponse.json({ 
            status: "error", 
            message: `Error updating product price: ${errorMsg}` 
        }, { status: 200 });
    }

    // 5. Devolver la respuesta de éxito
    const updatedVariant = updateResult.productVariant;
    const currency = updatedVariant.inventoryItem?.unitCost?.currencyCode || 'USD';
    
    return NextResponse.json({
      status: "success",
      message: `The price of product "${productTitle}" (ID: ${productId}) was successfully updated to ${updatedVariant.price} ${currency}!`,
      data: {
        id: productId,
        title: productTitle,
        variant_id: updatedVariant.id.split('/').pop(),
        new_price: parseFloat(updatedVariant.price),
        currency: currency,
      }
    }, { status: 200 });

  } catch (e: any) {
    // Manejo de errores inesperados
    console.error(`Unexpected error updating Shopify price for user ${userId}:`, e.message);
    return NextResponse.json({ status: "error", message: `Unexpected error: ${e.message}. Could not update the product price.` }, { status: 200 });
  }
}

export async function GET() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}