// app/api/integrations/social/reelsScriptWriter/route.ts

import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  // ✅ RECEIVING THE GENERIC MODAL PARAMETERS
  const { text, platform, postType } = await req.json();

  // ✅ VALIDATING THE ESSENTIAL PARAMETER ('text' contains the script)
  if (!text) {
    return NextResponse.json({ status: "error", message: 'Missing required parameter: text (script content).' }, { status: 400 });
  }

  try {
    // The logic is now simple: process the received script.
    console.log(`ReelsScriptWriter: Processing script for ${platform} for user ${userId}.`);

    const scriptDetails = {
      platform: platform || 'Instagram',
      type: postType || 'Reel Script',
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
    console.error('Error in reelsScriptWriter:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error processing the script: ${errorMessage}` }, { status: 500 });
  }
}