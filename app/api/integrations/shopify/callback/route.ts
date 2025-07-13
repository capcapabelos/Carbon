// app/api/integrations/shopify/callback/route.ts
import { NextResponse } from 'next/server';
// CAMBIO CLAVE: Importa el cliente de Supabase
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que lib/db/client.ts exporta supabaseAdmin

export async function GET(request: Request) {
  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL;
  try {
    const { searchParams } = new URL(request.url);
    const code = searchParams.get('code');
    const shop = searchParams.get('shop');
    const state = searchParams.get('state'); // Contains user_id

    if (!code || !shop || !state) {
      throw new Error('Invalid callback parameters');
    }

    // Exchange code for access token (NO CAMBIA)
    const response = await fetch(`https://${shop}/admin/oauth/access_token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        client_id: process.env.NEXT_PUBLIC_SHOPIFY_API_KEY,
        client_secret: process.env.SHOPIFY_API_SECRET,
        code,
      }),
    });

    const { access_token, scope } = await response.json();

    // Store in Supabase - CAMBIO CLAVE: Migración de `query()` a `supabaseAdmin.from().upsert()`
    // Nota: Estás guardando 'access_token' como un JSON.stringify.
    // Es mejor guardar el access_token directamente como TEXT y tener una columna 'shop_domain'
    // Si tu columna 'access_token' es de tipo TEXT, esto puede causar un error.
    // Asumo que 'access_token' es TEXT y que 'shop_domain' es una columna separada.
    await supabaseAdmin
      .from('api_connections') // Tu tabla de conexiones API
      .upsert(
        {
          user_id: state, // 'state' es el userId
          service_type: 'shopify', // Asegúrate de que esta columna sea 'service_type' en tu DB
          connection_status: 'connected',
          access_token: access_token, // Guardar el token directamente
          shop_domain: shop, // Añadir una columna para el dominio de la tienda Shopify
          scopes: scope, // Guardar los scopes como texto o array de texto
          last_used_at: new Date().toISOString(), // Actualiza la fecha de último uso
          updated_at: new Date().toISOString(), // Para actualizaciones
          created_at: new Date().toISOString(), // Para nuevas inserciones
        },
        {
          onConflict: 'user_id,service_type', // Clave primaria compuesta
        }
      )
      .select(); // Opcional: para obtener el registro insertado/actualizado

    const redirectUrl = new URL('/dashboard/settings', baseUrl);
    redirectUrl.searchParams.set('shopify_connected', 'true');
    redirectUrl.searchParams.set('tab', 'connections');

    return NextResponse.redirect(redirectUrl.toString());
  } catch (error) {
    console.error('Shopify callback error:', error);
    const redirectUrl = new URL('/dashboard/settings', baseUrl);
    redirectUrl.searchParams.set('shopify_connected', 'false');
    redirectUrl.searchParams.set('tab', 'connections');
    redirectUrl.searchParams.set('error', 'shopify_connection_failed');

    // Si hay un error, intenta actualizar el estado de la conexión a 'error'
    const state = new URL(request.url).searchParams.get('state'); // user_id
    if (state) {
      try {
        await supabaseAdmin
          .from('api_connections')
          .upsert(
            {
              user_id: state,
              service_type: 'shopify',
              connection_status: 'error',
              error: error instanceof Error ? error.message : String(error),
              updated_at: new Date().toISOString(),
              created_at: new Date().toISOString(),
            },
            {
              onConflict: 'user_id,service_type',
            }
          );
      } catch (dbError) {
        console.error('Error al guardar el estado de error de Shopify en DB:', dbError);
      }
    }

    return NextResponse.redirect(redirectUrl.toString());
  }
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