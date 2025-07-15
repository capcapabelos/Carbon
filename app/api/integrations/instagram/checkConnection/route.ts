// app/api/integrations/instagram/checkConnection/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db'; // Tu cliente de Supabase

export async function GET(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  try {
    // 1. Obtener el token de Instagram del usuario desde Supabase
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token') // Solo necesitamos el access_token para esta verificación
      .eq('user_id', userId)
      .eq('service_type', 'instagram')
      .single();

    if (fetchError || !connectionData) {
      console.error(`Instagram connection not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "No Instagram connection found for this user." }, { status: 200 });
    }

    const instagramAccessToken = connectionData.access_token;
    if (!instagramAccessToken) {
      return NextResponse.json({ status: "error", message: "Instagram access token is missing in DB." }, { status: 200 });
    }

    // 2. Realizar una llamada simple a la API de Instagram Graph para verificar el token
    // ⭐ CAMBIO QUIRÚRGICO AQUÍ: Eliminar 'username' de los fields solicitados.
    // La API Graph de Facebook para Instagram Business Accounts requiere que se use 'id'
    // para verificar el token y no otros campos obsoletos.
    const instagramApiUrl = `https://graph.facebook.com/v19.0/me?fields=id&access_token=${instagramAccessToken}`; // Usar la versión de API que uses (v19.0 es tu log)

    const response = await fetch(instagramApiUrl);

    if (!response.ok) {
      const errorData = await response.json(); // La API de Graph devuelve errores en JSON
      console.error(`Instagram API error (${response.status}) for user ${userId}:`, errorData);
      // Si la API devuelve un error (ej. token inválido, permisos), actualizamos el estado en Supabase.
      await db.collection('api_connections').doc(`${userId}_instagram`).update({
        connection_status: 'error',
        error: `API error: ${response.status} - ${errorData.error?.message || 'Unknown error'}`,
        access_token: null, // Invalidar el token para forzar una reconexión por parte del usuario
        updated_at: new Date().toISOString(),
      });
      return NextResponse.json({ status: "error", message: `Error al verificar Instagram: ${response.status} - ${errorData.error?.message || 'Error desconocido'}. Por favor, intenta reconectar tu cuenta de Instagram.` }, { status: 200 });
    }

    const userData = await response.json();
    // Si la llamada es exitosa, la conexión es válida. El mensaje ahora usa el ID en lugar del username.
    return NextResponse.json({ status: "success", message: `Conexión con Instagram activa para el usuario ID: ${userData.id}.` }, { status: 200 });

  } catch (e: any) {
    // Captura cualquier error inesperado (ej. problemas de red, errores de servidor)
    console.error(`Error checking Instagram connection for user ${userId}:`, e.message);
    await db.collection('api_connections').doc(`${userId}_instagram`).update({
      connection_status: 'error',
      error: e.message,
      access_token: null, // Invalidar el token para seguridad
      updated_at: new Date().toISOString(),
    });
    return NextResponse.json({ status: "error", message: `Error inesperado al verificar Instagram: ${e.message}.` }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}