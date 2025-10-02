import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';

// Importamos el cliente GraphQL
import { getShopifyGqlClient } from '@/utils/shopifyGqlClient';

// Mutación GraphQL para crear el producto SIN especificar la variante, 
// para que Shopify cree la variante por defecto.
// OBTENEMOS EL GID y el ID NUMÉRICO DE LA VARIANTE CREADA.
const CREATE_PRODUCT_MUTATION = `
  mutation productCreate($input: ProductInput!) {
    productCreate(input: $input) {
      product {
        id
        title
        variants(first: 1) {
          edges {
            node {
              id
              price
            }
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

// Mutación para actualizar el precio de la variante creada (necesaria si la primera mutación no lo establece)
const UPDATE_VARIANT_PRICE_MUTATION = `
  mutation productVariantUpdate($input: ProductVariantInput!) {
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

export async function POST(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { name, price, description } = await req.json();

  if (!name || typeof name !== 'string' || name.trim() === '') {
    return NextResponse.json({ status: "error", message: "The product name is mandatory and must be a string." }, { status: 400 });
  }
  if (typeof price !== 'number' || price <= 0) {
    return NextResponse.json({ status: "error", message: "The product price is mandatory and must be a number greater than zero." }, { status: 400 });
  }
  if (!description || typeof description !== 'string' || description.trim() === '') {
    return NextResponse.json({ status: "error", message: "The product description is mandatory and must be a string." }, { status: 400 });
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
    
    // -----------------------------------------------------------------------------------
    // PASO 1: CREAR EL PRODUCTO (SIN CAMPO VARIANTS EN EL INPUT)
    // -----------------------------------------------------------------------------------

    // 1. Definir las variables para la mutación (sin el campo variants que causaba el error)
    const productVariables = {
        input: {
            title: name,
            bodyHtml: `<p>${description}</p>`,
            vendor: 'StorelyAI',
            productType: 'General',
            status: 'ACTIVE', 
            // ❌ CORRECCIÓN APLICADA: Eliminamos el campo 'variants' de ProductInput.
        }
    };
    
    let createdProductData: any;
    let createdVariantData: any;

    try {
        // 2. Ejecutar la mutación CREATE_PRODUCT
        const gqlResponse = await gqlClient(CREATE_PRODUCT_MUTATION, productVariables);
        const productCreateResult = gqlResponse.data.productCreate;

        if (productCreateResult.userErrors && productCreateResult.userErrors.length > 0) {
            const errorMsg = productCreateResult.userErrors.map((e: any) => `${e.field}: ${e.message}`).join('; ');
            throw new Error(`User error in product creation: ${errorMsg}`);
        }
        
        createdProductData = productCreateResult.product;
        // Obtenemos la variante por defecto que Shopify creó.
        createdVariantData = createdProductData.variants.edges[0]?.node;

    } catch (gqlError: any) {
        console.error(`Shopify GraphQL error creating product for user ${userId}:`, gqlError.message);
        return NextResponse.json({ 
            status: "error", 
            message: `Error creating product in Shopify: ${gqlError.message}` 
        }, { status: 200 });
    }
    
    const product_id_gid = createdProductData.id;
    const product_id_numeric = product_id_gid.split('/').pop()!; 
    
    if (!createdVariantData || !createdVariantData.id) {
        // Esto solo debería ocurrir si la creación falla catastróficamente
        return NextResponse.json({ status: "error", message: "Product created but failed to retrieve variant ID for pricing." }, { status: 200 });
    }

    // -----------------------------------------------------------------------------------
    // PASO 2: ACTUALIZAR EL PRECIO DE LA VARIANTE CREADA
    // -----------------------------------------------------------------------------------
    
    let finalPrice = createdVariantData.price;
    let finalCurrency = 'USD';
    
    try {
        const updateVariables = {
            input: {
                id: createdVariantData.id, // Usamos el GID de la variante
                price: price.toString(), // Establecemos el precio correcto
            }
        };
        
        const updateResponse = await gqlClient(UPDATE_VARIANT_PRICE_MUTATION, updateVariables);
        const updateResult = updateResponse.data.productVariantUpdate;

        if (updateResult.userErrors && updateResult.userErrors.length > 0) {
            const errorMsg = updateResult.userErrors.map((e: any) => `${e.field}: ${e.message}`).join('; ');
            throw new Error(`User error in price update: ${errorMsg}`);
        }

        finalPrice = updateResult.productVariant.price;
        finalCurrency = updateResult.productVariant.inventoryItem?.unitCost?.currencyCode || 'USD';
        
    } catch (updateError: any) {
        // Si el precio falla, no cancelamos la creación del producto, solo avisamos.
        console.warn(`Warning: Failed to update variant price for ${product_id_numeric}:`, updateError.message);
    }
    
    // -----------------------------------------------------------------------------------
    // BLOQUE DE RETORNO FINAL
    // -----------------------------------------------------------------------------------
    
    return NextResponse.json({
      status: "success",
      message: `Product "${createdProductData.title}" successfully created on Shopify with the price of ${finalPrice} ${finalCurrency}! The product is now active.`,
      action_details: {
        product_id: product_id_numeric,
        product_name: createdProductData.title,
        product_price: parseFloat(finalPrice), 
        product_description: description,
        product_url: `https://${shop_domain}/admin/products/${product_id_numeric}`
      }
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Unexpected error creating product on Shopify for user ${userId}:`, e.message);
    return NextResponse.json({ status: "error", message: `Unexpected error: ${e.message}. The product could not be created on Shopify.` }, { status: 200 });
  }
}

export async function GET() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}