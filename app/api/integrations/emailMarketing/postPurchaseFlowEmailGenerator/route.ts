// app/api/integrations/emailMarketing/postPurchaseFlowEmailGenerator/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { product_purchased, flow_goal, num_emails_in_flow } = await req.json();

  if (!product_purchased) {
    return NextResponse.json({ status: "error", message: 'Missing required parameter: product_purchased.' }, { status: 400 });
  }

  try {
    // Real action logic: Creates post-purchase emails to build customer loyalty.
    console.log(`PostPurchaseFlowEmailGenerator: Creating post-purchase flow for user ${userId} for product: "${product_purchased}".`);

    const postPurchaseEmails = [];
    for (let i = 0; i < (num_emails_in_flow || 2); i++) {
      let subject = '';
      let body = '';
      let cta = '';

      if (i === 0) {
        subject = `Thank you for your purchase of ${product_purchased}!`;
        body = `Hello [Client Name],\n\nWe want to thank you for your recent purchase of ${product_purchased}. We hope you enjoy it very much.`;
        cta = 'View your order status';
        if (flow_goal === 'pedir_resena') cta = 'Leave your review';
      } else if (i === 1) {
        subject = `How to get the most out of your ${product_purchased}`;
        body = `Hello [Client Name],\n\nHere are some tips and tricks to get started with your ${product_purchased}.`;
        cta = 'Explore tutorials';
        if (flow_goal === 'upsell_cross_sell') {
          subject = `Complete your experience with ${product_purchased}`;
          body = `Hello [Client Name],\n\nTo get even more out of your ${product_purchased}, we recommend these complementary products.`;
          cta = 'View related products';
        }
      }
      postPurchaseEmails.push({
        email_number: i + 1,
        subject: subject,
        body: body,
        call_to_action: cta,
      });
    }

    return NextResponse.json({
      status: "success",
      message: `Post-purchase email flow of ${num_emails_in_flow || 2} emails successfully generated for "${product_purchased}".`,
      action_details: {
        product_purchased,
        generated_emails: postPurchaseEmails,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in postPurchaseFlowEmailGenerator:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error generating the post-purchase flow: ${errorMessage}` }, { status: 200 });
  }
}