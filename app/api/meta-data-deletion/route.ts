// app/api/meta-data-deletion/route.ts
import { NextResponse } from 'next/server';
import crypto from 'crypto';
// CAMBIO CLAVE: Importa el cliente de Supabase
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que lib/db/client.ts exporta supabaseAdmin

// Esta función verifica la firma del signed_request de Facebook
function parseSignedRequest(signedRequest: string, secret: string) {
  const [encodedSignature, payload] = signedRequest.split('.');

  const signature = Buffer.from(encodedSignature, 'base64').toString('hex');
  const data = JSON.parse(Buffer.from(payload, 'base64').toString('utf8'));

  // Asegurarse de que el algoritmo sea HmacSHA256 (el más común)
  if (data.algorithm !== 'HMAC-SHA256') {
    throw new Error('Unknown algorithm');
  }

  const hmac = crypto.createHmac('sha256', secret);
  hmac.update(payload);
  const expectedSignature = hmac.digest('hex');

  if (signature !== expectedSignature) {
    throw new Error('Bad Signed Request: Invalid signature');
  }

  return data;
}

export async function POST(request: Request) {
  try {
    const body = await request.formData(); // Meta envía como application/x-www-form-urlencoded
    const signedRequest = body.get('signed_request') as string;

    if (!signedRequest) {
      return NextResponse.json({ message: 'Missing signed_request' }, { status: 400 });
    }

    const appSecret = process.env.FACEBOOK_APP_SECRET; // Asegúrate de que esta variable sea correcta

    if (!appSecret) {
      throw new Error('FACEBOOK_APP_SECRET is not defined');
    }

    let data;
    try {
      data = parseSignedRequest(signedRequest, appSecret);
    } catch (error) {
      console.error('Error parsing signed request:', error);
      return NextResponse.json({ message: 'Invalid signed_request' }, { status: 403 });
    }

    const facebookUserId = data.user_id; // Este es el ID de usuario de Facebook

    if (!facebookUserId) {
      return NextResponse.json({ message: 'User ID not found in signed_request' }, { status: 400 });
    }

    console.log(`Received data deletion request for Facebook User ID: ${facebookUserId}`);

    // --- AQUÍ VA TU LÓGICA PARA ELIMINAR LOS DATOS DEL USUARIO DE TU BD ---
    // Tendrás que mapear este facebookUserId a tu propio user_id interno si los tienes separados.
    // Asumiendo que 'api_connections' guarda el user_id de tu app y el service_type.
    // También podrías tener una tabla de usuarios con el facebook_user_id.

    // CAMBIO CLAVE: Migración de `query()` a `supabaseAdmin.from().delete()`
    // Opción 1: Si tienes una tabla 'users' que mapea facebook_user_id a tu user_id interno
    // const { data: internalUser, error: userError } = await supabaseAdmin
    //   .from('users')
    //   .select('id') // Asumiendo que 'id' es tu user_id interno
    //   .eq('facebook_user_id', facebookUserId)
    //   .single();

    // if (userError || !internalUser) {
    //   console.error('Error fetching internal user ID for Facebook user:', userError);
    //   return NextResponse.json({ message: 'Internal user not found for Facebook ID' }, { status: 404 });
    // }
    // const internalUserId = internalUser.id;

    // await supabaseAdmin
    //   .from('api_connections')
    //   .delete()
    //   .eq('user_id', internalUserId)
    //   .in('integration_id', ['facebook', 'instagram']); // O 'service_type' si ese es el nombre de tu columna

    // Opción 2: Si 'api_connections' tiene una columna 'facebook_user_id' directamente
    // (Esta es la que estaba comentada en tu código original)
    const { error: deleteError } = await supabaseAdmin
      .from('api_connections')
      .delete()
      .eq('facebook_user_id', facebookUserId) // Asumiendo que esta columna existe en api_connections
      .in('integration_id', ['facebook', 'instagram']); // O 'service_type'

    if (deleteError) {
      console.error('Error deleting Meta connections from Supabase DB:', deleteError);
      return NextResponse.json({ success: false, error: deleteError.message }, { status: 500 });
    }

    // Si tienes otros datos del usuario vinculados a su facebookUserId que no estén en api_connections,
    // también deberías eliminarlos aquí (ej. perfiles de usuario, posts, etc.).
    // Por ejemplo, si tu tabla 'users' tiene 'facebook_user_id' y quieres borrar el usuario completo:
    // const { error: deleteUserError } = await supabaseAdmin
    //   .from('users')
    //   .delete()
    //   .eq('facebook_user_id', facebookUserId);
    // if (deleteUserError) console.error('Error deleting user from Supabase DB:', deleteUserError);


    // --- FIN DE LA LÓGICA DE ELIMINACIÓN ---

    // Respuesta a Meta: importante para confirmar que la eliminación se procesó
    const statusUrl = `https://storelyai.com/data-deletion-status?user_id=${facebookUserId}&status=deleted`; // O una URL interna para seguimiento
    return NextResponse.json({
      url: statusUrl,
      confirmation_code: facebookUserId, // Puedes usar el ID del usuario como código de confirmación
    }, { status: 200 });

  } catch (error) {
    console.error('Data deletion API error:', error);
    return NextResponse.json(
      { message: 'Failed to process data deletion request', error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    );
  }
}