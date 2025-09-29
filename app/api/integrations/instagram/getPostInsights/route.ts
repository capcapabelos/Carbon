// app/api/integrations/instagram/getPostInsights/route.ts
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
  const instagramMediaId = searchParams.get('instagram_media_id');
  const facebookPageId = searchParams.get('facebook_page_id');
  const metricTypesParam = searchParams.get('metric_types');

  if (!instagramMediaId || typeof instagramMediaId !== 'string') {
    return NextResponse.json({ status: "error", message: "The Instagram post ID (instagram_media_id) is required." }, { status: 400 });
  }
  if (!facebookPageId || typeof facebookPageId !== 'string') {
    return NextResponse.json({ status: "error", message: "The Facebook Page ID is required." }, { status: 400 });
  }

  const metrics = metricTypesParam ? metricTypesParam.split(',') : ['likes', 'comments_count', 'reach', 'impressions'];

  try {
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token')
      .eq('user_id', userId)
      .eq('service_type', 'facebook') // Assumes the Instagram token is obtained through the Facebook connection
      .single();

    if (fetchError || !connectionData || !connectionData.access_token) {
      console.error(`Facebook connection (for Instagram) not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "No Facebook connection found for this user. Please connect Facebook." }, { status: 200 });
    }

    const facebookAccessToken = connectionData.access_token;

    // 1. Get the ID of the Instagram Business account
    const pageDetailsResponse = await axios.get(
      `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/${facebookPageId}`,
      {
        params: {
          fields: 'instagram_business_account',
          access_token: facebookAccessToken,
        },
      }
    );

    const instagramBusinessAccountId = pageDetailsResponse.data.instagram_business_account?.id;

    if (!instagramBusinessAccountId) {
      return NextResponse.json({ status: "error", message: "No Instagram Business account found linked to the provided Facebook Page." }, { status: 200 });
    }

    // 2. Get media insights
    const insightsResponse = await axios.get(
      `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/${instagramMediaId}/insights`,
      {
        params: {
          metric: metrics.join(','),
          access_token: facebookAccessToken,
        },
      }
    );

    const insightsData = insightsResponse.data.data;
    const formattedInsights: { [key: string]: number | string } = {};

    insightsData.forEach((item: any) => {
      formattedInsights[item.name] = item.values[0].value;
    });

    console.log(`Instagram insights for media ${instagramMediaId} successfully retrieved for user ${userId}.`);

    return NextResponse.json({
      status: "success",
      message: `Metrics for Instagram post (ID: ${instagramMediaId}) successfully retrieved.`,
      insights: formattedInsights,
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Unexpected error retrieving Instagram insights for user ${userId}:`, e.message || e.response?.data);
    let errorMessage = `Unexpected error: ${e.message}. Could not retrieve Instagram post insights.`;
    if (e.response?.data?.error) {
      errorMessage = `Instagram/Facebook API error: ${e.response.data.error.message}`;
      if (e.response.data.error.code === 200) {
          errorMessage += ". Insufficient permissions or the media ID is incorrect. Ensure you have 'instagram_manage_insights' or 'pages_read_engagement'.";
      }
    }
    return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}