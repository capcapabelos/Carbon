import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  // Now we only expect the input parameters
  const { 
    strategyType,
    business,
    objective,
    targetAudience
  } = await req.json();

  // Validations remain the same
  if (!business || !targetAudience || !objective) {
    return NextResponse.json({ 
      status: "error", 
      message: 'Missing required parameters: business, targetAudience, objective.' 
    }, { status: 400 });
  }

  try {
    // AI STRATEGY GENERATION LOGIC
    // This is where you would make the call to a language model (like GPT-4)
    // to generate the strategy text based on the inputs.
    console.log(`MarketingStrategyGenerator: Generating strategy for "${business}" with objective "${objective}".`);

    const generatedStrategyContent = `
      ### Marketing Strategy for "${business}"

      **Strategy Type:** ${strategyType || 'General'}
      **Primary Objective:** ${objective}
      **Target Audience:** ${targetAudience}

      ---
      
      #### 1. Executive Summary
      This strategy focuses on...

      #### 2. Tactics
      - **Content Marketing:** Create a blog with articles about...
      - **Social Media:** Launch visual campaigns on Instagram targeting...
      - **Email Marketing:** Implement a welcome sequence for new subscribers with...
      
      #### 3. Channels and KPIs
      - **Instagram:** 15% growth in followers.
      - **Website:** 10% increase in organic traffic.
    `; // This is the text the LLM would generate.

    const marketingStrategy = {
      objective: objective,
      target_audience: targetAudience,
      generated_strategy: generatedStrategyContent, // The generated field is now filled here
    };

    return NextResponse.json({
      status: "success",
      message: `Marketing strategy successfully generated for "${business}".`,
      action_details: {
        business,
        objective,
        targetAudience,
        strategyType,
        generated_strategy: generatedStrategyContent, // We send the generated content in the correct field
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in marketingStrategyGenerator:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error generating the marketing strategy: ${errorMessage}` }, { status: 500 });
  }
}