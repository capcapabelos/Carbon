// app/api/integrations/shopify/connect/route.ts
import { NextResponse } from 'next/server';
// CAMBIO CLAVE: Importa el cliente de Supabase
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que lib/db/client.ts exporta supabaseAdmin

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const userId = searchParams.get('userId');
  const shop = searchParams.get('shop');

  if (!userId || !shop) {
    return NextResponse.json(
      { error: 'Missing user ID or shop domain' },
      { status: 400 }
    );
  }

  // Shopify OAuth setup (NO CAMBIA)
  const redirectUri = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/shopify/callback`;
  const scopes = ['read_products', 'write_products', 'read_orders', 'write_inventory']; // Adjust scopes as needed
  const installUrl = `https://${shop}/admin/oauth/authorize?client_id=${process.env.NEXT_PUBLIC_SHOPIFY_API_KEY
    }&scope=${scopes.join(',')}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${userId}`;

  // Store status in database - CAMBIO CLAVE: Migración de `query()` a `supabaseAdmin.from().upsert()`
  await supabaseAdmin
    .from('api_connections') // Tu tabla de conexiones API
    .upsert(
      {
        user_id: userId,
        service_type: 'shopify', // Asegúrate de que esta columna sea 'service_type' en tu DB
        connection_status: 'pending',
        shop_domain: shop, // Guardar el dominio de la tienda
        updated_at: new Date().toISOString(), // Actualiza la fecha de actualización
        created_at: new Date().toISOString(), // Para nuevas inserciones
      },
      {
        onConflict: 'user_id,service_type', // Columnas para detectar conflicto
      }
    )
    .select(); // Opcional: para obtener el registro insertado/actualizado

  return NextResponse.redirect(installUrl);
}

// Explicitly declare other unsupported methods (NO CAMBIAN)
export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function PUT() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function DELETE() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}