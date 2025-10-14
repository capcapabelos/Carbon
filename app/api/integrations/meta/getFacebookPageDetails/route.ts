// app/api/integrations/facebook/getFacebookPageDetails/route.ts
import { NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import axios from 'axios';

const FACEBOOK_GRAPH_API_VERSION = 'v19.0';

export async function GET(req: Request) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const pageId = searchParams.get('page_id');

  if (!pageId || typeof pageId !== 'string') {
    return NextResponse.json({ status: "error", message: "The Facebook Page ID is required to get details." }, { status: 400 });
  }

  try {
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token') // The user token
      .eq('user_id', userId)
      .eq('service_type', 'facebook')
      .single();

    if (fetchError || !connectionData || !connectionData.access_token) {
      console.error(`Facebook connection not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "No Facebook connection found for this user. Please connect Facebook." }, { status: 200 });
    }

    const userAccessToken = connectionData.access_token;

    // 1. Get the page access token
    // Not always necessary to read basic details if the user token already has permissions.
    // But it's a good practice to ensure we operate as the page.
    const pageAccessTokenResponse = await axios.get(
        `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/${pageId}`,
        {
            params: {
                fields: 'access_token',
                access_token: userAccessToken,
            },
        }
    );
    const pageAccessToken = pageAccessTokenResponse.data.access_token;

    if (!pageAccessToken) {
        return NextResponse.json({ status: "error", message: "Could not get the access token for the Facebook page. Ensure you have 'pages_show_list' permissions." }, { status: 200 });
    }


    // 2. Get the page details
    const pageDetailsResponse = await axios.get(
      `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/${pageId}`,
      {
        params: {
          fields: 'id,name,about,category,fan_count,link,website,has_whatsapp_business_number,instagram_business_account', // Relevant fields
          access_token: pageAccessToken, // We use the page token
        },
      }
    );

    const pageDetails = pageDetailsResponse.data;

    console.log(`Facebook page details for ${pageId} successfully retrieved for user ${userId}.`);

    return NextResponse.json({
      status: "success",
      message: `Facebook Page details (ID: ${pageId}) successfully retrieved.`,
      page: {
        id: pageDetails.id,
        name: pageDetails.name,
        about: pageDetails.about || null,
        category: pageDetails.category || null,
        fan_count: pageDetails.fan_count || 0, // 'likes' is now 'fan_count'
        link: pageDetails.link || null,
        website: pageDetails.website || null,
        has_whatsapp_business_number: pageDetails.has_whatsapp_business_number || false,
        instagram_business_account_id: pageDetails.instagram_business_account?.id || null,
      },
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Unexpected error retrieving Facebook details for user ${userId}:`, e.message || e.response?.data);
    let errorMessage = `Unexpected error: ${e.message}. Could not retrieve Facebook page details.`;
    if (e.response?.data?.error) {
      errorMessage = `Facebook API error: ${e.response.data.error.message}`;
      if (e.response.data.error.code === 200) {
          errorMessage += ". Insufficient permissions. Ensure you have 'pages_show_list' or 'pages_read_engagement'.";
      }
    }
    return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}