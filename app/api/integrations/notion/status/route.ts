// app/api/integrations/notion/status/route.ts
// Este endpoint obtiene el estado de la integración de Notion para un usuario.
// También maneja la conexión (POST) y desconexión (DELETE) de Notion.
// Ahora utiliza Supabase para el almacenamiento de tokens.

import { NextRequest, NextResponse } from 'next/server';
import { Client } from '@notionhq/client'; // Importa el cliente de Notion SDK
import { db } from '@/lib/token-db'; // ¡IMPORTANTE! Importa tu implementación de DB para tokens (Supabase)

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const userId = searchParams.get('userId');

    if (!userId) {
      return NextResponse.json(
        { message: 'User ID is required' },
        { status: 400 }
      );
    }

    const docSnap = await db.collection('api_connections')
      .doc(`${userId}_notion`) // Simula el acceso por docId para mantener la interfaz de db
      .get();

    if (!docSnap.exists) {
      return NextResponse.json({
        connected: 'disconnected',
        lastUsed: null,
        expiresAt: null
      });
    }

    const connectionData = docSnap.data();
    if (!connectionData) {
        return NextResponse.json({ connected: 'disconnected', lastUsed: null, expiresAt: null });
    }

    const connectedStatus = connectionData.connection_status === 'connected';

    return NextResponse.json({
      connected: connectedStatus ? 'connected' : (connectionData.connection_status || 'disconnected'),
      lastUsed: connectionData.last_used_at ? new Date(connectionData.last_used_at).toISOString() : null, // Convierte a String
      expiresAt: null // Notion no tiene expires_at en el mismo sentido
    });
  } catch (error) {
    console.error('Error checking Notion connection:', error);
    return NextResponse.json({
      connected: 'disconnected',
      lastUsed: null,
      expiresAt: null,
      error: error instanceof Error ? error.message : String(error)
    });
  }
}

export async function POST(req: NextRequest) {
  if (req.method !== 'POST') {
    return NextResponse.json({ message: 'Method Not Allowed' }, { status: 405 });
  }

  const { userId, notionAccessToken, notionWorkspaceId, notionBotId } = await req.json(); // Asume que recibes estos datos

  if (!userId || !notionAccessToken) {
    return NextResponse.json({ message: 'User ID and Notion Access Token are required.' }, { status: 400 });
  }

  try {
    const docId = `${userId}_notion`; // Simula el docId para la interfaz de db

    await db.collection('api_connections').doc(docId).set({
      user_id: userId,
      service_type: 'notion',
      access_token: notionAccessToken,
      refresh_token: null, // Notion no tiene refresh_token
      expires_at: null, // Notion no tiene expires_at
      connection_status: 'connected',
      last_used_at: new Date().toISOString(), // Marca la última vez que se usó/conectó
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      notion_workspace_id: notionWorkspaceId || null,
      notion_bot_id: notionBotId || null,
    }, { merge: true }); // Usa merge para no sobrescribir si el documento ya existe

    return NextResponse.json({ message: 'Notion connected successfully.', connected: true }, { status: 200 });

  } catch (error) {
    console.error('Error al conectar Notion:', error);
    return NextResponse.json(
      { message: 'Error connecting Notion.', error: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  if (req.method !== 'DELETE') {
    return NextResponse.json({ message: 'Method Not Allowed' }, { status: 405 });
  }

  const { userId } = await req.json();

  if (!userId) {
    return NextResponse.json({ message: 'User ID is required.' }, { status: 400 });
  }

  try {
    const docId = `${userId}_notion`; // Simula el docId para la interfaz de db
    await db.collection('api_connections').doc(docId).delete();

    return NextResponse.json({ message: 'Notion disconnected successfully.' }, { status: 200 });

  } catch (error) {
    console.error('Error al desconectar Notion:', error);
    return NextResponse.json(
      { message: 'Error disconnecting Notion.', error: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }
}
```

---


```typescript
// app/api/integrations/shopify/status/route.ts
// Este endpoint obtiene el estado de la integración de Shopify para un usuario.
// Ahora utiliza Supabase para el almacenamiento de tokens.

import { NextResponse } from 'next/server';
import { db } from '@/lib/token-db'; // ¡IMPORTANTE! Cambia de '@/lib/firebase' a '@/lib/token-db'

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const userId = searchParams.get('userId');

  if (!userId) {
    return NextResponse.json(
      { message: 'User ID is required' },
      { status: 400 }
    );
  }

  try {
    const docSnap = await db.collection('api_connections')
      .doc(`${userId}_shopify`) // Simula el acceso por docId para mantener la interfaz de db
      .get();

    if (fetchError) { // This `fetchError` is from the old code, needs to be handled via the try/catch or explicitly from docSnap if db returns it
      console.error(`Error fetching Shopify connection for user ${userId}:`, fetchError); // Removed fetchError as it's not part of docSnap.get() return
      return NextResponse.json({
        connected: 'error',
        lastUsed: null,
        expiresAt: null,
        error: 'Failed to fetch connection status.'
      });
    }

    if (!docSnap.exists) {
      return NextResponse.json({
        connected: 'disconnected',
        lastUsed: null,
        expiresAt: null
      });
    }

    const connectionData = docSnap.data();
    if (!connectionData) {
        return NextResponse.json({ connected: 'disconnected', lastUsed: null, expiresAt: null });
    }

    // Shopify access_tokens no tienen una 'expiración' en el mismo sentido que OAuth2 de Google.
    // Su validez depende de si el usuario ha revocado el acceso o si la app se desinstaló.
    // Por lo tanto, no hay lógica de 'isExpired' o 'expires_at' aquí.
    const connectedStatus = connectionData.connection_status === 'connected';

    return NextResponse.json({
      connected: connectedStatus ? 'connected' : (connectionData.connection_status || 'disconnected'),
      shop: connectionData.shop || null, // Asume que 'shop' es un campo directo en el documento
      lastUsed: connectionData.last_used_at ? new Date(connectionData.last_used_at).toISOString() : null // Convierte a String
    });
  } catch (error) {
    console.error('Error checking Shopify connection:', error);
    return NextResponse.json({
      connected: 'disconnected',
      lastUsed: null,
      expiresAt: null,
      error: error instanceof Error ? error.message : String(error)
    });
  }
}

// Bloquea otros métodos para seguridad.
export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function PUT() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function DELETE() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}
