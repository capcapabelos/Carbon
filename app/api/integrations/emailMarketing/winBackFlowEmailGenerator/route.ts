// app/api/integrations/emailMarketing/winBackFlowEmailGenerator/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { 
    reason_for_inactivity, 
    new_offer_or_feature, 
    num_emails_in_flow 
  } = await req.json();

  // ⚠️ DELETE this validation block.
  /*
  if (!reason_for_inactivity || !new_offer_or_feature) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: reason_for_inactivity, new_offer_or_feature.' }, { status: 400 });
  }
  */

  try {
    // The logic now uses the parameters only if they are present.
    // If they do not exist, generic variables will be used or they will be omitted.
    console.log(`WinBackFlowEmailGenerator: Creating win-back flow for user ${userId}.`);
    
    // Aquí puedes ajustar la lógica para que el mensaje sea más dinámico.
    const reasonText = reason_for_inactivity ? ` due to "${reason_for_inactivity}"` : '';
    const offerText = new_offer_or_feature ? ` a special offer: ${new_offer_or_feature}.` : ` something special.`;

    const winBackEmails = [];
    for (let i = 0; i < (num_emails_in_flow || 3); i++) {
      let subject = '';
      let body = '';
      let cta = '';

      if (i === 0) {
        subject = `We miss you at [Your Brand]`;
        body = `Hello [Client Name],\n\nWe noticed your inactivity${reasonText}. We want you to know we are here.`;
        cta = `Discover the new [offer/feature]`;
      } else if (i === 1) {
        subject = `A special offer just for you!`;
        body = `Hello [Client Name],\n\nTo celebrate your return, we offer you ${offerText}`;
        cta = 'Claim offer';
      } else {
        subject = `Is there anything we can help you with?`;
        body = `Hello [Client Name],\n\nWe know life can be busy. If there is anything preventing you from using [Your Brand], we are ready to help.`;
        cta = 'Contact support';
      }
      winBackEmails.push({
        email_number: i + 1,
        subject: subject,
        body: body,
        call_to_action: cta,
      });
    }

    return NextResponse.json({
      status: "success",
      message: `Win-back email flow of ${num_emails_in_flow || 3} emails successfully generated.`,
      action_details: {
        reason_for_inactivity,
        generated_emails: winBackEmails,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in winBackFlowEmailGenerator:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error generating the win-back flow: ${errorMessage}` }, { status: 200 });
  }
}