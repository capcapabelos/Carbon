// app/api/integrations/shopify/test/route.ts
import { NextResponse } from 'next/server';
// CAMBIO CLAVE: Importa el cliente de Supabase
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que lib/db/client.ts exporta supabaseAdmin

export async function POST(request: Request) {
  const { userId, shop } = await request.json(); // 'shop' viene del frontend para la prueba

  try {
    // CAMBIO CLAVE: Migración de `query()` a `supabaseAdmin.from().select().eq().eq().single()`
    const { data: connectionData, error: dbError } = await supabaseAdmin
      .from('api_connections')
      .select('access_token, shop_domain') // Selecciona el access_token y el shop_domain
      .eq('user_id', userId)
      .eq('service_type', 'shopify')
      .single();

    if (dbError && dbError.code !== 'PGRST116') { // PGRST116 = no rows found
        console.error('Error fetching Shopify connection from Supabase DB:', dbError);
        return NextResponse.json({ success: false, message: dbError.message || 'Failed to fetch connection' }, { status: 500 });
    }

    if (!connectionData) {
      return NextResponse.json(
        { success: false, message: 'No Shopify connection found' },
        { status: 404 }
      );
    }

    // Asegúrate de usar el shop_domain de la DB si lo tienes, o el que viene del request.
    // Si la conexión es para 'tu' tienda, el shop_domain de la DB es más fiable.
    const shopDomainToUse = connectionData.shop_domain || shop; 
    const { access_token } = connectionData;

    // Test connection using Fetch (NO CAMBIA)
    const response = await fetch(`https://${shopDomainToUse}/admin/api/2023-10/shop.json`, { // Usa la versión de API que necesites
      headers: {
        'X-Shopify-Access-Token': access_token,
      },
    });
    console.log(response);

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Shopify API request failed: ${response.status} - ${errorText}`);
    }
    const shopData = await response.json();

    return NextResponse.json({
      success: true,
      shop: shopData.shop,
      lastTested: new Date().toISOString()
    });
  } catch (error) {
    console.log(error);
    return NextResponse.json(
      {
        success: false,
        message: 'Test failed',
        error: error instanceof Error ? error.message : 'Unknown error'
      },
      { status: 500 }
    );
  }
}