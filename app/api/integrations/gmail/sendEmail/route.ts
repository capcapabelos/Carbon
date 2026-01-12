import { NextRequest, NextResponse } from 'next/server';
import { google } from 'googleapis';
import { db, supabase } from '@/lib/token-db';
import { refreshAccessToken } from '@/lib/oauth/refreshAccessToken';
import { getGmailOAuthClient } from '@/lib/google-auth';

/**
 * Handler de Gmail con Diagnóstico Avanzado
 * Este componente valida rigurosamente los parámetros y ofrece feedback
 * detallado para facilitar la depuración desde el Worker.
 */
export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  
  // 1. Validación de Identidad
  if (!userId) {
    return NextResponse.json({ 
      status: "error", 
      message: "User ID missing in headers (X-User-Id)" 
    }, { status: 401 });
  }

  // 2. Extracción y Debugging de Payload
  let payload: any;
  try {
    payload = await req.json();
  } catch (e) {
    return NextResponse.json({ 
      status: "error", 
      message: "Invalid JSON body" 
    }, { status: 400 });
  }

  const { to, subject, body, cc, bcc, attachments } = payload;

  // 🟢 MEJORA: Validación descriptiva de parámetros requeridos
  const missingParams = [];
  if (!to || (Array.isArray(to) && to.length === 0)) missingParams.push('to (recipient)');
  if (!subject || subject.trim() === '') missingParams.push('subject');
  if (!body || body.trim() === '') missingParams.push('body');

  if (missingParams.length > 0) {
    console.error(`❌ [Gmail API] Fallo de validación para usuario ${userId}. Faltan: ${missingParams.join(', ')}`);
    return NextResponse.json({ 
      status: "error", 
      message: `Missing required parameters: ${missingParams.join(', ')}`,
      received_keys: Object.keys(payload), // Ayuda a saber si la IA envió nombres de campos incorrectos
      context: "Asegúrate de que el worker esté mapeando correctamente step.output a las llaves 'to', 'subject' y 'body'."
    }, { status: 400 });
  }

  try {
    // 3. Obtención de credenciales desde Supabase
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token, refresh_token, expires_at, profile_email')
      .eq('user_id', userId)
      .eq('service_type', 'gmail')
      .single();

    if (fetchError || !connectionData || !connectionData.access_token) {
      return NextResponse.json({ 
        status: "error", 
        message: "Gmail connection not found or unauthorized. Please connect your account in settings." 
      }, { status: 200 }); // Status 200 para que el worker maneje el mensaje amigablemente
    }

    let { access_token, refresh_token, expires_at, profile_email } = connectionData;

    // 4. Lógica Inteligente de Refresh Token
    const currentExpiresAt = expires_at ? new Date(expires_at) : null;
    const needsRefresh = refresh_token && (!currentExpiresAt || currentExpiresAt.getTime() < Date.now() + (5 * 60 * 1000));

    if (needsRefresh) {
      try {
        const { accessToken: newAccessToken, expiresAt: newExpiresAt } = await refreshAccessToken('gmail', refresh_token);
        if (newAccessToken && newExpiresAt) {
          access_token = newAccessToken;
          expires_at = newExpiresAt.toISOString();
          
          // Actualización en paralelo para no bloquear el envío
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
        console.error('⚠️ [Gmail API] Error al refrescar token, intentando con token actual:', refreshErr);
      }
    }

    // 5. Configuración de Cliente Google
    const oauth2Client = getGmailOAuthClient();
    oauth2Client.setCredentials({
      access_token: access_token,
      refresh_token: refresh_token,
      expiry_date: expires_at ? new Date(expires_at).getTime() : undefined,
    });

    const gmail = google.gmail({ version: 'v1', auth: oauth2Client });

    // 6. Construcción robusta del mensaje MIME
    const emailLines: string[] = [];
    emailLines.push(`From: ${profile_email || 'me'}`);
    
    // 🔍 DIAGNÓSTICO: Log detallado del campo 'to'
    console.log('🔍 [Gmail Debug] Raw "to" value:', JSON.stringify(to));
    console.log('🔍 [Gmail Debug] Type of "to":', typeof to);
    console.log('🔍 [Gmail Debug] Is Array?:', Array.isArray(to));
    
    // 🔥 MEJORA: Limpieza y sanitización del campo 'to'
    let formattedTo: string;
    
    if (Array.isArray(to)) {
      // Filtrar elementos vacíos, null, undefined
      const cleanedEmails = to
        .filter(email => email && typeof email === 'string' && email.trim() !== '')
        .map(email => email.trim());
      
      if (cleanedEmails.length === 0) {
        return NextResponse.json({ 
          status: "error", 
          message: "The 'to' array contains no valid email addresses",
          debug_info: { raw_to: to }
        }, { status: 400 });
      }
      
      formattedTo = cleanedEmails.join(', ');
    } else if (typeof to === 'string') {
      formattedTo = to.trim();
    } else {
      return NextResponse.json({ 
        status: "error", 
        message: `Invalid 'to' field type. Expected string or array, got ${typeof to}`,
        debug_info: { raw_to: to }
      }, { status: 400 });
    }
    
    console.log('🔍 [Gmail Debug] Formatted "to":', formattedTo);
    console.log('🔍 [Gmail Debug] "to" length:', formattedTo?.length);
    
    // Validación final del formato del email
    if (!formattedTo || formattedTo === '') {
      return NextResponse.json({ 
        status: "error", 
        message: "The 'to' field resulted in an empty value after processing",
        debug_info: { raw_to: to, formatted_to: formattedTo }
      }, { status: 400 });
    }
    
    // Validación básica de formato de email
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const emails = formattedTo.split(',').map(e => e.trim());
    const invalidEmails = emails.filter(email => !emailRegex.test(email));
    
    if (invalidEmails.length > 0) {
      return NextResponse.json({ 
        status: "error", 
        message: `Invalid email format detected: ${invalidEmails.join(', ')}`,
        debug_info: { 
          raw_to: to, 
          formatted_to: formattedTo,
          invalid_emails: invalidEmails 
        }
      }, { status: 400 });
    }
    
    emailLines.push(`To: ${formattedTo}`);
    
    if (cc) {
        const ccValue = Array.isArray(cc) ? cc.join(', ') : cc;
        if (ccValue) emailLines.push(`Cc: ${ccValue}`);
    }
    
    if (bcc) {
        const bccValue = Array.isArray(bcc) ? bcc.join(', ') : bcc;
        if (bccValue) emailLines.push(`Bcc: ${bccValue}`);
    }

    // Encoding de Asunto para soportar caracteres especiales/emojis
    emailLines.push(`Subject: =?utf-8?B?${Buffer.from(subject).toString('base64')}?=`);
    emailLines.push('MIME-Version: 1.0');
    
    const boundary = 'storely-ai-boundary-' + Math.random().toString(36).substring(7);
    
    // 7. Manejo de cuerpo y adjuntos
    if (attachments && Array.isArray(attachments) && attachments.length > 0) {
      emailLines.push(`Content-Type: multipart/mixed; boundary="${boundary}"`);
      emailLines.push('');
      emailLines.push(`--${boundary}`);
      emailLines.push('Content-Type: text/html; charset=UTF-8');
      emailLines.push('Content-Transfer-Encoding: base64');
      emailLines.push('');
      emailLines.push(Buffer.from(body).toString('base64'));

      for (const attachment of attachments) {
        if (!attachment.content || !attachment.filename) continue;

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

    console.log('✉️ [Gmail Debug] Final MIME message first 500 chars:', rawMessage.substring(0, 500));

    // 8. Envío a Google
    await gmail.users.messages.send({
      userId: 'me',
      requestBody: { raw: encodedMessage },
    });

    return NextResponse.json({
      status: "success",
      message: 'Email sent successfully.',
      action_details: { to: formattedTo, subject }
    }, { status: 200 });

  } catch (error: any) {
    console.error('🚨 [Gmail API] Critical Error:', error);
    const errorMsg = error.response?.data?.error?.message || error.message || 'Unknown Gmail Error';
    
    return NextResponse.json({ 
      status: "error", 
      message: `Gmail Service Error: ${errorMsg}` 
    }, { status: 500 });
  }
}