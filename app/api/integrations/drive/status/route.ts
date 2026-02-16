// app/api/integrations/drive/status/route.ts
// Este endpoint obtiene el estado de la integración de Google Drive para un usuario.
// Ahora utiliza Supabase para el almacenamiento de tokens.

import { NextResponse } from 'next/server';
import { db } from '@/lib/logger/token-db'; // Importa tu implementación de DB para tokens (Supabase)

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
      .doc(`${userId}_drive`) // Simula el acceso por docId para mantener la interfaz de db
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

    const expires_at = connectionData.expires_at ? new Date(connectionData.expires_at) : null;
    const isExpired = expires_at && expires_at < new Date();
    const connected = (connectionData.connection_status === 'connected' && !isExpired);

    return NextResponse.json({
      connected: (isExpired) ? 'pending' : connected ? 'connected' : (connectionData.connection_status || 'disconnected'),
      lastUsed: connectionData.last_used_at ? new Date(connectionData.last_used_at).toISOString() : null, // Convierte a String
      expiresAt: expires_at?.toISOString() ?? null
    });
  } catch (error) {
    console.error('Error checking Google Drive connection:', error);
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
  return NextResponse.json(
    { message: 'Method not allowed' },
    { status: 405 }
  );
}

export async function PUT() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function DELETE() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}
