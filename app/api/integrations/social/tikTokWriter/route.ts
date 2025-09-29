// app/api/integrations/social/tikTokWriter/route.ts

import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  // ✅ RECEIVING THE GENERIC MODAL PARAMETERS
  const { text, platform, postType } = await req.json();

  // ✅ VALIDATING ESSENTIAL PARAMETERS
  if (!text || !platform) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: text (script content), platform.' }, { status: 400 });
  }

  try {
    console.log(`TikTokWriter: Processing script for ${platform} for user ${userId}.`);

    const scriptDetails = {
      platform: platform,
      type: postType || 'Video Script',
      script: text,
    };

    return NextResponse.json({
      status: "success",
      message: `Script for ${platform} successfully processed.`,
      action_details: {
        processed_script: scriptDetails,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in tikTokWriter:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error processing the script: ${errorMessage}` }, { status: 500 });
  }
}