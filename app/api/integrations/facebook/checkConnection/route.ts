// app/api/integrations/facebook/checkConnection/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db'; // Tu cliente de Supabase

export async function GET(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  try {
    // 1. Obtener el token de Facebook del usuario desde Supabase
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token')
      .eq('user_id', userId)
      .eq('service_type', 'facebook')
      .single();

    if (fetchError || !connectionData) {
      console.error(`Facebook connection not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "No Facebook connection found for this user." }, { status: 200 });
    }

    const facebookAccessToken = connectionData.access_token;
    if (!facebookAccessToken) {
      return NextResponse.json({ status: "error", message: "Facebook access token is missing." }, { status: 200 });
    }

    // 2. Realizar una llamada simple a la API de Facebook Graph para verificar el token
    // Una llamada a /me para obtener información básica del usuario.
    const facebookApiUrl = `https://graph.facebook.com/v19.0/me?fields=id,name&access_token=${facebookAccessToken}`; // Usar la versión de API que uses

    const response = await fetch(facebookApiUrl);

    if (!response.ok) {
      const errorData = await response.json(); // La API de Graph devuelve errores en JSON
      console.error(`Facebook API error (${response.status}) for user ${userId}:`, errorData);
      // Actualizar el estado en Supabase.
      await db.collection('api_connections').doc(`${userId}_facebook`).update({
        connection_status: 'error',
        error: `API error: ${response.status} - ${errorData.error?.message || 'Unknown error'}`,
        access_token: null, // Invalidar el token
        updated_at: new Date().toISOString(),
      });
      return NextResponse.json({ status: "error", message: `Error al verificar Facebook: ${response.status} - ${errorData.error?.message || 'Error desconocido'}. Por favor, intenta reconectar tu cuenta de Facebook.` }, { status: 200 });
    }

    const userData = await response.json();
    // Si la llamada es exitosa, la conexión es válida
    return NextResponse.json({ status: "success", message: `Conexión con Facebook activa para el usuario: ${userData.name}.` }, { status: 200 });

  } catch (e: any) {
    console.error(`Error checking Facebook connection for user ${userId}:`, e.message);
    await db.collection('api_connections').doc(`${userId}_facebook`).update({
      connection_status: 'error',
      error: e.message,
      access_token: null,
      updated_at: new Date().toISOString(),
    });
    return NextResponse.json({ status: "error", message: `Error inesperado al verificar Facebook: ${e.message}.` }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}