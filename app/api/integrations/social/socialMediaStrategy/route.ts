// app/api/integrations/social/socialMediaStrategy/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { platforms, content_pillars, frequency_per_platform, target_audience } = await req.json();

  if (!platforms || platforms.length === 0 || !content_pillars || content_pillars.length === 0 || !frequency_per_platform) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: platforms, content_pillars, frequency_per_platform.' }, { status: 400 });
  }

  try {
    // Real action logic: Creates a social media content calendar.
    const strategy = {
      platforms: platforms.join(', '), // We join the platforms into a string
      content_pillars: content_pillars.join(', '), // We join the content pillars into a string
      publishing_frequency: frequency_per_platform,
      target_audience_description: target_audience || 'potential customers',
      sample_content_calendar: [
        { week: 1, theme: content_pillars[0], posts: `[${platforms[0]}: Educational Post], [${platforms[1]}: Entertainment Reel]` },
        { week: 2, theme: content_pillars[1], posts: `[${platforms[0]}: Question to the Community], [${platforms[1]}: Client Testimonial]` },
        // ... more weeks
      ],
      tips: 'Adjust based on performance. Analyze metrics regularly.',
    };

    // Build the complete strategy text string
    let generatedStrategyText = `**Strategy Summary:**\n- Platforms: ${strategy.platforms}\n- Content Pillars: ${strategy.content_pillars}\n- Frequency: ${strategy.publishing_frequency}\n- Audience: ${strategy.target_audience_description}\n\n**Sample Content Calendar:**\n`;
    strategy.sample_content_calendar.forEach(item => {
      generatedStrategyText += `- Week ${item.week}: Topic '${item.theme}'. Posts: ${item.posts}\n`;
    });
    generatedStrategyText += `\nTips: ${strategy.tips}`;

    // ✅ KEY CORRECTION: Return the data in the format the modal expects.
    return NextResponse.json({
      status: "success",
      message: `Social media strategy and content calendar successfully generated.`,
      action_details: {
        strategyType: `Social Media Strategy`, // Fixed value or based on the prompt
        business: 'My sportswear brand, "Athlefit"', // Example, could be extracted from the prompt
        objective: 'Increase engagement', // Example, could be extracted from the prompt
        targetAudience: target_audience, // Is filled if present
        generatedStrategy: generatedStrategyText, // This is the key field with the complete strategy
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in socialMediaStrategy:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error generating the social media strategy: ${errorMessage}` }, { status: 200 });
  }
}