// app/api/integrations/calendar/status/route.ts
// Este endpoint obtiene el estado de la integración de Google Calendar para un usuario.
// Ahora utiliza Supabase para el almacenamiento de tokens.

import { NextResponse } from 'next/server';
import { db } from '@/lib/logger/token-db'; // Importa tu implementación de DB para tokens (Supabase)

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const userId = searchParams.get('userId');

    if (!userId) {
      console.warn("Calendar Status API: User ID is required.");
      return NextResponse.json(
        { message: 'User ID is required' },
        { status: 400 }
      );
    }

    // Usamos db.collection().doc().get() que devuelve { exists: boolean, data: () => any }
    const docSnap = await db.collection('api_connections')
      .doc(`${userId}_calendar`) // Simula el acceso por docId para mantener la interfaz de db
      .get();

    // Si la simulación de 'get()' en lib/token-db.ts lanza un error, se capturará aquí.
    // Si simplemente devuelve { exists: false }, no hay error aquí.

    let statusToReturn: 'connected' | 'disconnected' | 'pending' | 'error' = 'disconnected';
    let lastUsed: string | null = null;
    let expiresAtIso: string | null = null;
    let errorMessage: string | null = null;

    if (docSnap.exists) {
      const connectionData = docSnap.data();
      if (connectionData) {
        const expires_at_date = connectionData.expires_at ? new Date(connectionData.expires_at) : null;
        const now = new Date();
        const isExpired = expires_at_date && expires_at_date < now;
        
        // Determinar el estado de conexión basado en la lógica de tu aplicación
        if (connectionData.connection_status === 'connected' && !isExpired) {
          statusToReturn = 'connected';
        } else if (connectionData.connection_status === 'pending') {
          statusToReturn = 'pending';
        } else if (isExpired) {
          statusToReturn = 'pending'; // Si expiró, se considera 'pending' para refrescar
          errorMessage = 'Token expired, needs refresh.';
        } else if (connectionData.connection_status === 'error') {
          statusToReturn = 'error';
          errorMessage = connectionData.error || 'Connection error.';
        } else {
          statusToReturn = 'disconnected'; // Por si hay algún otro estado desconocido
        }

        lastUsed = connectionData.last_used_at ? new Date(connectionData.last_used_at).toISOString() : null;
        expiresAtIso = expires_at_date?.toISOString() ?? null;
      }
    }

    const responsePayload = {
      connected: statusToReturn,
      lastUsed: lastUsed,
      expiresAt: expiresAtIso,
      error: errorMessage // Incluir el mensaje de error si aplica
    };
    
    console.log(`[Calendar Status] Returning for userId ${userId}:`, responsePayload);
    return NextResponse.json(responsePayload);

  } catch (error) {
    console.error('Error checking Google Calendar connection:', error);
    return NextResponse.json({
      connected: 'disconnected', // Default a desconectado en caso de error de la API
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