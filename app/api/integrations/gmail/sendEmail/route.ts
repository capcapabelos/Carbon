// app/api/integrations/gmail/sendEmail/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { google } from 'googleapis';
import { db, supabase } from '@/lib/token-db';
import { refreshAccessToken } from '@/lib/oauth/refreshAccessToken';
import { getGmailOAuthClient } from '@/lib/google-auth';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { to, subject, body, cc, bcc, attachments } = await req.json();

  if (!to || to.length === 0 || !subject || !body) {
    return NextResponse.json({ status: "error", message: "Missing required email parameters: to, subject, or body." }, { status: 400 });
  }

  try {
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token, refresh_token, expires_at, profile_email')
      .eq('user_id', userId)
      .eq('service_type', 'gmail')
      .single();

    if (fetchError || !connectionData || !connectionData.access_token) {
      console.error(`Gmail connection not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "Gmail integration not connected for this user or tokens missing. Por favor, conecta tu cuenta de Gmail." }, { status: 200 });
    }

    let { access_token, refresh_token, expires_at, profile_email } = connectionData;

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

    const emailLines: string[] = [];
    emailLines.push(`From: ${profile_email || 'me'}`);
    emailLines.push(`To: ${to.join(',')}`);
    if (cc && cc.length > 0) emailLines.push(`Cc: ${cc.join(',')}`);
    if (bcc && bcc.length > 0) emailLines.push(`Bcc: ${bcc.join(',')}`);
    emailLines.push(`Subject: =?utf-8?B?${Buffer.from(subject).toString('base64')}?=`);
    emailLines.push('MIME-Version: 1.0');
    
    let boundary = 'gmail-boundary-for-attachments-xyz123';
    
    if (attachments && attachments.length > 0) {
      emailLines.push(`Content-Type: multipart/mixed; boundary="${boundary}"`);
      emailLines.push('');
      emailLines.push(`--${boundary}`);
      emailLines.push('Content-Type: text/html; charset=UTF-8');
      emailLines.push('Content-Transfer-Encoding: base64');
      emailLines.push('');
      emailLines.push(Buffer.from(body).toString('base64'));

      for (const attachment of attachments) {
        emailLines.push(`--${boundary}`);
        emailLines.push(`Content-Type: ${attachment.type || 'application/octet-stream'}; name="${attachment.filename}"`);
        emailLines.push('Content-Transfer-Encoding: base64');
        emailLines.push(`Content-Disposition: attachment; filename="${attachment.filename}"`);
        emailLines.push('');
        emailLines.push(attachment.content.split(',')[1] || attachment.content);
      }
      emailLines.push(`--${boundary}--`);
    } else {
      emailLines.push('Content-Type: text/html; charset=UTF-8');
      emailLines.push('Content-Transfer-Encoding: base64');
      emailLines.push('');
      emailLines.push(Buffer.from(body).toString('base64'));
    }

    const rawMessage = emailLines.join('\r\n');
    const encodedMessage = Buffer.from(rawMessage)
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');

    await gmail.users.messages.send({
      userId: 'me',
      requestBody: {
        raw: encodedMessage,
      },
    });

    console.log(`✅ Correo enviado con éxito para el usuario ${userId}`);
    // ⭐ CAMBIO AQUÍ: Añadir detalles clave a la respuesta para el LLM
    return NextResponse.json({
      status: "success",
      message: 'Correo enviado con éxito.',
      action_details: { // Nuevo campo con detalles para el LLM
        to: to,
        subject: subject,
        // No incluyas el 'body' completo aquí.
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error sending Gmail email:', error);
    const errorMessage = error.response?.data?.error?.message || error.message || 'Unknown error during Gmail send.';
    return NextResponse.json({ status: "error", message: `Error al enviar correo electrónico de Gmail: ${errorMessage}` }, { status: 200 });
  }
}