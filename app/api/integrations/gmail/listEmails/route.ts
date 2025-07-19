// app/api/integrations/gmail/listEmails/route.ts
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

  const { searchParams } = new URL(req.url);
  const queryParam = searchParams.get('query');
  // --- CORRECCIÓN CLAVE AQUÍ ---
  const query = (queryParam && queryParam !== 'undefined') ? queryParam : undefined;
  // -----------------------------
  const maxResults = parseInt(searchParams.get('max_results') || '10', 10);
  const labelsParam = searchParams.get('labels');

  // Asegurarse de que 'labels' sea undefined si labelsParam es nulo o la cadena "undefined"
  const labels = (labelsParam && labelsParam !== 'undefined') ? labelsParam.split(',') : undefined;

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
          return NextResponse.json({ status: "error", message: "Failed to refresh Gmail access token. Por favor, reautentiza tu cuenta de Gmail." }, { status: 403 });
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

    const listOptions: any = {
      userId: 'me',
      maxResults: maxResults,
      q: query, // Ahora 'query' será undefined si se pasó "undefined" en la URL
    };

    // Si no se proporciona una consulta específica, busca en la bandeja de entrada.
    if (!listOptions.q) {
        listOptions.q = 'in:inbox';
    }

    if (labels && labels.length > 0) {
      listOptions.labelIds = labels;
    }

    console.log('DEBUG: Opciones de listado de Gmail API:', listOptions); // <-- LOG DE DEPURACIÓN
    const res = await gmail.users.messages.list(listOptions);
    console.log('DEBUG: Respuesta cruda de Gmail API (solo data):', res.data); // <-- LOG DE DEPURACIÓN

    const messages = res.data.messages;

    if (!messages || messages.length === 0) {
      return NextResponse.json({ emails: [], message: 'No se encontraron correos que coincidan con la búsqueda.' }, { status: 200 });
    }

    const emailDetailsPromises = messages.map(async (message) => {
      try {
        if (!message.id) {
          console.warn('Message ID is missing for an email in the list result.');
          return null;
        }

        const msgDetailsResponse = await gmail.users.messages.get({
          userId: 'me',
          id: message.id,
          format: 'metadata',
        });

        const payload = msgDetailsResponse.data.payload;
        const headers = payload?.headers;

        const subject = headers?.find(h => h.name === 'Subject')?.value || 'No Subject';
        const from = headers?.find(h => h.name === 'From')?.value || 'Unknown Sender';
        const date = headers?.find(h => h.name === 'Date')?.value || new Date().toISOString();

        return {
          id: message.id,
          threadId: message.threadId,
          subject: subject,
          from: from,
          date: date,
        };
      } catch (detailError: any) {
        console.warn(`Could not fetch details for email ID ${message.id}:`, detailError.message || detailError);
        return { id: message.id, subject: 'Error fetching details', from: 'N/A', date: 'N/A', error: detailError.message || 'Unknown detail error' };
      }
    });

    const detailedEmails = (await Promise.all(emailDetailsPromises)).filter(Boolean);

    console.log(`✅ Se listaron ${detailedEmails.length} correos para el usuario ${userId}`);
    return NextResponse.json({ status: "success", emails: detailedEmails, message: 'Correos listados con éxito.' }, { status: 200 });

  } catch (error: any) {
    console.error('Error listing Gmail emails:', error);
    const errorMessage = error.response?.data?.error?.message || error.message || 'Unknown error during Gmail list.';
    return NextResponse.json({ status: "error", message: `Error al listar correos electrónicos de Gmail: ${errorMessage}` }, { status: 200 });
  }
}