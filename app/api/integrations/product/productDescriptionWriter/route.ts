// app/api/integrations/product/productDescriptionWriter/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { product_name, key_features, target_customer_benefits, tone } = await req.json();

  if (!product_name || !key_features || key_features.length === 0 || !target_customer_benefits || target_customer_benefits.length === 0) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: product_name, key_features, target_customer_benefits.' }, { status: 400 });
  }

  try {
    // Real business logic: Write a persuasive and detailed product description.
    // This would use an LLM to craft compelling copy based on features, benefits, and desired tone.
    console.log(`ProductDescriptionWriter: Writing description for "${product_name}" with a ${tone || 'informative'} tone for user ${userId}.`);

    const descriptionContent = {
      title: `Presenting ${product_name}: The Ultimate Solution for You`,
      tagline: `Experience ${target_customer_benefits[0]} with Ease.`,
      introduction: `Discover ${product_name}, designed to revolutionize your experience by delivering ${target_customer_benefits.join(', ')}.`,
      features_section: `Key features include: ${key_features.join(', ')}.`,
      benefits_section: `What does this mean for you? You'll enjoy: ${target_customer_benefits.map((b: string) => `- ${b}`).join('\n')}.`,
      call_to_action: `Get your ${product_name} today and start experiencing the difference!`,
      tone_applied: tone || 'informative',
    }; // Placeholder for generation

    return NextResponse.json({
      status: "success",
      message: `Product description for "${product_name}" successfully written.`,
      action_details: {
        product_name,
        generated_description: descriptionContent,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in productDescriptionWriter:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error writing product description: ${errorMessage}` }, { status: 200 });
  }
}