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

  // ⚠️ ELIMINA este bloque de validación.
  /*
  if (!reason_for_inactivity || !new_offer_or_feature) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: reason_for_inactivity, new_offer_or_feature.' }, { status: 400 });
  }
  */

  try {
    // La lógica ahora usa los parámetros solo si están presentes.
    // Si no existen, se usarán variables genéricas o se omitirán.
    console.log(`WinBackFlowEmailGenerator: Creando flujo de reconexión para el usuario ${userId}.`);
    
    // Aquí puedes ajustar la lógica para que el mensaje sea más dinámico.
    const reasonText = reason_for_inactivity ? ` debido a "${reason_for_inactivity}"` : '';
    const offerText = new_offer_or_feature ? ` una oferta especial: ${new_offer_or_feature}.` : ` algo especial.`;

    const winBackEmails = [];
    for (let i = 0; i < (num_emails_in_flow || 3); i++) {
      let subject = '';
      let body = '';
      let cta = '';

      if (i === 0) {
        subject = `Te extrañamos en [Tu Marca]`;
        body = `Hola [Nombre Cliente],\n\nHemos notado tu inactividad${reasonText}. Queremos que sepas que estamos aquí.`;
        cta = `Descubre la nueva [oferta/característica]`;
      } else if (i === 1) {
        subject = `¡Una oferta especial solo para ti!`;
        body = `Hola [Nombre Cliente],\n\nPara celebrar tu regreso, te ofrecemos ${offerText}`;
        cta = 'Reclamar oferta';
      } else {
        subject = `¿Hay algo en lo que podamos ayudarte?`;
        body = `Hola [Nombre Cliente],\n\nSabemos que la vida puede ser ajetreada. Si hay algo que te impida usar [Tu Marca], estamos listos para ayudarte.`;
        cta = 'Contactar soporte';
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
      message: `Flujo de emails de reconexión de ${num_emails_in_flow || 3} emails generado con éxito.`,
      action_details: {
        reason_for_inactivity,
        generated_emails: winBackEmails,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in winBackFlowEmailGenerator:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al generar el flujo de reconexión: ${errorMessage}` }, { status: 200 });
  }
}