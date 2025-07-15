// app/api/integrations/shopify/getProductDetails/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import { SHOPIFY_API_VERSION } from '@/lib/shopify/config';

export async function GET(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const productId = searchParams.get('productId');

  if (!productId || typeof productId !== 'string') {
    return NextResponse.json({ status: "error", message: "El ID del producto es obligatorio y debe ser una cadena de texto." }, { status: 400 });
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

    const shopifyApiUrl = `https://${shop_domain}/admin/api/${SHOPIFY_API_VERSION}/products/${productId}.json`;
    console.log(`Fetching Shopify product details from: ${shopifyApiUrl}`);

    const response = await fetch(shopifyApiUrl, {
      method: 'GET',
      headers: {
        'X-Shopify-Access-Token': access_token,
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      const errorData = await response.json();
      console.error(`Shopify API error (${response.status}) fetching product details for ${productId} for user ${userId}:`, errorData);
      return NextResponse.json({ status: "error", message: `Error al obtener detalles del producto (ID: ${productId}): ${errorData.errors ? JSON.stringify(errorData.errors) : (errorData.error_description || 'Error desconocido de Shopify.')}` }, { status: 200 });
    }

    const data = await response.json();
    const product = data.product;

    if (!product) {
      return NextResponse.json({ status: "success", message: `Producto con ID ${productId} no encontrado en Shopify.` }, { status: 200 });
    }

    // Formatear los detalles del producto para el LLM
    const formattedDetails = {
      id: product.id,
      title: product.title,
      vendor: product.vendor,
      product_type: product.product_type,
      status: product.status,
      created_at: new Date(product.created_at).toLocaleString('es-ES'),
      updated_at: new Date(product.updated_at).toLocaleString('es-ES'),
      tags: product.tags,
      // Incluir variantes con su stock y precio
      variants: product.variants.map((variant: any) => ({
        id: variant.id,
        title: variant.title,
        price: parseFloat(variant.price),
        sku: variant.sku,
        inventory_quantity: variant.inventory_quantity,
        compare_at_price: parseFloat(variant.compare_at_price) || null,
      })),
      images: product.images.map((image: any) => ({
        id: image.id,
        src: image.src,
      })),
      body_html_snippet: product.body_html ? product.body_html.substring(0, 200) + '...' : 'Sin descripción.', // Resumen de la descripción
      // Puedes añadir más campos relevantes aquí
    };

    const message = `Detalles del producto "${formattedDetails.title}" (ID: ${formattedDetails.id}):\n` +
                     `Estado: ${formattedDetails.status}\n` +
                     `Tipo: ${formattedDetails.product_type}\n` +
                     `Vendedor: ${formattedDetails.vendor}\n` +
                     `Creado el: ${formattedDetails.created_at}\n` +
                     `Etiquetas: ${formattedDetails.tags || 'Ninguna'}\n` +
                     `Variantes:\n` +
                     formattedDetails.variants.map((v: any) =>
                       ` - ${v.title} (ID: ${v.id}): Precio: ${v.price}, Stock: ${v.inventory_quantity || 'N/A'}, SKU: ${v.sku || 'N/A'}`
                     ).join('\n') + `\nDescripción (fragmento): ${formattedDetails.body_html_snippet}`;


    return NextResponse.json({
      status: "success",
      message: message,
      data: formattedDetails
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Error inesperado al obtener detalles del producto de Shopify para user ${userId}:`, e.message);
    return NextResponse.json({ status: "error", message: `Error inesperado: ${e.message}. No se pudieron obtener los detalles del producto de Shopify.` }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}