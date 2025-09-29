// app/api/integrations/customer/emailResponder/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { email_content, response_tone, key_points_to_address } = await req.json();

  if (!email_content) {
    return NextResponse.json({ status: "error", message: 'Missing required parameter: email_content.' }, { status: 400 });
  }

  try {
    // Real business logic: Respond efficiently to customer emails.
    // This would typically involve an LLM to understand the email, extract key questions,
    // and formulate a personalized response in the desired tone.
    console.log(`CustomerEmailResponder: Generating email response for user ${userId} with content: "${email_content.substring(0, 50)}...".`);

    let generatedResponseSubject = 'Re: Your Inquiry';
    let generatedResponseBody = '';

    if (response_tone === 'profesional') {
      generatedResponseBody = `Dear Customer,\n\nThank you for your email. Regarding your inquiry: "${email_content.substring(0, 50)}...", we inform you of the following:\n\n`;
    } else if (response_tone === 'empático') {
      generatedResponseBody = `Hello! We understand your situation regarding: "${email_content.substring(0, 50)}...". We are here to support you.\n\n`;
    } else { // Default or 'directo'
      generatedResponseBody = `Regarding your email: "${email_content.substring(0, 50)}...", this is what you need to know:\n\n`;
    }

    if (key_points_to_address && key_points_to_address.length > 0) {
      generatedResponseBody += `We have addressed the following points:\n`;
      key_points_to_address.forEach((point: string) => {
        generatedResponseBody += `- ${point}: [Answer regarding this point]\n`;
      });
    } else {
      generatedResponseBody += `[Automatically generated response based on email content].`;
    }

    const emailResponse = {
      subject: generatedResponseSubject,
      body: generatedResponseBody + `\n\nKind regards,\n[Your Name/Support Team]`,
    };

    return NextResponse.json({
      status: "success",
      message: `Email response generated successfully.`,
      action_details: {
        original_email_snippet: email_content.substring(0, 100),
        response_tone: response_tone,
        generated_email: emailResponse,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in customerEmailResponder:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error generating email response: ${errorMessage}` }, { status: 200 });
  }
}