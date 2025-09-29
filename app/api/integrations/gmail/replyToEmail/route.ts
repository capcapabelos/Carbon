// app/api/integrations/gmail/replyToEmail/route.ts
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

  const { email_id, body, reply_all } = await req.json();

  if (!email_id || !body) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: email_id and body for reply.' }, { status: 400 });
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
      return NextResponse.json({ status: "error", message: "Gmail integration not connected for this user or tokens missing. Please connect your Gmail account." }, { status: 200 });
    }

    let { access_token, refresh_token, expires_at, profile_email } = connectionData;

    const currentExpiresAt = expires_at ? new Date(expires_at) : null;
    const needsRefresh = refresh_token && (!currentExpiresAt || currentExpiresAt.getTime() < Date.now() + (5 * 60 * 1000));

    if (needsRefresh) {
      console.log('Gmail access token expired or about to expire, attempting to refresh...');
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
          console.log('Gmail token refreshed and updated in DB.');
        } else {
          console.warn('Failed to get new Gmail token after refresh.');
          return NextResponse.json({ status: "error", message: "Failed to refresh Gmail access token. Please re-authenticate your Gmail account." }, { status: 403 });
        }
      } catch (refreshErr: any) {
        console.error('Error during Gmail token refresh:', refreshErr);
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
        return NextResponse.json({ status: "error", message: `Failed to refresh Gmail access token: ${refreshErr.message}. Please re-authenticate your Gmail account.` }, { status: 403 });
      }
    }

    const oauth2Client = getGmailOAuthClient();
    oauth2Client.setCredentials({
      access_token: access_token,
      refresh_token: refresh_token,
      expiry_date: expires_at ? new Date(expires_at).getTime() : undefined,
    });

    const gmail = google.gmail({ version: 'v1', auth: oauth2Client });

    let actualEmailId = email_id; // Variable para almacenar el ID real del correo

    // ⭐⭐⭐ KEY MODIFICATION: Handle 'latest' as email_id ⭐⭐⭐
    if (email_id === 'latest') {
      console.log('Attempting to get the ID of the latest email for the reply...');
      // Use the same logic as listEmails to get the latest message
      const listRes = await gmail.users.messages.list({ userId: 'me', maxResults: 1, q: 'in:inbox' }); // Añadir 'in:inbox' para asegurar que busca en la bandeja de entrada
      if (listRes.data.messages && listRes.data.messages.length > 0) {
        actualEmailId = listRes.data.messages[0].id;
        console.log(`Latest email ID retrieved: ${actualEmailId}`);
      } else {
        return NextResponse.json({ status: "error", message: "No recent emails found in the inbox to reply to." }, { status: 200 });
      }
    }
    // ⭐⭐⭐ END KEY MODIFICATION ⭐⭐⭐

    // Get the original message to extract threadId and headers for the reply
    const originalMessage = await gmail.users.messages.get({
      userId: 'me',
      id: actualEmailId, // Usamos el ID real aquí
      format: 'metadata', // metadata is sufficient for headers
    });

    const originalHeaders = originalMessage.data.payload?.headers;
    if (!originalHeaders) {
      return NextResponse.json({ status: "error", message: "Could not retrieve headers of the original message for the reply." }, { status: 200 });
    }

    const originalFrom = originalHeaders.find(h => h.name === 'From')?.value || '';
    const originalSubject = originalHeaders.find(h => h.name === 'Subject')?.value || 'No Subject';
    const originalReferences = originalHeaders.find(h => h.name === 'References')?.value || '';
    const originalInReplyTo = originalHeaders.find(h => h.name === 'In-Reply-To')?.value || '';
    const originalTo = originalHeaders.find(h => h.name === 'To')?.value || '';
    const originalCc = originalHeaders.find(h => h.name === 'Cc')?.value || '';

    const extractEmailAddresses = (str: string): string[] => {
      const emailRegex = /([a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+\.[a-zA-Z0-9._-]+)/g;
      const matches = str.match(emailRegex);
      return matches ? matches : [];
    };

    const originalSenderEmail = extractEmailAddresses(originalFrom)[0] || '';
    const originalToEmails = extractEmailAddresses(originalTo);
    const originalCcEmails = extractEmailAddresses(originalCc);

    let replyTo: string[] = [];
    let ccRecipients: string[] = [];

    if (reply_all) {
        const allOriginalRecipients = [
            originalSenderEmail,
            ...originalToEmails,
            ...originalCcEmails
        ].filter(email => email && email.toLowerCase() !== (profile_email || '').toLowerCase());
        
        replyTo = Array.from(new Set(allOriginalRecipients));
    } else {
        replyTo = [originalSenderEmail];
    }
    
    // Ensure the reply subject starts with "Re:"
    const replySubject = originalSubject.startsWith('Re:') ? originalSubject : `Re: ${originalSubject}`;

    const emailLines: string[] = [];
    emailLines.push(`From: ${profile_email || 'me'}`);
    emailLines.push(`To: ${replyTo.join(',')}`);
    if (ccRecipients.length > 0) emailLines.push(`Cc: ${ccRecipients.join(',')}`);

    emailLines.push(`Subject: =?utf-8?B?${Buffer.from(replySubject).toString('base64')}?=`);
    emailLines.push('MIME-Version: 1.0');
    emailLines.push('Content-Type: text/html; charset=UTF-8'); // Use text/html for better formatting
    emailLines.push('Content-Transfer-Encoding: base64');
    emailLines.push(`In-Reply-To: <${actualEmailId}>`); // Usamos el ID real aquí
    emailLines.push(`References: ${originalReferences} <${actualEmailId}>`); // Usamos el ID real aquí
    emailLines.push('');
    // Encode the body in base64
    emailLines.push(Buffer.from(body).toString('base64'));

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
        threadId: originalMessage.data.threadId, // Associate the reply with the original thread
      },
    });

    console.log(`✅ Reply sent successfully to email ID ${actualEmailId} for user ${userId}`);
    return NextResponse.json({
      status: "success",
      message: `Reply sent successfully to email ID ${actualEmailId}.`,
      action_details: {
        replied_to_email_id: actualEmailId,
        reply_subject: replySubject,
        recipients: replyTo,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error(`Error replying to Gmail email ID ${email_id}:`, error);
    const errorMessage = error.response?.data?.error?.message || error.message || 'Unknown error during Gmail reply.';
    return NextResponse.json({ status: "error", message: `Error replying to Gmail email: ${errorMessage}` }, { status: 200 });
  }
}

export async function GET() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}