// app/api/integrations/instagram/test/route.ts
import { NextResponse } from 'next/server';
// CAMBIO CLAVE: Importa el cliente de Supabase
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que lib/db/client.ts exporta supabaseAdmin

export async function POST(request: Request) {
  try {
    const { userId } = await request.json();

    if (!userId) {
      return NextResponse.json(
        { message: 'User ID is required' },
        { status: 400 }
      );
    }

    // CAMBIO CLAVE: Migración de `query()` a `supabaseAdmin.from().select().eq().eq().single()`
    const { data: connectionData, error: dbError } = await supabaseAdmin
      .from('api_connections')
      .select('access_token, refresh_token, expires_at') // Asegúrate de seleccionar expires_at también
      .eq('user_id', userId)
      .eq('service_type', 'instagram')
      .single();

    if (dbError && dbError.code !== 'PGRST116') { // PGRST116 = no rows found
        console.error('Error fetching Instagram connection from Supabase DB:', dbError);
        return NextResponse.json({ message: dbError.message || 'Failed to fetch connection' }, { status: 500 });
    }

    if (!connectionData) {
      return NextResponse.json(
        { success: false, message: 'No Instagram connection found' },
        { status: 404 }
      );
    }

    const connection = connectionData; // data es directamente el objeto
    const isExpired = connection.expires_at && new Date(connection.expires_at) < new Date();
    
    if (isExpired) {
      return NextResponse.json(
        { success: false, message: 'Token expired' },
        { status: 404 }
      );
    }

    const { access_token } = connection;
    // Test connection using Fetch
    const testUrl = new URL('https://graph.facebook.com/me');
    testUrl.searchParams.append('access_token', access_token);
    testUrl.searchParams.append('fields', 'id,name,email'); // O los campos que necesites para probar

    const fbResponse = await fetch(testUrl.toString());

    if (!fbResponse.ok) {
      const errorData = await fbResponse.json();
      throw new Error(errorData.error?.message || 'Facebook API error');
    }
    console.log(fbResponse); // Deberías loguear fbResponse.json() o text() para ver el cuerpo
    const shopData = await fbResponse.json(); // Asumo que esto es lo que quieres

    return NextResponse.json({
      success: true,
      shop: shopData, // Devuelve los datos de la cuenta de Facebook/Instagram
      lastTested: new Date().toISOString()
    });
  } catch (error) {
    console.log(error);
    return NextResponse.json(
      {
        success: false,
        message: 'Test failed',
        error: error instanceof Error ? error.message : 'Unknown error'
      },
      { status: 500 }
    );
  }
}