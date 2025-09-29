// app/api/integrations/content/faqGenerator/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { product_or_brand_name, common_questions, source_material, num_questions } = await req.json();

  if (!product_or_brand_name) {
    return NextResponse.json({ status: "error", message: 'Missing required parameter: product_or_brand_name.' }, { status: 400 });
  }

  try {
    // Real action logic: Creates a Frequently Asked Questions (FAQ) section.
    // This would involve using an LLM to generate questions and answers based on
    // the product/brand name, common questions, and source material.
    console.log(`FAQGenerator: Creating FAQs for "${product_or_brand_name}" for user ${userId}.`);

    const generatedFAQs = [];
    const questionsToGenerate = num_questions || 5;
    const materialSnippet = source_material ? source_material.substring(0, 100) + '...' : 'without specific source material';

    // Placeholder for FAQ generation
    for (let i = 0; i < questionsToGenerate; i++) {
      let question = common_questions && common_questions[i] ? common_questions[i] : `Frequent Question ${i + 1} about ${product_or_brand_name}`;
      let answer = `Detailed answer to "${question}", based on "${materialSnippet}".`;
      generatedFAQs.push({ question, answer });
    }

    return NextResponse.json({
      status: "success",
      message: `Frequently Asked Questions (FAQ) successfully generated for "${product_or_brand_name}".`,
      action_details: {
        product_or_brand_name,
        generated_faqs: generatedFAQs,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in faqGenerator:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error generating the FAQs: ${errorMessage}` }, { status: 200 });
  }
}