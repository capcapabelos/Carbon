// app/api/integrations/gmail/readEmail/route.ts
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
  const emailId = searchParams.get('email_id');

  if (!emailId) {
    return NextResponse.json({ status: "error", message: 'Email ID is required to read a specific email.' }, { status: 400 });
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

    const res = await gmail.users.messages.get({
      userId: 'me',
      id: emailId,
      format: 'full',
    });

    const message = res.data;
    const headers = message.payload?.headers;

    const subject = headers?.find(h => h.name === 'Subject')?.value || 'No Subject';
    const from = headers?.find(h => h.name === 'From')?.value || 'Unknown Sender';
    const date = headers?.find(h => h.name === 'Date')?.value || new Date().toISOString();

    function getMessageBody(payload: any): string {
      let body = '';
      if (payload.parts) {
        for (const part of payload.parts) {
          if (part.mimeType === 'text/plain' && part.body?.data) {
            body += Buffer.from(part.body.data, 'base64').toString('utf8');
          } else if (part.mimeType === 'text/html' && part.body?.data) {
            body += Buffer.from(part.body.data, 'base64').toString('utf8');
          } else if (part.parts) {
            body += getMessageBody(part);
          }
        }
      } else if (payload.body?.data) {
        body = Buffer.from(payload.body.data, 'base64').toString('utf8');
      }
      return body;
    }

    const bodyContent = getMessageBody(message.payload);

    console.log(`✅ Correo ID ${emailId} leído con éxito para el usuario ${userId}`);
    return NextResponse.json({
      status: "success",
      id: message.id,
      threadId: message.threadId,
      subject: subject,
      from: from,
      date: date,
      body: bodyContent,
    }, { status: 200 });

  } catch (error: any) {
    console.error(`Error reading Gmail email ID ${emailId}:`, error);
    const errorMessage = error.response?.data?.error?.message || error.message || 'Unknown error during Gmail read.';
    return NextResponse.json({ status: "error", message: `Error al leer correo electrónico de Gmail: ${errorMessage}` }, { status: 200 });
  }
}