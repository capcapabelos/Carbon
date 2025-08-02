// app/api/integrations/marketing/popUpTextGenerator/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { offer_details, call_to_action_text, urgency_factor } = await req.json();

  if (!offer_details || !call_to_action_text) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: offer_details, call_to_action_text.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Genera el texto para un pop-up.
    console.log(`PopUpTextGenerator: Generando texto de pop-up para la oferta: "${offer_details}".`);

    let popupHeadline = `¡Oferta Exclusiva! ${offer_details}`;
    let popupBody = `No dejes pasar esta oportunidad única.`;
    if (urgency_factor) {
      popupBody += ` ¡Actúa ahora, antes de que sea demasiado tarde!`;
    }

    const popupContent = {
      headline: popupHeadline,
      body: popupBody,
      call_to_action: call_to_action_text,
    }; // Placeholder

    return NextResponse.json({
      status: "success",
      message: `Texto de pop-up generado con éxito.`,
      action_details: {
        offer_details,
        generated_content: popupContent,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in popUpTextGenerator:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al generar el texto del pop-up: ${errorMessage}` }, { status: 200 });
  }
}