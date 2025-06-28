// app/api/meta-data-deletion/route.ts
import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { query } from '@/lib/db'; // Tu utilidad de base de datos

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

    // Ejemplo: Eliminar la conexión de Meta para este usuario
    await query(
      `DELETE FROM api_connections WHERE user_id = (SELECT user_id FROM users WHERE facebook_user_id = $1) AND (service_type = 'facebook' OR service_type = 'instagram')`,
      [facebookUserId]
    );

    // O si guardas el facebook_user_id directamente en api_connections y es único para el servicio:
    // await query(
    //   `DELETE FROM api_connections WHERE facebook_user_id = $1 AND (service_type = 'facebook' OR service_type = 'instagram')`,
    //   [facebookUserId]
    // );

    // Si tienes otros datos del usuario vinculados a su facebookUserId que no estén en api_connections,
    // también deberías eliminarlos aquí (ej. perfiles de usuario, posts, etc.).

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