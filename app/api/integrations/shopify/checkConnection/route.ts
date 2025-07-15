// app/api/integrations/shopify/checkConnection/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db'; // Tu cliente de Supabase
import { SHOPIFY_API_VERSION } from '@/lib/shopify/config'; // Asegúrate de tener este archivo y variable

export async function GET(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  try {
    // 1. Obtener el token de Shopify y el dominio de la tienda del usuario desde Supabase
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      // ⭐ CORRECCIÓN AQUÍ: Cambiado 'shopify_domain' a 'shop_domain'
      .select('access_token, shop_domain')
      .eq('user_id', userId)
      .eq('service_type', 'shopify')
      .single();

    if (fetchError || !connectionData) {
      console.error(`Shopify connection not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "No Shopify connection found for this user." }, { status: 200 });
    }

    // ⭐ CORRECCIÓN AQUÍ: Desestructurar usando el nombre de columna correcto 'shop_domain'
    const { access_token, shop_domain } = connectionData;

    if (!access_token || !shop_domain) {
      return NextResponse.json({ status: "error", message: "Shopify access token or domain is missing in DB." }, { status: 200 });
    }

    // 2. Realizar una llamada simple a la API de Shopify para verificar el token
    const shopifyApiUrl = `https://${shop_domain}/admin/api/${SHOPIFY_API_VERSION}/shop.json`; // Usar shop_domain aquí

    const response = await fetch(shopifyApiUrl, {
      method: 'GET',
      headers: {
        'X-Shopify-Access-Token': access_token,
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error(`Shopify API error (${response.status}) for user ${userId}: ${errorText}`);
      await db.collection('api_connections').doc(`${userId}_shopify`).update({
        connection_status: 'error',
        error: `API error: ${response.status} - ${errorText}`,
        access_token: null, // Invalidar el token para forzar reconexión
        updated_at: new Date().toISOString(),
      });
      return NextResponse.json({ status: "error", message: `Error al verificar Shopify: ${response.status} - ${errorText}. Por favor, intenta reconectar tu tienda Shopify.` }, { status: 200 });
    }

    const shopData = await response.json();
    return NextResponse.json({ status: "success", message: `Conexión con Shopify activa para la tienda: ${shopData.shop.name}.` }, { status: 200 });

  } catch (e: any) {
    console.error(`Error checking Shopify connection for user ${userId}:`, e.message);
    await db.collection('api_connections').doc(`${userId}_shopify`).update({
      connection_status: 'error',
      error: e.message,
      access_token: null,
      updated_at: new Date().toISOString(),
    });
    return NextResponse.json({ status: "error", message: `Error inesperado al verificar Shopify: ${e.message}.` }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}