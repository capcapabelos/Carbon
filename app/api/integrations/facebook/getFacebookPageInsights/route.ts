// app/api/integrations/facebook/getPageInsights/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { db, supabase } from '@/lib/token-db';
import axios from 'axios';

const FACEBOOK_GRAPH_API_VERSION = 'v19.0';

export async function GET(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: "User ID missing" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const pageId = searchParams.get('page_id');
  const metricTypesParam = searchParams.get('metric_types');
  const period = searchParams.get('period') || 'day';

  if (!pageId || typeof pageId !== 'string') {
    return NextResponse.json({ status: "error", message: "The Facebook Page ID is required to get insights." }, { status: 400 });
  }

  const metrics = metricTypesParam ? metricTypesParam.split(',') : ['page_fans', 'page_impressions', 'page_post_engagements'];

  try {
    const { data: connectionData, error: fetchError } = await supabase
      .from('api_connections')
      .select('access_token')
      .eq('user_id', userId)
      .eq('service_type', 'facebook')
      .single();

    if (fetchError || !connectionData || !connectionData.access_token) {
      console.error(`Facebook connection not found for user ${userId}:`, fetchError?.message);
      return NextResponse.json({ status: "error", message: "No Facebook connection found for this user. Please connect Facebook." }, { status: 200 });
    }

    const userAccessToken = connectionData.access_token;

    // 1. Get the page access token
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

    // 2. Get page insights
    const insightsResponse = await axios.get(
      `https://graph.facebook.com/${FACEBOOK_GRAPH_API_VERSION}/${pageId}/insights`,
      {
        params: {
          metric: metrics.join(','),
          period: period,
          access_token: pageAccessToken,
        },
      }
    );

    const insightsData = insightsResponse.data.data;
    const formattedInsights: { [key: string]: number | string } = {};

    insightsData.forEach((item: any) => {
      formattedInsights[item.name] = item.values[item.values.length - 1].value;
    });

    console.log(`Facebook insights for page ${pageId} successfully retrieved for user ${userId}.`);

    return NextResponse.json({
      status: "success",
      message: `Metrics for the Facebook page (ID: ${pageId}) successfully retrieved for the '${period}' period.`,
      insights: formattedInsights,
    }, { status: 200 });

  } catch (e: any) {
    console.error(`Unexpected error retrieving Facebook insights for user ${userId}:`, e.message || e.response?.data);
    let errorMessage = `Unexpected error: ${e.message}. Could not retrieve Facebook page insights.`;
    if (e.response?.data?.error) {
      errorMessage = `Facebook API error: ${e.response.data.error.message}`;
      if (e.response.data.error.code === 200) {
        errorMessage += ". Insufficient permissions. Ensure you have 'pages_read_engagement'.";
      }
    }
    return NextResponse.json({ status: "error", message: errorMessage }, { status: 200 });
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}