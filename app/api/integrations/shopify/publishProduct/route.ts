// app/api/integrations/shopify/publishProduct/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import { SHOPIFY_API_VERSION } from '@/lib/shopify/config';

export async function POST(req: Request) { // Usamos POST para acciones de modificación de estado
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { productId, status } = await req.json();

  if (!productId || typeof productId !== 'string') {
    return NextResponse.json({ status: "error", message: "El ID del producto es obligatorio y debe ser una cadena de texto." }, { status: 400 });
  }
  // Validar que el status sea uno de los permitidos
  const allowedStatuses = ["active", "draft", "archived"];
  if (!status || typeof status !== 'string' || !allowedStatuses.includes(status.toLowerCase())) {
    return NextResponse.json({ status: "error", message: `El estado del producto debe ser 'active', 'draft' o 'archived'. Recibido: '${status}'` }, { status: 400 });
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

    const productPayload = {
      product: {
        id: productId,
        status: status.toLowerCase()
      }
    };

    const productUpdateUrl = `https://${shop_domain}/admin/api/${SHOPIFY_API_VERSION}/products/${productId}.json`;
    const response = await fetch(productUpdateUrl, {
      method: 'PUT', // PUT es el método RESTful para actualizar un recurso completo o parcial
      headers: {
        'X-Shopify-Access-Token': access_token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(productPayload),
    });

    if (!response.ok) {
      const errorData = await response.json();
      console.error(`Shopify API error (${response.status}) publishing/unpublishing product ${productId} for user ${userId}:`, errorData);
      return NextResponse.json({ status: "error", message: `Error al cambiar el estado del producto (ID: ${productId}) a "${status}": ${errorData.errors ? JSON.stringify(errorData.errors) : (errorData.error_description || 'Error desconocido.')}` }, { status: 200 });
    }

    const updatedProduct = await response.json();
    return NextResponse.json({
      status: "success",
      message: `¡Estado del producto ID "${productId}" cambiado a "${updatedProduct.product.status}" exitosamente!`,
      data: updatedProduct.product
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Error inesperado al cambiar estado de publicación de Shopify para user ${userId}:`, e.message);
    return NextResponse.json({ status: "error", message: `Error inesperado: ${e.message}. No se pudo cambiar el estado de publicación del producto.` }, { status: 200 });
  }
}

export async function GET() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}