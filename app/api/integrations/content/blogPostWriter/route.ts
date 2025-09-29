// app/api/integrations/content/blogPostWriter/route.ts

import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  // ✅ RECEIVING THE CORRECT FIELDS: Aligned with the modal and the tool.
  const { topic, generatedContent, tone, keywords } = await req.json();

  if (!topic || !generatedContent) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: topic, generatedContent.' }, { status: 400 });
  }

  try {
    // The logic here is no longer to generate, but to PROCESS the final content.
    // For example, saving it to a database, publishing it, etc.
    // For now, we will only display it in the console.
    console.log(`BlogPostWriter: Processing blog article for user ${userId}.`);
    console.log(`Title: ${topic}`);
    console.log(`Tone: ${tone || 'Not specified'}`);
    console.log(`Content Received: ${generatedContent.substring(0, 100)}...`);

    // Simulate a successful action.
    const finalResult = {
      title: topic,
      content: generatedContent,
      status: "processed_successfully"
    };

    return NextResponse.json({
      status: "success",
      message: `Blog article about "${topic}" successfully processed.`,
      action_details: { // Return the details of the completed action.
        topic: finalResult.title,
        finalContent: finalResult.content,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in blogPostWriter:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error processing the blog article: ${errorMessage}` }, { status: 500 });
  }
}