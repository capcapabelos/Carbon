// app/api/integrations/instagram/checkConnection/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db'; // Your Supabase client

export async function GET(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  try {
    // 1. Get the user's Instagram token from Supabase
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token') // We only need the access_token for this check
      .eq('user_id', userId)
      .eq('service_type', 'instagram')
      .single();

    if (fetchError || !connectionData) {
      console.error(`Instagram connection not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "No Instagram connection found for this user." }, { status: 200 });
    }

    const instagramAccessToken = connectionData.access_token;
    if (!instagramAccessToken) {
      return NextResponse.json({ status: "error", message: "Instagram access token is missing in DB." }, { status: 200 });
    }

    // 2. Make a simple call to the Instagram Graph API to verify the token
    // ⭐ SURGICAL CHANGE HERE: Remove 'username' from the requested fields.
    // The Facebook Graph API for Instagram Business Accounts requires 'id' to be used
    // to verify the token, and not other deprecated fields.
    const instagramApiUrl = `https://graph.facebook.com/v19.0/me?fields=id&access_token=${instagramAccessToken}`; // Use the API version you are using (v19.0 is your log)

    const response = await fetch(instagramApiUrl);

    if (!response.ok) {
      const errorData = await response.json(); // The Graph API returns errors in JSON
      console.error(`Instagram API error (${response.status}) for user ${userId}:`, errorData);
      // If the API returns an error (e.g., invalid token, permissions), we update the status in Supabase.
      await db.collection('api_connections').doc(`${userId}_instagram`).update({
        connection_status: 'error',
        error: `API error: ${response.status} - ${errorData.error?.message || 'Unknown error'}`,
        access_token: null, // Invalidate the token to force a reconnection by the user
        updated_at: new Date().toISOString(),
      });
      return NextResponse.json({ status: "error", message: `Error verifying Instagram: ${response.status} - ${errorData.error?.message || 'Unknown error'}. Please try reconnecting your Instagram account.` }, { status: 200 });
    }

    const userData = await response.json();
    // If the call is successful, the connection is valid. The message now uses the ID instead of the username.
    return NextResponse.json({ status: "success", message: `Instagram connection active for user ID: ${userData.id}.` }, { status: 200 });

  } catch (e: any) {
    // Catch any unexpected error (e.g., network issues, server errors)
    console.error(`Error checking Instagram connection for user ${userId}:`, e.message);
    await db.collection('api_connections').doc(`${userId}_instagram`).update({
      connection_status: 'error',
      error: e.message,
      access_token: null, // Invalidate the token for security
      updated_at: new Date().toISOString(),
    });
    return NextResponse.json({ status: "error", message: `Unexpected error verifying Instagram: ${e.message}.` }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}