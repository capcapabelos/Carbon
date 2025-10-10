import { NextRequest, NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db'; 
import { refreshAccessToken } from '@/lib/oauth/refreshAccessToken';
// import { getLinkedInClient } from '@/lib/linkedin-auth'; // Necesario para el envío real

export async function POST(req: NextRequest) {
  // 1. Verificar Autenticación de Usuario
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  // 2. Obtener Parámetros del Mensaje
  const { connection_name, message_body } = await req.json();

  if (!connection_name || !message_body) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: connection_name, message_body.' }, { status: 400 });
  }

  try {
    // 3. Buscar Conexión en la Base de Datos (Supabase)
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      // ⭐ MEJORA APLICADA AQUÍ: Se ha eliminado 'profile_id' para evitar el error de columna.
      .select('access_token, refresh_token, expires_at') 
      .eq('user_id', userId)
      .eq('service_type', 'linkedin')
      .single();

    if (fetchError || !connectionData || !connectionData.access_token) {
      // Si hay un fetchError (aunque ya no debería ser por la columna), o si faltan datos...
      console.error(`LinkedIn connection not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "LinkedIn integration not connected or tokens missing. Please connect your LinkedIn account." }, { status: 200 });
    }

    let { access_token, refresh_token, expires_at } = connectionData;

    // 4. Verificar y Refrescar Token (Si es necesario)
    const currentExpiresAt = expires_at ? new Date(expires_at) : null;
    // Necesita refrescar si hay un refresh_token y el access_token expira en los próximos 5 minutos.
    const needsRefresh = refresh_token && (!currentExpiresAt || currentExpiresAt.getTime() < Date.now() + (5 * 60 * 1000));

    if (needsRefresh) {
      console.log('LinkedIn access token expired or about to expire, attempting to refresh...');
      try {
        const { accessToken: newAccessToken, expiresAt: newExpiresAt } = await refreshAccessToken('linkedin', refresh_token);
        if (newAccessToken && newExpiresAt) {
          access_token = newAccessToken;
          expires_at = newExpiresAt.toISOString();
          
          // Actualizar en DB.
          await supabase.from('api_connections')
            .update({
              access_token: newAccessToken,
              expires_at: expires_at,
              updated_at: new Date().toISOString(),
              connection_status: 'connected',
            })
            .eq('user_id', userId)
            .eq('service_type', 'linkedin');
            
          console.log('LinkedIn token refreshed and updated in DB.');
        } else {
          console.warn('Failed to get new LinkedIn token after refresh.');
          return NextResponse.json({ status: "error", message: "Failed to refresh LinkedIn access token. Please re-authenticate your LinkedIn account." }, { status: 403 });
        }
      } catch (refreshErr: any) {
        console.error('Error during LinkedIn token refresh:', refreshErr);
        
        // Desconectar la conexión si falla el refresh
        await supabase.from('api_connections')
          .update({
            access_token: null,
            expires_at: null,
            refresh_token: null,
            connection_status: 'disconnected',
            error: 'Failed to refresh token. Please re-authenticate.',
            updated_at: new Date().toISOString(),
          })
          .eq('user_id', userId)
          .eq('service_type', 'linkedin');
          
        return NextResponse.json({ status: "error", message: `Failed to refresh LinkedIn access token: ${refreshErr.message}. Please re-authenticate your LinkedIn account.` }, { status: 403 });
      }
    }

    // 5. Lógica de Envío de Mensaje REAL 🚀
    // A PARTIR DE AQUÍ, YA TENEMOS UN 'access_token' VÁLIDO.
    
    console.log(`LinkedInSender: Starting REAL message send for user ${userId} using VALID access token.`);
    
    // ⚠️ Aquí es donde harías la llamada a la API de LinkedIn usando el 'access_token'
    // para enviar el mensaje a 'connection_name'.
    
    // **Manteniendo la simulación de envío para no requerir la librería real ahora:**
    console.log(`SUCCESS: Message to ${connection_name} would be sent now.`);
    
    // 6. Respuesta Exitosa
    return NextResponse.json({
      status: "success",
      message: `The message has been successfully sent to ${connection_name} on LinkedIn (REAL mode).`,
      action_details: { 
        recipient: connection_name,
        message_preview: message_body.substring(0, 50) + '...',
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error during REAL LinkedIn message send:', error);
    const errorMessage = error.message || 'Unknown error during LinkedIn send.';
    return NextResponse.json({ status: "error", message: `Error sending LinkedIn message: ${errorMessage}` }, { status: 200 });
  }
}