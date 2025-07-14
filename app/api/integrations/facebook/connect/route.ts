// app/api/integrations/facebook/connect/route.ts
import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que lib/db/client.ts exporta supabaseAdmin

const facebookConfig = {
  clientId: process.env.FACEBOOK_APP_ID,
  clientSecret: process.env.FACEBOOK_APP_SECRET,
  redirectUri: process.env.FACEBOOK_REDIRECT_URI,
  scopes: ['ads_read', 'ads_management', 'business_management', 'pages_show_list', 'email', 'public_profile']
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

    // Facebook OAuth setup
    // Añadimos un console.log para verificar la URL de redirección que se envía a Facebook
    console.log("Facebook Connect - Redirect URI being used:", facebookConfig.redirectUri);
    const authUrl = `https://www.facebook.com/v12.0/dialog/oauth?client_id=${facebookConfig.clientId}&redirect_uri=${facebookConfig.redirectUri}&scope=${facebookConfig.scopes.join(',')}&state=${userId}`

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
