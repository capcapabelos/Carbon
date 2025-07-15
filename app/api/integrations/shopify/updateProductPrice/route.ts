// app/api/integrations/shopify/updateProductPrice/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import { SHOPIFY_API_VERSION } from '@/lib/shopify/config';

export async function POST(req: Request) { // Usamos POST para acciones de modificación
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { productId, newPrice } = await req.json();

  if (!productId || typeof productId !== 'string') {
    return NextResponse.json({ status: "error", message: "El ID del producto es obligatorio y debe ser una cadena de texto." }, { status: 400 });
  }
  if (typeof newPrice !== 'number' || newPrice <= 0) {
    return NextResponse.json({ status: "error", message: "El nuevo precio debe ser un número positivo." }, { status: 400 });
  }

  try {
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

    // Para actualizar el precio, necesitamos el ID de la variante del producto.
    // Primero, obtenemos el producto para sus variantes.
    const productUrl = `https://${shop_domain}/admin/api/${SHOPIFY_API_VERSION}/products/${productId}.json?fields=variants`;
    const productResponse = await fetch(productUrl, {
      method: 'GET',
      headers: {
        'X-Shopify-Access-Token': access_token,
        'Content-Type': 'application/json',
      },
    });

    if (!productResponse.ok) {
      const errorData = await productResponse.json();
      console.error(`Shopify API error (${productResponse.status}) fetching product variants for ${productId} for user ${userId}:`, errorData);
      return NextResponse.json({ status: "error", message: `Error al obtener las variantes del producto (ID: ${productId}): ${errorData.errors ? JSON.stringify(errorData.errors) : (errorData.error_description || 'Error desconocido.')}` }, { status: 200 });
    }

    const productData = await productResponse.json();
    const variants = productData.product?.variants;

    if (!variants || variants.length === 0) {
      return NextResponse.json({ status: "error", message: `Producto con ID ${productId} no encontrado o no tiene variantes.` }, { status: 200 });
    }

    // Para simplificar, actualizaremos el precio de la primera variante.
    // Si un producto tiene múltiples variantes, el LLM podría necesitar preguntar cuál actualizar,
    // o podríamos añadir lógica para actualizar todas las variantes.
    const variantToUpdate = variants[0];
    const variantId = variantToUpdate.id;

    const variantPayload = {
      variant: {
        id: variantId,
        price: newPrice.toFixed(2) // Asegurarse de enviar el precio con 2 decimales
      }
    };

    const variantUpdateUrl = `https://${shop_domain}/admin/api/${SHOPIFY_API_VERSION}/variants/${variantId}.json`;
    const updateResponse = await fetch(variantUpdateUrl, {
      method: 'PUT', // PUT es más apropiado para actualizar un recurso específico
      headers: {
        'X-Shopify-Access-Token': access_token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(variantPayload),
    });

    if (!updateResponse.ok) {
      const errorData = await updateResponse.json();
      console.error(`Shopify API error (${updateResponse.status}) updating price for product ${productId} variant ${variantId} for user ${userId}:`, errorData);
      return NextResponse.json({ status: "error", message: `Error al actualizar el precio del producto (ID: ${productId}): ${errorData.errors ? JSON.stringify(errorData.errors) : (errorData.error_description || 'Error desconocido.')}` }, { status: 200 });
    }

    const updatedVariant = await updateResponse.json();
    return NextResponse.json({
      status: "success",
      message: `¡Precio del producto ID "${productId}" actualizado a ${updatedVariant.variant.price} ${updatedVariant.variant.price_currency || 'USD'} exitosamente!`,
      data: updatedVariant.variant
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Error inesperado al actualizar precio de Shopify para user ${userId}:`, e.message);
    return NextResponse.json({ status: "error", message: `Error inesperado: ${e.message}. No se pudo actualizar el precio del producto.` }, { status: 200 });
  }
}

export async function GET() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}