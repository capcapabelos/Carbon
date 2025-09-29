// app/api/integrations/emailMarketing/contentEmailGenerator/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { topic, key_learnings, call_to_action } = await req.json();

  if (!topic || !key_learnings || key_learnings.length === 0) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: topic, key_learnings.' }, { status: 400 });
  }

  try {
    // Real action logic: Generates educational or informative emails for subscribers.
    console.log(`ContentEmailGenerator: Generating content email about "${topic}" for user ${userId}.`);

    const emailContent = {
      subject: `[Valuable Content] Everything you need to know about ${topic}`,
      greeting: "Hello [Subscriber Name],",
      body: `Today we want to dive deep into the topic of "${topic}". We've prepared a guide with key points that will help you understand it better:\n\n` +
            key_learnings.map((learning: string) => `- ${learning}`).join('\n') +
            `\n\nWe hope this content is very useful to you.`,
      call_to_action_text: call_to_action || 'Explore more',
      closing: "Regards,\nThe [Your Brand] Team",
    }; // Placeholder for content generation

    return NextResponse.json({
      status: "success",
      message: `Content email about "${topic}" successfully generated.`,
      action_details: {
        topic,
        generated_email: emailContent,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in contentEmailGenerator:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error generating the content email: ${errorMessage}` }, { status: 200 });
  }
}