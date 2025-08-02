// app/api/integrations/sales/coldEmailGenerator/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { product_service_name, target_prospect_type, value_proposition, call_to_action } = await req.json();

  if (!product_service_name || !target_prospect_type || !value_proposition || !call_to_action) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: product_service_name, target_prospect_type, value_proposition, call_to_action.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Escribe un correo frío.
    console.log(`ColdEmailGenerator: Escribiendo correo frío para "${product_service_name}" dirigido a "${target_prospect_type}".`);

    const emailContent = {
      subject: `Solución para ${target_prospect_type}: ${value_proposition}`,
      body: `Hola [Nombre del Prospecto],\n\nEspero que este correo te encuentre bien.\n\nMe dirijo a ti como ${target_prospect_type} porque he visto que muchos en tu posición se enfrentan a desafíos en [Área de Problema].\n\nNuestra solución, "${product_service_name}", ofrece una clara ${value_proposition}.\n\n¿Estarías dispuesto/a a ${call_to_action}?`,
      closing: "Saludos,\n[Tu Nombre]",
    }; // Placeholder de generación

    return NextResponse.json({
      status: "success",
      message: `Correo frío generado con éxito para "${product_service_name}".`,
      action_details: {
        product_service_name,
        generated_email: emailContent,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in coldEmailGenerator:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al generar el correo frío: ${errorMessage}` }, { status: 200 });
  }
}