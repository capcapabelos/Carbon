// app/api/integrations/shopify/createProduct/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import { getShopifyGqlClient } from '@/utils/shopifyGqlClient';

/**
 * Maneja la solicitud POST para crear un nuevo producto en Shopify usando GraphQL (2025-04).
 * Flujo: 1. Crear Producto (obtiene ID de variante predeterminada), 2. Bulk Update para establecer el precio.
 */
export async function POST(req: Request) {
  // 1. Validación de la identidad del usuario
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  // 2. Extracción y validación de los datos del producto
  const { name, price, description, image_base64 } = await req.json();

  if (!name || typeof name !== 'string' || name.trim() === '') {
    return NextResponse.json({ status: "error", message: "The product name is mandatory and must be a string." }, { status: 400 });
  }
  if (typeof price !== 'number' || price <= 0) {
    return NextResponse.json({ status: "error", message: "The product price is mandatory and must be a number greater than zero." }, { status: 400 });
  }
  if (!description || typeof description !== 'string' || description.trim() === '') {
    return NextResponse.json({ status: "error", message: "The product description is mandatory and must be a string." }, { status: 400 });
  }

  let connectionData: any = null;
  
  try {
    // 3. Obtener la conexión de Shopify del usuario
    const { data, error: fetchError } = await supabase 
      .from('api_connections')
      .select('access_token, shop_domain')
      .eq('user_id', userId)
      .eq('service_type', 'shopify')
      .single();
      
    connectionData = data; 
    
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
    // --- PASO 1: CREAR EL PRODUCTO BASE Y OBTENER ID DE VARIANTE PREDETERMINADA ---
    // ----------------------------------------------------------------------
    
    const PRODUCT_CREATE_MUTATION = `
      mutation productCreate($input: ProductInput!) {
        productCreate(input: $input) {
          product {
            id
            title
            variants(first: 1) { 
              edges {
                node {
                  id 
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

    const productVariables = {
      input: {
        title: name,
        descriptionHtml: `<p>${description}</p>`, 
        vendor: 'StorelyAI', 
        productType: 'General', 
        status: 'ACTIVE', 
      }
    };

    const productGqlResponse = await shopifyGqlClient(PRODUCT_CREATE_MUTATION, productVariables);
    const productCreateResult = productGqlResponse.data.productCreate;

    if (productCreateResult.userErrors && productCreateResult.userErrors.length > 0) {
      const errors = productCreateResult.userErrors.map((e: any) => `${e.field.join('. ')}: ${e.message}`).join(', ');
      console.error(`Shopify GraphQL user errors creating product base for user ${userId}:`, errors);
      return NextResponse.json({ status: "error", message: `Error creating product base in Shopify (GraphQL): ${errors}` }, { status: 200 });
    }
    
    const createdProduct = productCreateResult.product;
    if (!createdProduct || !createdProduct.variants.edges[0]) {
        throw new Error('Product creation failed or default variant ID was not returned.');
    }
    
    const product_id = createdProduct.id; 
    const clean_product_id = product_id.split('/').pop(); 
    const default_variant_id = createdProduct.variants.edges[0].node.id; 
    
    console.log(`Product base created successfully (GID: ${product_id}). Default variant ID: ${default_variant_id}`);
    
    // ----------------------------------------------------------------------
    // --- PASO 2: ACTUALIZAR VARIANTE PREDETERMINADA CON PRECIO (Null-Check aplicado) ---
    // ----------------------------------------------------------------------

    // Mutación para actualizar variantes en masa
    const VARIANT_UPDATE_MUTATION = `
      mutation productVariantsBulkUpdate($variants: [ProductVariantsBulkInput!]!, $productId: ID!) {
        productVariantsBulkUpdate(variants: $variants, productId: $productId) {
          productVariants {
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
    
    // Variables para la mutación de actualización
    const variantUpdateVariables = {
        productId: product_id,
        variants: [{
            id: default_variant_id,
            price: price.toString(), 
        }]
    };
    
    // Ejecutar la mutación de actualización de la variante
    const variantUpdateGqlResponse = await shopifyGqlClient(VARIANT_UPDATE_MUTATION, variantUpdateVariables);
    
    const variantUpdateResult = variantUpdateGqlResponse.data.productVariantsBulkUpdate;

    if (!variantUpdateResult || (variantUpdateResult.userErrors && variantUpdateResult.userErrors.length > 0)) {
        const errors = variantUpdateResult ? variantUpdateResult.userErrors.map((e: any) => `${e.field.join('. ')}: ${e.message}`).join(', ') : 'Unknown variant update error.';
        console.error(`Shopify GraphQL user errors updating variant for product ${clean_product_id}:`, errors);
        return NextResponse.json({ status: "error", message: `Product created, but error updating variant price: ${errors}.` }, { status: 200 });
    }
    
    const updatedVariant = variantUpdateResult.productVariants[0];
    const product_price = updatedVariant.price;
    // ✅ CORRECCIÓN FINAL: Usamos encadenamiento opcional (?.) para evitar error de lectura de propiedad en null/undefined
    const price_currency = updatedVariant.inventoryItem?.unitCost?.currencyCode || 'USD';


    // ----------------------------------------------------------------------
    // --- PASO 3: SUBIDA DE IMAGEN ---
    // ----------------------------------------------------------------------
    let imageUploadMessage = '';
    
    if (image_base64 && typeof image_base64 === 'string' && image_base64.startsWith('data:image/')) {
        try {
            const IMAGE_CREATE_MUTATION = `
              mutation productCreateMedia($productId: ID!, $media: [CreateMediaInput!]!) {
                productCreateMedia(productId: $productId, media: $media) {
                  media {
                    ... on MediaImage {
                      image {
                        id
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
            
            const imageVariables = {
                productId: product_id, 
                media: [{
                    alt: `Image for ${name}`,
                    originalSource: image_base64, 
                    mediaContentType: "IMAGE"
                }]
            };

            const imageGqlResponse = await shopifyGqlClient(IMAGE_CREATE_MUTATION, imageVariables);
            const imageCreateResult = imageGqlResponse.data.productCreateMedia;

            if (imageCreateResult.userErrors && imageCreateResult.userErrors.length > 0) {
                const errors = imageCreateResult.userErrors.map((e: any) => `${e.field.join('. ')}: ${e.message}`).join(', ');
                console.error(`Shopify GraphQL user errors uploading image for product ${clean_product_id}:`, errors);
                imageUploadMessage = ` (but there was an error uploading the image via GraphQL: ${errors})`;
            } else if (imageCreateResult.media && imageCreateResult.media.length > 0) {
                console.log(`Image uploaded successfully (GraphQL) to product ${clean_product_id}.`);
                imageUploadMessage = ` and the image has been successfully attached.`;
            } else {
                 imageUploadMessage = ` (but the image upload failed silently).`;
            }

        } catch (imageE: any) {
            console.error(`Error processing or uploading image to Shopify for user ${userId}, product ${clean_product_id}:`, imageE.message);
            imageUploadMessage = ` (but there was an unexpected error uploading the image: ${imageE.message})`;
        }
    } else if (image_base64) {
      imageUploadMessage = ` (but the provided image does not have a valid Base64 format and could not be attached).`;
    }

    // ----------------------------------------------------------------------
    // --- PASO 4: RESPUESTA FINAL ---
    // ----------------------------------------------------------------------
    return NextResponse.json({
      status: "success",
      message: `Product "${createdProduct.title}" successfully created on Shopify with the price of ${product_price} ${price_currency}! The product is now active and the main variant has been updated with the correct price.${imageUploadMessage}`,
      action_details: {
        product_id: clean_product_id, 
        product_name: createdProduct.title,
        product_price: parseFloat(product_price),
        product_description: description,
        product_url: `https://${shop_domain}/admin/products/${clean_product_id}`
      }
    }, { status: 200 });

  } catch (e: any) {
    // 9. Manejo de errores inesperados
    console.error(`Unexpected error creating product on Shopify for user ${userId}:`, e.message);
    return NextResponse.json({ status: "error", message: `Unexpected error: ${e.message}. The product could not be created on Shopify.` }, { status: 200 });
  }
}

/**
 * Maneja la solicitud GET para este endpoint (método no permitido).
 */
export async function GET() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}