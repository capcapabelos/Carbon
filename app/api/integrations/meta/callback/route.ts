import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

export async function GET(request: Request) {
  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL;
  let userId: string | null = null;
  const { searchParams } = new URL(request.url);
  const code = searchParams.get('code');
  userId = searchParams.get('state'); // Este es el userId que pasaste en el paso anterior
  const errorFromFacebook = searchParams.get('error');

  console.log('--- INICIO CALLBACK FACEBOOK ---');
  console.log('User ID recibido del state:', userId);

  try {
    // 1. Manejo de errores que vienen directamente de Facebook (ej. el usuario canceló)
    if (errorFromFacebook) {
      console.error('Error reportado por Facebook:', errorFromFacebook);
      if (userId) {
        await supabaseAdmin
          .from('api_connections')
          .upsert({
            user_id: userId,
            service_type: 'facebook',
            connection_status: 'error',
            error: `Facebook Error: ${errorFromFacebook}`,
            updated_at: new Date().toISOString(),
          }, { onConflict: 'user_id,service_type' });
      }
      return NextResponse.redirect(new URL(`/dashboard/settings?error=${errorFromFacebook}&tab=connections`, baseUrl));
    }

    if (!code || !userId) {
      console.warn('Falta CODE o USER_ID en el callback');
      return NextResponse.redirect(new URL('/dashboard/settings?error=missing_params&tab=connections', baseUrl));
    }

    // 2. Intercambiar CODE por el Access Token del Usuario
    console.log('Intercambiando code por access_token...');
    const tokenResponse = await fetch(
      `https://graph.facebook.com/v12.0/oauth/access_token?client_id=${process.env.FACEBOOK_APP_ID}&client_secret=${process.env.FACEBOOK_APP_SECRET}&redirect_uri=${process.env.FACEBOOK_REDIRECT_URI}&code=${code}`
    );

    const tokenData = await tokenResponse.json();
    if (!tokenResponse.ok) {
      throw new Error(`Error en tokenResponse: ${tokenData.error?.message || 'Unknown'}`);
    }

    const { access_token, expires_in } = tokenData;
    const expiresAt = expires_in ? new Date(Date.now() + expires_in * 1000).toISOString() : null;

    // 3. Obtener las páginas administradas por el usuario (PASO CRUCIAL)
    console.log('Obteniendo cuentas/páginas administradas...');
    const pagesResponse = await fetch(
      `https://graph.facebook.com/me/accounts?access_token=${access_token}`
    );
    const pagesData = await pagesResponse.json();

    if (!pagesData.data || pagesData.data.length === 0) {
      console.error('El usuario no tiene páginas de Facebook o no dio permisos de lectura.');
      throw new Error('no_pages_found');
    }

    // Usamos la primera página para la integración
    const page = pagesData.data[0];
    const pageId = page.id;
    const pageAccessToken = page.access_token;
    const pageName = page.name;

    console.log(`Página encontrada: ${pageName} (ID: ${pageId})`);

    // 4. Guardar en la tabla meta_connected_pages (para que el worker la use)
    console.log('Guardando en tabla meta_connected_pages...');
    const { error: pageDbError } = await supabaseAdmin
      .from('meta_connected_pages')
      .upsert({
        user_id: userId,
        page_id: pageId,
        page_name: pageName,
        access_token: pageAccessToken,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'page_id' });

    if (pageDbError) {
      console.error('Error al guardar en meta_connected_pages:', pageDbError);
      throw pageDbError;
    }

    // 5. Actualizar la conexión general en api_connections
    console.log('Actualizando api_connections...');
    await supabaseAdmin
      .from('api_connections')
      .upsert({
        user_id: userId,
        service_type: 'facebook',
        connection_status: 'connected',
        access_token: access_token, // Token del usuario
        expires_at: expiresAt,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id,service_type' });

    // 6. Suscribir la App a los Webhooks de la Página
    // Esto activa el envío de eventos de Feed, Mensajes y Comentarios hacia tu endpoint
    console.log('Suscribiendo la página a webhooks...');
    const subResponse = await fetch(
  `https://graph.facebook.com/${pageId}/subscribed_apps?subscribed_fields=feed,messages,comments&access_token=${pageAccessToken}`,
  { method: 'POST' }
);
    const subResult = await subResponse.json();
    console.log('Resultado suscripción webhooks:', subResult);

    console.log('--- CALLBACK FINALIZADO CON ÉXITO ---');

    // Redirección final
    const successUrl = new URL('/dashboard/settings', baseUrl);
    successUrl.searchParams.set('facebook_connected', 'true');
    successUrl.searchParams.set('tab', 'connections');
    return NextResponse.redirect(successUrl.toString());

  } catch (error: any) {
    console.error('Error fatal en Facebook Callback:', error.message);
    
    if (userId) {
      await supabaseAdmin
        .from('api_connections')
        .upsert({
          user_id: userId,
          service_type: 'facebook',
          connection_status: 'error',
          error: error.message,
          updated_at: new Date().toISOString(),
        }, { onConflict: 'user_id,service_type' });
    }

    const errorUrl = new URL('/dashboard/settings', baseUrl);
    errorUrl.searchParams.set('error', error.message || 'callback_failed');
    errorUrl.searchParams.set('tab', 'connections');
    return NextResponse.redirect(errorUrl.toString());
  }
}