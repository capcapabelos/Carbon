// app/api/integrations/facebook/listManagedPages/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import axios from 'axios';

const FACEBOOK_GRAPH_API_VERSION = 'v19.0';

export async function GET(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  try {
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token') // We need the user token
      .eq('user_id', userId)
      .eq('service_type', 'facebook')
      .single();

    if (fetchError || !connectionData || !connectionData.access_token) {
      console.error(`Facebook connection not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "No Facebook connection found for this user. Please connect Facebook with the appropriate permissions." }, { status: 200 });
    }

    const userAccessToken = connectionData.access_token;

    // Get the list of pages the user manages
    const pagesResponse = await axios.get(
      `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/me/accounts`, // Endpoint to list pages managed by the user
      {
        params: {
          access_token: userAccessToken,
          fields: 'id,name,category,access_token,instagram_business_account', // Request page 'access_token'
        },
      }
    );

    const pages = pagesResponse.data.data; // Array of page objects

    const formattedPages = pages.map((page: any) => ({
      id: page.id,
      name: page.name,
      category: page.category,
      // Note: The access_token returned here is a page token, which you can use directly.
      // You can choose to save it in the DB or use it on the fly if it is long-lived.
      // For simplicity, we only return it here. If you need page token persistence,
      // the Facebook callback should retrieve it and save it as a separate record.
      page_access_token: page.access_token, // This is the page token, crucial for future actions
      instagram_business_account_id: page.instagram_business_account?.id || null, // Instagram account ID if linked
    }));

    console.log(`Managed Facebook pages for user ${userId} listed successfully. Count: ${formattedPages.length}`);

    return NextResponse.json({
      status: "success",
      message: `Managed Facebook pages listed successfully.`,
      pages: formattedPages,
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Unexpected error listing Facebook pages for user ${userId}:`, e.message || e.response?.data);
    let errorMessage = `Unexpected error: ${e.message}. Could not list Facebook pages.`;
    if (e.response?.data?.error) {
      errorMessage = `Facebook API error: ${e.response.data.error.message}`;
      if (e.response.data.error.code === 200) {
          errorMessage += ". Insufficient permissions. Ensure you have 'pages_show_list'.";
      }
    }
    return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}