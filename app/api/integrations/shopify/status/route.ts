// app/api/integrations/shopify/status/route.ts
// Este endpoint obtiene el estado de la integración de Shopify para un usuario.
// Ahora utiliza Supabase para el almacenamiento de tokens.

import { NextResponse } from 'next/server';
import { db } from '@/lib/token-db'; // Importa tu implementación de DB para tokens (Supabase)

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
    // En Supabase, buscamos por user_id y service_type directamente en la tabla 'api_connections'.
    const docSnap = await db.collection('api_connections')
      .doc(`${userId}_shopify`) // Simula el acceso por docId para mantener la interfaz de db
      .get();

    // La interfaz de db.get() devuelve { exists: boolean, data: () => any }.
    // Los errores de la base de datos (red, permisos) se capturan en el bloque catch externo.
    // Si docSnap.exists es false, significa que no hay conexión.

    if (!docSnap.exists) {
      return NextResponse.json({
        connected: 'disconnected',
        lastUsed: null,
        expiresAt: null
      });
    }

    const connectionData = docSnap.data();
    // Esto es una medida de seguridad, ya que si docSnap.exists es true, data() no debería ser null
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
    // Este catch manejará errores de red, de Supabase, o cualquier error inesperado durante la operación db.get()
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