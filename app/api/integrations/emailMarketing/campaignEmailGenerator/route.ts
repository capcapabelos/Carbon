// app/api/integrations/emailMarketing/campaignEmailGenerator/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { campaign_goal, offer_details, target_segment, num_emails } = await req.json();

  if (!campaign_goal || !offer_details || !target_segment) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: campaign_goal, offer_details, target_segment.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Crea correos para campañas basadas en tu oferta.
    console.log(`CampaignEmailGenerator: Creando ${num_emails || 1} emails de campaña para el usuario ${userId} con objetivo: "${campaign_goal}".`);

    const generatedEmails = [];
    for (let i = 0; i < (num_emails || 1); i++) {
      generatedEmails.push({
        email_number: i + 1,
        subject: `¡No te pierdas esta oferta! (${offer_details})`,
        body: `Hola [Nombre del Cliente],\n\nEsta es una invitación especial para nuestro segmento de "${target_segment}". Nuestro objetivo es "${campaign_goal}".\n\nAprovecha nuestra oferta de ${offer_details} hoy mismo.`,
        call_to_action: "Actúa ahora",
      });
    }

    return NextResponse.json({
      status: "success",
      message: `Emails de campaña generados con éxito para el objetivo "${campaign_goal}".`,
      action_details: {
        campaign_goal,
        generated_emails: generatedEmails,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in campaignEmailGenerator:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al generar emails de campaña: ${errorMessage}` }, { status: 200 });
  }
}