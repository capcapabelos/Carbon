// app/api/integrations/gmail/listLabels/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { google } from 'googleapis';
import { db, supabase } from '@/lib/token-db';
import { refreshAccessToken } from '@/lib/oauth/refreshAccessToken';
import { getGmailOAuthClient } from '@/lib/google-auth';

export async function GET(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  try {
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token, refresh_token, expires_at') // No necesitamos profile_email aquí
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

    const res = await gmail.users.labels.list({ userId: 'me' });
    const labels = res.data.labels;

    if (!labels || labels.length === 0) {
      return NextResponse.json({ labels: [], message: 'No se encontraron etiquetas en tu cuenta de Gmail.' }, { status: 200 });
    }

    const formattedLabels = labels.map(label => ({
      id: label.id,
      name: label.name,
    }));

    console.log(`✅ Se listaron ${formattedLabels.length} etiquetas para el usuario ${userId}`);
    return NextResponse.json({ status: "success", labels: formattedLabels, message: 'Etiquetas de Gmail listadas con éxito.' }, { status: 200 });

  } catch (error: any) {
    console.error('Error listing Gmail labels:', error);
    const errorMessage = error.response?.data?.error?.message || error.message || 'Unknown error during Gmail label listing.';
    return NextResponse.json({ status: "error", message: `Error al listar las etiquetas de Gmail: ${errorMessage}` }, { status: 200 });
  }
}