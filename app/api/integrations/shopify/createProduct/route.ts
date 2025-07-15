// app/api/integrations/shopify/createProduct/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import { SHOPIFY_API_VERSION } from '@/lib/shopify/config';

export async function POST(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  // 1. Obtener los datos del producto (incluida la imagen Base64) del cuerpo de la petición
  const { name, price, description, image_base64 } = await req.json(); // ⭐ CAMBIO QUIRÚRGICO: Recibir image_base64

  // Validación básica de los datos recibidos
  if (!name || typeof name !== 'string' || name.trim() === '') {
    return NextResponse.json({ status: "error", message: "El nombre del producto es obligatorio y debe ser una cadena de texto." }, { status: 400 });
  }
  if (typeof price !== 'number' || price <= 0) {
    return NextResponse.json({ status: "error", message: "El precio del producto es obligatorio y debe ser un número mayor que cero." }, { status: 400 });
  }
  if (!description || typeof description !== 'string' || description.trim() === '') {
    return NextResponse.json({ status: "error", message: "La descripción del producto es obligatoria y debe ser una cadena de texto." }, { status: 400 });
  }

  try {
    // 2. Obtener el access_token y shop_domain del usuario desde Supabase
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token, shop_domain')
      .eq('user_id', userId)
      .eq('service_type', 'shopify')
      .single();

    if (fetchError || !connectionData) {
      console.error(`Shopify connection not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "No Shopify connection found for this user. Por favor, conecta tu tienda Shopify." }, { status: 200 });
    }

    const { access_token, shop_domain } = connectionData;
    if (!access_token || !shop_domain) {
      return NextResponse.json({ status: "error", message: "Shopify access token or domain is missing in DB. Por favor, reconecta tu tienda Shopify." }, { status: 200 });
    }

    // --- Parte 1: Crear el Producto ---
    const productPayload = {
      product: {
        title: name,
        body_html: `<p>${description}</p>`,
        vendor: 'StorelyAI',
        product_type: 'General',
        status: 'active',
        variants: [{ price: price }]
      }
    };

    const productCreateUrl = `https://${shop_domain}/admin/api/${SHOPIFY_API_VERSION}/products.json`;
    const productResponse = await fetch(productCreateUrl, {
      method: 'POST',
      headers: {
        'X-Shopify-Access-Token': access_token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(productPayload),
    });

    if (!productResponse.ok) {
      const errorData = await productResponse.json();
      console.error(`Shopify API error (${productResponse.status}) creating product for user ${userId}:`, errorData);
      return NextResponse.json({ status: "error", message: `Error al crear el producto en Shopify: ${errorData.errors ? JSON.stringify(errorData.errors) : (errorData.error_description || 'Error desconocido de Shopify.')}` }, { status: 200 });
    }

    const createdProduct = await productResponse.json();
    const product_id = createdProduct.product.id;
    console.log(`Producto creado exitosamente en Shopify para el usuario ${userId}:`, createdProduct.product.title);

    let imageUploadMessage = '';

    // --- Parte 2: Adjuntar la Imagen (si se proporcionó) ---
    if (image_base64 && typeof image_base64 === 'string' && image_base64.startsWith('data:image/')) {
      try {
        // Shopify espera el Base64 *sin* el prefijo 'data:image/png;base64,'
        const base64WithoutPrefix = image_base64.split(',')[1];
        if (!base64WithoutPrefix) {
            throw new Error("Invalid image_base64 format: prefix missing after split.");
        }

        const imagePayload = {
          image: {
            attachment: base64WithoutPrefix,
            filename: `${name.replace(/[^a-z0-9]/gi, '_').toLowerCase()}_image.png` // Genera un nombre de archivo
          }
        };

        const productImageUploadUrl = `https://${shop_domain}/admin/api/${SHOPIFY_API_VERSION}/products/${product_id}/images.json`;
        const imageResponse = await fetch(productImageUploadUrl, {
          method: 'POST',
          headers: {
            'X-Shopify-Access-Token': access_token,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(imagePayload),
        });

        if (!imageResponse.ok) {
          const imageErrorData = await imageResponse.json();
          console.error(`Shopify API error (${imageResponse.status}) uploading image for product ${product_id}:`, imageErrorData);
          imageUploadMessage = ` (pero hubo un error al subir la imagen: ${imageErrorData.errors ? JSON.stringify(imageErrorData.errors) : 'Error desconocido.'})`;
        } else {
          const uploadedImage = await imageResponse.json();
          console.log(`Imagen subida exitosamente al producto ${product_id}:`, uploadedImage.image.id);
          imageUploadMessage = ` y la imagen se ha adjuntado exitosamente.`;
        }
      } catch (imageE: any) {
        console.error(`Error procesando o subiendo imagen a Shopify para user ${userId}, product ${product_id}:`, imageE.message);
        imageUploadMessage = ` (pero hubo un error inesperado al subir la imagen: ${imageE.message})`;
      }
    } else if (image_base64) {
        // Esto captura casos donde image_base64 existe pero no tiene el formato esperado
        imageUploadMessage = ` (pero la imagen proporcionada no tiene un formato Base64 válido y no pudo adjuntarse).`;
    }

    // 5. Devolver una respuesta de éxito al LLM
    return NextResponse.json({
      status: "success",
      message: `¡Producto "${createdProduct.product.title}" creado exitosamente en Shopify con el precio de ${createdProduct.product.variants[0].price} ${createdProduct.product.variants[0].price_currency || 'USD'}! El producto ya está activo.${imageUploadMessage}`,
      product_id: createdProduct.product.id,
      product_url: `https://${shop_domain}/admin/products/${createdProduct.product.id}`
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Error inesperado al crear producto en Shopify para user ${userId}:`, e.message);
    return NextResponse.json({ status: "error", message: `Error inesperado: ${e.message}. No se pudo crear el producto en Shopify.` }, { status: 200 });
  }
}

export async function GET() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}