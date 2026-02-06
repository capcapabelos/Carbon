import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

// Validación de variables de entorno
if (!process.env.NEXT_PUBLIC_BASE_URL) { throw new Error('Missing NEXT_PUBLIC_BASE_URL'); }
if (!process.env.BOX_CLIENT_ID) { throw new Error('Missing BOX_CLIENT_ID'); }
if (!process.env.BOX_CLIENT_SECRET) { throw new Error('Missing BOX_CLIENT_SECRET'); }

const BOX_REDIRECT_URI = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/box/callback`;
const BOX_AUTH_URL = 'https://account.box.com/api/oauth2/authorize';

// Scope 'item_read' permite leer archivos y metadatos sin pedir permisos de escritura
const BOX_SCOPES = ['item_read'];

export async function POST(request: Request) {
  try {
    const { userId } = await request.json();

    if (!userId) {
      return NextResponse.json({ message: 'User ID is required' }, { status: 400 });
    }

    // Construcción de la URL de autorización
    // approval_prompt=force asegura que el usuario pueda cambiar de cuenta y no use la caché
    const authUrl = `${BOX_AUTH_URL}?` +
      `client_id=${process.env.BOX_CLIENT_ID}&` +
      `redirect_uri=${encodeURIComponent(BOX_REDIRECT_URI)}&` +
      `response_type=code&` +
      `scope=${encodeURIComponent(BOX_SCOPES.join(' '))}&` +
      `state=${userId}&` +
      `approval_prompt=force`; 

    // Guardar estado pendiente en la DB
    await supabaseAdmin
      .from('api_connections')
      .upsert(
        {
          user_id: userId,
          service_type: 'box',
          connection_status: 'pending',
          updated_at: new Date().toISOString(),
          created_at: new Date().toISOString(),
        },
        { onConflict: 'user_id,service_type' }
      );

    return NextResponse.json({ authUrl });
  } catch (error) {
    console.error('Box OAuth initiation error:', error);
    return NextResponse.json(
      { message: 'Failed to initiate Box OAuth', error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    );
  }
}

export async function GET() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }