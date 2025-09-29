// app/api/integrations/social/xPostGenerator/route.ts

import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing.' }, { status: 401 });
  }

  // ✅ RECEIVING THE CORRECT PARAMETERS (camelCase)
  const { platform, text, mediaUrl, postType } = await req.json();

  console.log('API (xPostGenerator) - Request body received:', { platform, text, mediaUrl, postType });

  // ✅ VALIDATING THE NEW PARAMETERS
  if (!platform || !text) {
    console.log('API (xPostGenerator) - Missing required parameter. Values:', { platform, text });
    return NextResponse.json({ status: "error", message: 'Missing required parameters: "platform" and "text".' }, { status: 400 });
  }

  try {
    console.log(`xPostGenerator: Processing post for ${platform} for user ${userId}.`);

    const postDetails = {
      platform,
      text,
      mediaUrl: mediaUrl || 'No media URL provided.',
      type: postType || 'Tweet',
    };

    return NextResponse.json({
      status: "success",
      message: `Post for ${platform} successfully processed.`,
      action_details: {
        processed_post: postDetails,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in xPostGenerator:', error.message || error);
    return NextResponse.json({ status: "error", message: `Error processing the post: ${error.message || 'Unknown error.'}` }, { status: 500 });
  }
}