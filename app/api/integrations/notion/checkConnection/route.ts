// app/api/integrations/notion/checkConnection/route.ts
import { NextResponse } from 'next/server';
import { Client as NotionClient } from '@notionhq/client'; // Importa el cliente de Notion
import { db, supabase } from '@/lib/token-db'; // Tu cliente de Supabase

export async function GET(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  try {
    // 1. Obtener el token de Notion del usuario desde Supabase
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token')
      .eq('user_id', userId)
      .eq('service_type', 'notion')
      .single();

    if (fetchError || !connectionData) {
      console.error(`Notion connection not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "No Notion connection found for this user." }, { status: 200 });
    }

    const notionAccessToken = connectionData.access_token;
    if (!notionAccessToken) {
      return NextResponse.json({ status: "error", message: "Notion access token is missing." }, { status: 200 });
    }

    // 2. Inicializar el cliente de Notion con el token
    const notion = new NotionClient({ auth: notionAccessToken });

    // 3. Realizar una llamada simple a la API de Notion para verificar el token
    // Una buena forma es intentar listar usuarios o buscar bases de datos.
    // La llamada a `users.list()` es ligera y solo requiere autenticación.
    await notion.users.list({});

    // Si la llamada es exitosa, la conexión es válida
    return NextResponse.json({ status: "success", message: "Conexión con Notion activa. ¡Listo para interactuar con tus bases de datos y páginas!" }, { status: 200 });

  } catch (e: any) {
    console.error(`Error checking Notion connection for user ${userId}:`, e.message);
    // Si hay un error, es probable que el token sea inválido o haya expirado.
    // Actualizar el estado en Supabase para reflejar el problema.
    await db.collection('api_connections').doc(`${userId}_notion`).update({
      connection_status: 'error',
      error: e.message,
      access_token: null, // Invalidar el token para forzar reconexión
      updated_at: new Date().toISOString(),
    });
    return NextResponse.json({ status: "error", message: `Error al verificar Notion: ${e.message}. Por favor, intenta reconectar tu cuenta de Notion.` }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}