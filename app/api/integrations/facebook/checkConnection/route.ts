// app/api/integrations/facebook/checkConnection/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db'; // Your Supabase client

export async function GET(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  try {
    // 1. Get the user's Facebook token from Supabase
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token')
      .eq('user_id', userId)
      .eq('service_type', 'facebook')
      .single();

    if (fetchError || !connectionData) {
      console.error(`Facebook connection not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "No Facebook connection found for this user." }, { status: 200 });
    }

    const facebookAccessToken = connectionData.access_token;
    if (!facebookAccessToken) {
      return NextResponse.json({ status: "error", message: "Facebook access token is missing." }, { status: 200 });
    }

    // 2. Make a simple call to the Facebook Graph API to verify the token
    // A call to /me to get basic user information.
    const facebookApiUrl = `https://graph.facebook.com/v19.0/me?fields=id,name&access_token=${facebookAccessToken}`; // Use the API version you are using

    const response = await fetch(facebookApiUrl);

    if (!response.ok) {
      const errorData = await response.json(); // The Graph API returns errors in JSON
      console.error(`Facebook API error (${response.status}) for user ${userId}:`, errorData);
      // Update the status in Supabase.
      await db.collection('api_connections').doc(`${userId}_facebook`).update({
        connection_status: 'error',
        error: `API error: ${response.status} - ${errorData.error?.message || 'Unknown error'}`,
        access_token: null, // Invalidate the token
        updated_at: new Date().toISOString(),
      });
      return NextResponse.json({ status: "error", message: `Error al verificar Facebook: ${response.status} - ${errorData.error?.message || 'Error desconocido'}. Por favor, intenta reconectar tu cuenta de Facebook.` }, { status: 200 });
    }

    const userData = await response.json();
    // If the call is successful, the connection is valid
    return NextResponse.json({ status: "success", message: `Conexión con Facebook activa para el usuario: ${userData.name}.` }, { status: 200 });

  } catch (e: any) {
    // Catch any unexpected error (e.g., network issues, server errors)
    console.error(`Error checking Facebook connection for user ${userId}:`, e.message);
    await db.collection('api_connections').doc(`${userId}_facebook`).update({
      connection_status: 'error',
      error: e.message,
      access_token: null,
      updated_at: new Date().toISOString(),
    });
    return NextResponse.json({ status: "error", message: `Error inesperado al verificar Facebook: ${e.message}.` }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}