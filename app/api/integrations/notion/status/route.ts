import { NextRequest, NextResponse } from 'next/server';
import { Client } from '@notionhq/client'; // Importa el cliente de Notion SDK
// Asume que tienes alguna forma de acceder a tu base de datos aquí
// import { db } from '@/lib/db'; // O como sea que accedas a tu DB

export async function POST(req: NextRequest) {
  if (req.method !== 'POST') {
    return NextResponse.json({ message: 'Method Not Allowed' }, { status: 405 });
  }

  const { userId } = await req.json();

  if (!userId) {
    return NextResponse.json({ message: 'User ID is required.' }, { status: 400 });
  }

  try {
    // TODO: Implementar la lógica para verificar si el usuario tiene un access_token de Notion en tu DB.
    // Esto es un placeholder. Debes consultar tu base de datos.
    // Ejemplo (pseudocódigo):
    // const userNotionIntegration = await db.userIntegrations.findUnique({
    //   where: { userId: userId },
    //   select: { notionAccessToken: true }
    // });
    // const notionAccessToken = userNotionIntegration?.notionAccessToken;

    // Por ahora, para que el error del frontend desaparezca, asumiremos que no está conectado si no tienes la DB lista
    // O puedes usar un access_token de prueba si tienes uno fijo para un usuario en desarrollo.
    const notionAccessToken = null; // Cambia esto para cargar desde tu DB

    let connected = false;
    if (notionAccessToken) {
      // Opcional: Podrías hacer una pequeña llamada de prueba a la API de Notion
      // para verificar que el token es válido, pero no es estrictamente necesario
      // para solo reportar el estado de conexión basado en la DB.
      // const notion = new Client({ auth: notionAccessToken });
      // await notion.users.list({}); // Prueba simple para verificar el token
      connected = true;
    }

    return NextResponse.json({ connected: connected }, { status: 200 });

  } catch (error) {
    console.error('Error al verificar el estado de conexión de Notion:', error);
    // Asegúrate de devolver JSON incluso en caso de error
    return NextResponse.json(
      { message: 'Error checking Notion connection status.', error: error },
      { status: 500 }
    );
  }
}

// Opcional: También necesitas un handler DELETE si tienes un botón de desconexión
export async function DELETE(req: NextRequest) {
  if (req.method !== 'DELETE') {
    return NextResponse.json({ message: 'Method Not Allowed' }, { status: 405 });
  }

  const { userId } = await req.json();

  if (!userId) {
    return NextResponse.json({ message: 'User ID is required.' }, { status: 400 });
  }

  try {
    // TODO: Implementar la lógica para eliminar el access_token de Notion de tu DB para este usuario.
    // Ejemplo (pseudocódigo):
    // await db.userIntegrations.update({
    //   where: { userId: userId },
    //   data: { notionAccessToken: null, notionWorkspaceId: null, notionBotId: null, isNotionConnected: false }
    // });

    return NextResponse.json({ message: 'Notion disconnected successfully.' }, { status: 200 });

  } catch (error) {
    console.error('Error al desconectar Notion:', error);
    return NextResponse.json(
      { message: 'Error disconnecting Notion.', error: error },
      { status: 500 }
    );
  }
}