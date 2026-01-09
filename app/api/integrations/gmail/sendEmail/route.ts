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

  if (!to || (Array.isArray(to) && to.length === 0) || !subject || !body) {
    return NextResponse.json({ status: "error", message: "Missing required parameters: to, subject, or body." }, { status: 400 });
  }

  try {
    // 1. Obtención de conexión
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token, refresh_token, expires_at, profile_email')
      .eq('user_id', userId)
      .eq('service_type', 'gmail')
      .single();

    if (fetchError || !connectionData || !connectionData.access_token) {
      return NextResponse.json({ status: "error", message: "Gmail connection not found. Please connect your account." }, { status: 200 });
    }

    let { access_token, refresh_token, expires_at, profile_email } = connectionData;

    // 2. Lógica de Refresh Token
    const currentExpiresAt = expires_at ? new Date(expires_at) : null;
    const needsRefresh = refresh_token && (!currentExpiresAt || currentExpiresAt.getTime() < Date.now() + (5 * 60 * 1000));

    if (needsRefresh) {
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
        }
      } catch (refreshErr) {
        console.error('Error refreshing Gmail token:', refreshErr);
      }
    }

    const oauth2Client = getGmailOAuthClient();
    oauth2Client.setCredentials({
      access_token: access_token,
      refresh_token: refresh_token,
      expiry_date: expires_at ? new Date(expires_at).getTime() : undefined,
    });

    const gmail = google.gmail({ version: 'v1', auth: oauth2Client });

    // 3. Construcción del Email MIME (Con corrección de Arrays)
    const emailLines: string[] = [];
    emailLines.push(`From: ${profile_email || 'me'}`);
    
    // 🟢 MEJORA: Manejo robusto de destinatarios
    emailLines.push(`To: ${Array.isArray(to) ? to.join(',') : to}`);
    
    if (cc) {
        const ccValue = Array.isArray(cc) ? cc.join(',') : cc;
        if (ccValue && ccValue.length > 0) emailLines.push(`Cc: ${ccValue}`);
    }
    
    if (bcc) {
        const bccValue = Array.isArray(bcc) ? bcc.join(',') : bcc;
        if (bccValue && bccValue.length > 0) emailLines.push(`Bcc: ${bccValue}`);
    }

    emailLines.push(`Subject: =?utf-8?B?${Buffer.from(subject).toString('base64')}?=`);
    emailLines.push('MIME-Version: 1.0');
    
    const boundary = 'apple-automation-boundary-' + Math.random().toString(36).substring(7);
    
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
        
        const base64Content = attachment.content.includes('base64,') 
          ? attachment.content.split('base64,')[1] 
          : attachment.content;
          
        emailLines.push(base64Content);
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
      requestBody: { raw: encodedMessage },
    });

    return NextResponse.json({
      status: "success",
      message: 'Email sent successfully.',
      action_details: { to, subject }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error sending Gmail:', error);
    const msg = error.response?.data?.error?.message || error.message || 'Error';
    return NextResponse.json({ status: "error", message: `Gmail Error: ${msg}` }, { status: 200 });
  }
}