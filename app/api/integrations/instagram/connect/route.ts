// app/api/integrations/instagram/connect/route.ts
import { NextResponse } from 'next/server';
// CAMBIO CLAVE: Importa el cliente de Supabase
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que lib/db/client.ts exporta supabaseAdmin

const facebookConfig = {
  clientId: process.env.FACEBOOK_APP_ID,
  clientSecret: process.env.FACEBOOK_APP_SECRET,
  redirectUri: process.env.INSTAGRAM_REDIRECT_URI,
  scopes: ['instagram_basic',
    'pages_manage_posts',
    'instagram_content_publish',
    'pages_show_list',
    'pages_read_engagement',
    'instagram_manage_insights',
    'instagram_manage_comments']
};

export async function POST(request: Request) {
  try {
    const { userId } = await request.json();

    if (!userId) {
      return NextResponse.json(
        { message: 'User ID is required' },
        { status: 400 }
      );
    }

    // Instagram OAuth setup
    const authUrl = `https://www.facebook.com/v12.0/dialog/oauth?client_id=${facebookConfig.clientId}&redirect_uri=${facebookConfig.redirectUri}&scope=${facebookConfig.scopes.join(',')}&state=${userId}`

    // Store status in database - CAMBIO CLAVE: Migración de `query()` a `supabaseAdmin.from().upsert()`
    await supabaseAdmin
      .from('api_connections') // Tu tabla de conexiones API
      .upsert(
        {
          user_id: userId,
          service_type: 'instagram', // Asegúrate de que esta columna sea 'service_type' en tu DB
          connection_status: 'pending',
          updated_at: new Date().toISOString(), // Actualiza la fecha de actualización
          created_at: new Date().toISOString(), // Para nuevas inserciones
        },
        {
          onConflict: 'user_id,service_type', // Columnas para detectar conflicto
        }
      )
      .select(); // Opcional: para obtener el registro insertado/actualizado

    return NextResponse.json({ authUrl });
  } catch (error) {
    console.error('Instagram OAuth initiation error:', error);
    return NextResponse.json(
      { message: 'Failed to initiate Instagram OAuth', error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    );
  }
}

// Explicitly declare other unsupported methods (NO CAMBIAN)
export async function GET() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function PUT() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function DELETE() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}