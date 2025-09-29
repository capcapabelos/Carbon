// app/api/integrations/emailMarketing/welcomeFlowEmailGenerator/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { company_name, product_service_overview, num_emails_in_flow, main_goal } = await req.json();

  if (!company_name || !product_service_overview) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: company_name, product_service_overview.' }, { status: 400 });
  }

  try {
    // Real action logic: Creates a series of welcome emails for new subscribers.
    console.log(`WelcomeFlowEmailGenerator: Creating welcome flow for user ${userId} for "${company_name}".`);

    const welcomeEmails = [];
    for (let i = 0; i < (num_emails_in_flow || 3); i++) {
      let subject = '';
      let body = '';
      let cta = '';

      if (i === 0) {
        subject = `Welcome to ${company_name}!`;
        body = `Hello [Subscriber Name],\n\nThank you for joining the ${company_name} family! We are excited to have you onboard. We are [brief description of what the company does].\n\n${product_service_overview}.\n\nOur goal is to ${main_goal || 'educate and engage you'}.`;
        cta = 'Explore our site';
      } else if (i === 1) {
        subject = `Discover the power of ${company_name}`;
        body = `Hello [Subscriber Name],\n\nIn this email, we want to share how ${company_name} can help you [key benefit].`;
        cta = 'View features';
      } else {
        subject = `Don't miss this from ${company_name}!`;
        body = `Hello [Subscriber Name],\n\nHere is a useful resource or a special offer to get you started.`;
        cta = 'Access offer';
      }

      welcomeEmails.push({
        email_number: i + 1,
        subject: subject,
        body: body,
        call_to_action: cta,
      });
    }

    return NextResponse.json({
      status: "success",
      message: `Welcome flow of ${num_emails_in_flow || 3} emails successfully generated for "${company_name}".`,
      action_details: {
        company_name,
        generated_emails: welcomeEmails,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in welcomeFlowEmailGenerator:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error generating the welcome flow: ${errorMessage}` }, { status: 200 });
  }
}