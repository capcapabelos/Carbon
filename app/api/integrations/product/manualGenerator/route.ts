// app/api/integrations/product/manualGenerator/route.ts

import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  // --- KEY MODIFICATION ---
  // We change the parameter names to match those in the modal.
  const { topic, generatedContent, tone } = await req.json();

  // --- UPDATED VALIDATION ---
  // Now we validate the new parameters. 'topic' will be the product name
  // and 'generatedContent' will contain the features.
  if (!topic || !generatedContent) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: topic (product name), generatedContent (features).' }, { status: 400 });
  }

  try {
    // The business logic now uses the new variables.
    console.log(`ProductManualGenerator: Generating manual for "${topic}" for user ${userId}.`);

    const manualContent = {
      title: `User Manual: ${topic}`,
      introduction: `Welcome to the manual for your new ${topic}. This guide will help you get the most out of your product.`,
      // We use 'generatedContent' as the basis for the manual body.
      usage_guide: generatedContent,
      // The 'tone' can be used to adjust the LLM's writing in a real implementation.
      style_notes: `The requested tone is: ${tone || 'neutral'}.`,
      conclusion: `We hope you enjoy using your ${topic}.`,
    };

    return NextResponse.json({
      status: "success",
      message: `User manual for "${topic}" successfully generated.`,
      action_details: {
        product_name: topic, // We return the product name for consistency
        generated_manual: manualContent,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in productManualGenerator:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error generating product manual: ${errorMessage}` }, { status: 200 });
  }
}