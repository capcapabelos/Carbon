// app/api/integrations/gmail/removeLabelFromEmail/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { google } from 'googleapis';
import { db, supabase } from '@/lib/token-db';
import { refreshAccessToken } from '@/lib/oauth/refreshAccessToken';
import { getGmailOAuthClient } from '@/lib/google-auth';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { email_id, label_name } = await req.json();

  if (!email_id || !label_name) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: email_id and label_name.' }, { status: 400 });
  }

  try {
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token, refresh_token, expires_at')
      .eq('user_id', userId)
      .eq('service_type', 'gmail')
      .single();

    if (fetchError || !connectionData || !connectionData.access_token) {
      console.error(`Gmail connection not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "Gmail integration not connected for this user or tokens missing. Por favor, conecta tu cuenta de Gmail." }, { status: 200 });
    }

    let { access_token, refresh_token, expires_at } = connectionData;

    const currentExpiresAt = expires_at ? new Date(expires_at) : null;
    const needsRefresh = refresh_token && (!currentExpiresAt || currentExpiresAt.getTime() < Date.now() + (5 * 60 * 1000));

    if (needsRefresh) {
      console.log('Gmail access token expirado o a punto de expirar, intentando refrescar...');
      try {
        const { accessToken: newAccessToken, expiresAt: newExpiresAt } = await refreshAccessToken('gmail', refresh_token);
        if (newAccessToken && newExpiresAt) {
          access_token = newAccessToken;
          expires_at = newExpiresAt.toISOString();
          await db.collection('api_connections')
            .doc(`${userId}_gmail`)
            .update({
              access_token: newAccessToken,
              expires_at: expires_at,
              updated_at: new Date().toISOString(),
              connection_status: 'connected',
            });
          console.log('Token de Gmail refrescado y actualizado en DB.');
        } else {
          console.warn('Fallo al obtener nuevo token de Gmail después del refresco.');
          return NextResponse.json({ status: "error", message: "Failed to refresh Gmail access token. Por favor, reautentica tu cuenta de Gmail." }, { status: 403 });
        }
      } catch (refreshErr: any) {
        console.error('Error durante el refresco del token de Gmail:', refreshErr);
        await db.collection('api_connections')
          .doc(`${userId}_gmail`)
          .update({
            access_token: null,
            expires_at: null,
            refresh_token: null,
            connection_status: 'disconnected',
            error: 'Failed to refresh token. Please re-authenticate.',
            updated_at: new Date().toISOString(),
          });
        return NextResponse.json({ status: "error", message: `Failed to refresh Gmail access token: ${refreshErr.message}. Por favor, reautentiza tu cuenta de Gmail.` }, { status: 403 });
      }
    }

    const oauth2Client = getGmailOAuthClient();
    oauth2Client.setCredentials({
      access_token: access_token,
      refresh_token: refresh_token,
      expiry_date: expires_at ? new Date(expires_at).getTime() : undefined,
    });

    const gmail = google.gmail({ version: 'v1', auth: oauth2Client });

    const labelsRes = await gmail.users.labels.list({ userId: 'me' });
    const label = labelsRes.data.labels?.find(l => l.name?.toLowerCase() === label_name.toLowerCase());

    if (!label?.id) {
      return NextResponse.json({ status: "error", message: `La etiqueta '${label_name}' no existe en tu cuenta de Gmail. No se puede eliminar algo que no existe.` }, { status: 404 });
    }

    await gmail.users.messages.modify({
      userId: 'me',
      id: email_id,
      requestBody: {
        removeLabelIds: [label.id],
      },
    });

    console.log(`✅ Etiqueta '${label_name}' eliminada del correo ID ${email_id} para el usuario ${userId}`);
    // ⭐ CAMBIO AQUÍ: Añadir detalles clave a la respuesta para el LLM
    return NextResponse.json({
      status: "success",
      message: `Etiqueta '${label_name}' eliminada con éxito del correo.`,
      action_details: { // Nuevo campo con detalles para el LLM
        email_id: email_id,
        label_name: label_name,
        action: 'removed',
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error(`Error removing Gmail label from email ID ${email_id}:`, error);
    const errorMessage = error.response?.data?.error?.message || error.message || 'Unknown error during Gmail label remove.';
    return NextResponse.json({ status: "error", message: `Error al eliminar la etiqueta de correo electrónico de Gmail: ${errorMessage}` }, { status: 200 });
  }
}