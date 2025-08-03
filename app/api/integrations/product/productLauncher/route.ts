import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { product_name, launch_date, target_market, marketing_channels }: {
    product_name: string;
    launch_date: string;
    target_market: string;
    marketing_channels: string[]; // Explicitly type marketing_channels as a string array
  } = await req.json();

  if (!product_name || !launch_date || !target_market || !marketing_channels || marketing_channels.length === 0) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: product_name, launch_date, target_market, marketing_channels.' }, { status: 400 });
  }

  try {
    // Real business logic: Create a strategic product launch plan.
    // This would involve outlining pre-launch, launch, and post-launch activities
    // across the specified marketing channels.
    console.log(`ProductLauncher: Creating launch plan for "${product_name}" targeting "${target_market}" for user ${userId}.`);

    const launchPlan = {
      product: product_name,
      target_launch_date: launch_date,
      market: target_market,
      key_channels: marketing_channels,
      phases: {
        pre_launch: [
          `Build buzz on ${marketing_channels.filter((c: string) => c.includes('social')).join(', ')}.`, // Explicitly type 'c'
          `Set up email list for ${target_market} interested in ${product_name}.`,
          `Finalize product testing and reviews.`
        ],
        launch_day: [
          `Official announcement across all ${marketing_channels.join(', ')}.`,
          `Press release distribution (if applicable).`,
          `Launch day promotions and advertising.`
        ],
        post_launch: [
          `Monitor sales and customer feedback.`,
          `Analyze campaign performance on ${marketing_channels.join(', ')}.`,
          `Plan for version 2.0 or complementary products.`
        ]
      },
      notes: "Adapt the timeline to your specific resources and market feedback.",
    }; // Placeholder for generation

    return NextResponse.json({
      status: "success",
      message: `Strategic launch plan for "${product_name}" successfully created.`,
      action_details: {
        product_name,
        launch_plan: launchPlan,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in productLauncher:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error creating product launch plan: ${errorMessage}` }, { status: 200 });
  }
}