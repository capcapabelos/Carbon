// app/api/integrations/product/productDescriptionWriter/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  // ✅ Now we expect 'topic' and 'details'
  const { contentType, topic, tone, details } = await req.json();

  if (!contentType || !topic || !details) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: contentType, topic, details.' }, { status: 400 });
  }

  try {
    console.log(`ProductDescriptionWriter: Writing description for "${topic}" with a ${tone || 'informative'} tone for user ${userId}.`);

    // The generation logic adapts to the new parameter names
    const descriptionContent = {
      title: `Presenting ${topic}: The Ultimate Solution for You`,
      introduction: `Discover the new ${topic}, with key features like ${details}.`,
      features_benefits_section: `What makes this product unique: ${details}`,
      call_to_action: `Get your ${topic} today and experience the difference.`,
      tone_applied: tone || 'informative',
    };

    return NextResponse.json({
      status: "success",
      message: `Product description for "${topic}" successfully written.`,
      action_details: {
        product_name: topic,
        generated_description: descriptionContent,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in productDescriptionWriter:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error writing product description: ${errorMessage}` }, { status: 200 });
  }
}