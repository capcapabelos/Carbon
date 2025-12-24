// app/api/integrations/facebook/connect/route.ts
import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que lib/db/client.ts exporta supabaseAdmin

const facebookConfig = {
  clientId: process.env.FACEBOOK_APP_ID,
  clientSecret: process.env.FACEBOOK_APP_SECRET,
  redirectUri: process.env.FACEBOOK_REDIRECT_URI,
  // ⭐ CAMBIO QUIRÚRGICO: Scopes ampliados para automatización completa
  scopes: [
    'ads_read',
    'ads_management',
    'pages_manage_metadata',
    'business_management',
    'pages_show_list',
    'email',
    'public_profile',
    'pages_manage_posts',       // Para publicar posts, crear eventos en la página
    'pages_read_engagement',    // Para leer insights y engagement de la página
    'pages_messaging',          // Para gestionar mensajes de la página (chatbots, respuestas)
    // Considera añadir 'manage_pages' si necesitas una gestión más amplia de las páginas
    // o 'publish_to_groups' si vas a interactuar con grupos de Facebook
  ]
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

    // Validación de variables de entorno cruciales
    if (!facebookConfig.clientId || !facebookConfig.redirectUri || !facebookConfig.scopes.length) {
      console.error('ERROR: Missing Facebook client credentials, redirect URI, or scopes not defined.');
      throw new Error('Facebook client credentials, redirect URI, or scopes missing for OAuth initiation.');
    }

    // Facebook OAuth setup
    const authUrl = `https://www.facebook.com/v12.0/dialog/oauth?client_id=${facebookConfig.clientId}&redirect_uri=${facebookConfig.redirectUri}&scope=${facebookConfig.scopes.join(',')}&state=${userId}`;

    // Store status in database
    await supabaseAdmin
      .from('api_connections') // Tu tabla de conexiones API
      .upsert(
        {
          user_id: userId,
          service_type: 'facebook', // Asegúrate de que esta columna sea 'service_type' en tu DB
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
    console.error('Facebook OAuth initiation error:', error);
    return NextResponse.json(
      { message: 'Failed to initiate OAuth', error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    );
  }
}

// Explicitly declare other unsupported methods
export async function GET() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function PUT() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function DELETE() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}