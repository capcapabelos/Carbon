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
    // Lógica real de la acción: Crea una serie de correos de bienvenida para nuevos suscriptores.
    console.log(`WelcomeFlowEmailGenerator: Creando flujo de bienvenida para el usuario ${userId} para "${company_name}".`);

    const welcomeEmails = [];
    for (let i = 0; i < (num_emails_in_flow || 3); i++) {
      let subject = '';
      let body = '';
      let cta = '';

      if (i === 0) {
        subject = `¡Bienvenido a ${company_name}!`;
        body = `Hola [Nombre Suscriptor],\n\n¡Gracias por unirte a la familia de ${company_name}! Estamos emocionados de tenerte a bordo. Somos [breve descripción de qué hace la empresa].\n\n${product_service_overview}.\n\nNuestro objetivo es ${main_goal || 'educarte y engancharte'}.`;
        cta = 'Explora nuestro sitio';
      } else if (i === 1) {
        subject = `Descubre el poder de ${company_name}`;
        body = `Hola [Nombre Suscriptor],\n\nEn este email, queremos compartirte cómo ${company_name} puede ayudarte a [beneficio clave].`;
        cta = 'Ver funcionalidades';
      } else {
        subject = `¡No te pierdas esto de ${company_name}!`;
        body = `Hola [Nombre Suscriptor],\n\nAquí tienes un recurso útil o una oferta especial para empezar.`;
        cta = 'Acceder oferta';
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
      message: `Flujo de bienvenida de ${num_emails_in_flow || 3} correos generado con éxito para "${company_name}".`,
      action_details: {
        company_name,
        generated_emails: welcomeEmails,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in welcomeFlowEmailGenerator:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al generar el flujo de bienvenida: ${errorMessage}` }, { status: 200 });
  }
}