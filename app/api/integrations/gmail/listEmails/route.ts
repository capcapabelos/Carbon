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
  // --- KEY FIX HERE ---
  const query = (queryParam && queryParam !== 'undefined') ? queryParam : undefined;
  // -----------------------------
  const maxResults = parseInt(searchParams.get('max_results') || '10', 10);
  const labelsParam = searchParams.get('labels');

  // Ensure 'labels' is undefined if labelsParam is null or the string "undefined"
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
      return NextResponse.json({ status: "error", message: "Gmail integration not connected for this user or tokens missing. Please connect your Gmail account." }, { status: 200 });
    }

    let { access_token, refresh_token, expires_at } = connectionData;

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

    const listOptions: any = {
      userId: 'me',
      maxResults: maxResults,
      q: query, // Now 'query' will be undefined if "undefined" was passed in the URL
    };

    // If no specific query is provided, search the inbox.
    if (!listOptions.q) {
        listOptions.q = 'in:inbox';
    }

    if (labels && labels.length > 0) {
      listOptions.labelIds = labels;
    }

    console.log('DEBUG: Gmail API list options:', listOptions); // <-- DEBUG LOG
    const res = await gmail.users.messages.list(listOptions);
    console.log('DEBUG: Raw Gmail API response (data only):', res.data); // <-- DEBUG LOG

    const messages = res.data.messages;

    if (!messages || messages.length === 0) {
      return NextResponse.json({ emails: [], message: 'No emails matching the search were found.' }, { status: 200 });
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

    console.log(`✅ ${detailedEmails.length} emails listed for user ${userId}`);
    return NextResponse.json({ status: "success", emails: detailedEmails, message: 'Emails listed successfully.' }, { status: 200 });

  } catch (error: any) {
    console.error('Error listing Gmail emails:', error);
    const errorMessage = error.response?.data?.error?.message || error.message || 'Unknown error during Gmail list.';
    return NextResponse.json({ status: "error", message: `Error listing Gmail emails: ${errorMessage}` }, { status: 200 });
  }
}