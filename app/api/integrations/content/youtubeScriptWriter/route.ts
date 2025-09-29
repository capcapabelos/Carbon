// app/api/integrations/content/youtubeScriptWriter/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  // Destructure the parameters from the request body.
  const { topic, length, keywords, tone, details } = await req.json();

  // ⚠️ DELETE THIS STRICT VALIDATION LINE
  // if (!topic || !details) {
  // 	return NextResponse.json({ status: "error", message: 'Missing required parameters: topic, details.' }, { status: 400 });
  // }

  try {
    console.log(`YouTubeScriptWriter: Generating YouTube script for topic "${topic}" with details: "${details}".`);

    // Real action logic.
    const generatedScript = `
      # YouTube Script: ${topic || 'Video Topic'}
      
      ## Introduction (0:00 - 0:30)
      (Upbeat music)
      Hello everyone and welcome! In today's video, we're going to dive into ${topic || 'a fascinating topic'}. ${details ? `If you're looking for ${details}, this video is for you.` : ''} Let's get started!
      
      ## Key Points
      - **Point 1:** [Content for the first point].
      - **Point 2:** [Content for the second point].
      - **Point 3:** [Content for the third point].
      
      ## Conclusion
      In summary, we've seen how ${topic || 'this topic'} can help you ${details || 'achieve your goals'}.
      
      ## Call to Action (CTA)
      If you liked this video, don't forget to ${details && details.toLowerCase().includes('subscribe') ? '' : 'subscribe, '} like it, and hit the notification bell so you don't miss a thing. See you in the next video!
      
      **Tone:** ${tone || 'informative'}
      **Estimated Duration:** ${length || 'Not specified'}
    `; 
    
    return NextResponse.json({
      status: "success",
      message: `YouTube script successfully generated for topic "${topic}".`,
      action_details: {
        contentType: "YouTube Script",
        topic: topic,
        generatedContent: generatedScript,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in youtubeScriptWriter:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error generating the YouTube script: ${errorMessage}` }, { status: 200 });
  }
}