// app/api/integrations/social/facebookAdsWriter/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { product_service_name, target_audience, key_benefit, call_to_action, ad_objective } = await req.json();

  if (!product_service_name || !target_audience || !key_benefit || !call_to_action) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: product_service_name, target_audience, key_benefit, call_to_action.' }, { status: 400 });
  }

  try {
    // Real action logic: Drafts a Facebook ad.
    console.log(`FacebookAdsWriter: Drafting ad for "${product_service_name}" with objective "${ad_objective || 'sales'}".`);

    const adContent = {
      headline: `!${key_benefit}! Discover ${product_service_name} Today.`,
      body: `Are you part of ${target_audience}? ${product_service_name} offers you the key benefit of ${key_benefit}. Don't miss out!`,
      call_to_action_button: call_to_action,
      suggested_image_text: `High-quality image of ${product_service_name}.`,
      // Suggestions for targeting, campaign duration, etc., could be added.
    }; // Placeholder de generación

    return NextResponse.json({
      status: "success",
      message: `Facebook ad successfully drafted for "${product_service_name}".`,
      action_details: {
        product_service_name,
        ad_content: adContent,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in facebookAdsWriter:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error drafting the Facebook ad: ${errorMessage}` }, { status: 200 });
  }
}