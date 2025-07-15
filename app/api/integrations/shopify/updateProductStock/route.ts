// app/api/integrations/shopify/updateProductStock/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import { SHOPIFY_API_VERSION } from '@/lib/shopify/config';

export async function POST(req: Request) { // Usamos POST para acciones de modificación
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { productId, newStock } = await req.json();

  if (!productId || typeof productId !== 'string') {
    return NextResponse.json({ status: "error", message: "El ID del producto es obligatorio y debe ser una cadena de texto." }, { status: 400 });
  }
  if (typeof newStock !== 'number' || newStock < 0 || !Number.isInteger(newStock)) {
    return NextResponse.json({ status: "error", message: "El nuevo stock debe ser un número entero no negativo." }, { status: 400 });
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

    // Primero, obtener los detalles del producto para encontrar los IDs de las variantes y las cantidades de inventario.
    // Esto es necesario para actualizar el stock a través del InventoryLevel API o la variante directamente.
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

    // Para simplificar, actualizaremos la primera variante.
    // En un caso real, podrías necesitar preguntar al usuario qué variante actualizar
    // o tener una lógica más sofisticada para elegir la variante correcta.
    const firstVariant = variants[0];
    const variantId = firstVariant.id;
    const inventoryItemId = firstVariant.inventory_item_id;
    const locationId = process.env.SHOPIFY_DEFAULT_LOCATION_ID; // Necesitas configurar esto en tus .env

    if (!inventoryItemId) {
      return NextResponse.json({ status: "error", message: `La variante del producto (ID: ${productId}) no tiene un ID de artículo de inventario, por lo que no se puede actualizar el stock.` }, { status: 200 });
    }
    
    // Si tienes múltiples localizaciones y necesitas que la IA pregunte o lo elija:
    // Puedes obtener las localizaciones de inventario llamando a /admin/api/2024-04/locations.json
    // Por ahora, asumimos una localización por defecto o la principal.
    // Si no tienes SHOPIFY_DEFAULT_LOCATION_ID y solo hay una ubicación, puedes intentar obtenerla dinámicamente:
    let effectiveLocationId = locationId;
    if (!effectiveLocationId) {
        console.warn("SHOPIFY_DEFAULT_LOCATION_ID no configurado. Intentando obtener la primera ubicación disponible.");
        const locationsResponse = await fetch(`https://${shop_domain}/admin/api/${SHOPIFY_API_VERSION}/locations.json`, {
            method: 'GET',
            headers: { 'X-Shopify-Access-Token': access_token, 'Content-Type': 'application/json' },
        });
        if (locationsResponse.ok) {
            const locationsData = await locationsResponse.json();
            if (locationsData.locations && locationsData.locations.length > 0) {
                effectiveLocationId = locationsData.locations[0].id;
                console.log(`Usando la primera ubicación de Shopify encontrada: ${effectiveLocationId}`);
            }
        }
        if (!effectiveLocationId) {
            return NextResponse.json({ status: "error", message: `No se pudo determinar una ubicación de inventario para actualizar el stock. Por favor, configura SHOPIFY_DEFAULT_LOCATION_ID.` }, { status: 200 });
        }
    }


    const inventoryLevelPayload = {
      location_id: effectiveLocationId,
      inventory_item_id: inventoryItemId,
      available: newStock,
    };

    const inventoryLevelUpdateUrl = `https://${shop_domain}/admin/api/${SHOPIFY_API_VERSION}/inventory_levels/set.json`;
    const updateResponse = await fetch(inventoryLevelUpdateUrl, {
      method: 'POST',
      headers: {
        'X-Shopify-Access-Token': access_token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(inventoryLevelPayload),
    });

    if (!updateResponse.ok) {
      const errorData = await updateResponse.json();
      console.error(`Shopify API error (${updateResponse.status}) updating stock for product ${productId} for user ${userId}:`, errorData);
      return NextResponse.json({ status: "error", message: `Error al actualizar el stock del producto (ID: ${productId}): ${errorData.errors ? JSON.stringify(errorData.errors) : (errorData.error_description || 'Error desconocido.')}` }, { status: 200 });
    }

    const updatedData = await updateResponse.json();
    return NextResponse.json({
      status: "success",
      message: `¡Stock del producto ID "${productId}" actualizado a ${newStock} unidades exitosamente!`,
      data: updatedData
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Error inesperado al actualizar stock de Shopify para user ${userId}:`, e.message);
    return NextResponse.json({ status: "error", message: `Error inesperado: ${e.message}. No se pudo actualizar el stock.` }, { status: 200 });
  }
}

export async function GET() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}