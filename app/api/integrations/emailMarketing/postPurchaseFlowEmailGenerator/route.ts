// app/api/integrations/emailMarketing/postPurchaseFlowEmailGenerator/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { product_purchased, flow_goal, num_emails_in_flow } = await req.json();

  if (!product_purchased) {
    return NextResponse.json({ status: "error", message: 'Missing required parameter: product_purchased.' }, { status = 400 });
  }

  try {
    // Lógica real de la acción: Crea correos electrónicos post-venta para fidelizar clientes.
    console.log(`PostPurchaseFlowEmailGenerator: Creando flujo post-compra para el usuario ${userId} para el producto: "${product_purchased}".`);

    const postPurchaseEmails = [];
    for (let i = 0; i < (num_emails_in_flow || 2); i++) {
      let subject = '';
      let body = '';
      let cta = '';

      if (i === 0) {
        subject = `¡Gracias por tu compra de ${product_purchased}!`;
        body = `Hola [Nombre Cliente],\n\nQueremos agradecerte por tu reciente compra de ${product_purchased}. Esperamos que lo disfrutes mucho.`;
        cta = 'Ver estado de tu pedido';
        if (flow_goal === 'pedir_resena') cta = 'Deja tu reseña';
      } else if (i === 1) {
        subject = `Cómo sacar el máximo provecho a tu ${product_purchased}`;
        body = `Hola [Nombre Cliente],\n\nAquí tienes algunos consejos y trucos para empezar con tu ${product_purchased}.`;
        cta = 'Explorar tutoriales';
        if (flow_goal === 'upsell_cross_sell') {
          subject = `Completa tu experiencia con ${product_purchased}`;
          body = `Hola [Nombre Cliente],\n\nPara sacar aún más partido a tu ${product_purchased}, te recomendamos estos productos complementarios.`;
          cta = 'Ver productos relacionados';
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
      message: `Flujo de correos post-venta de ${num_emails_in_flow || 2} emails generado con éxito para "${product_purchased}".`,
      action_details: {
        product_purchased,
        generated_emails: postPurchaseEmails,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in postPurchaseFlowEmailGenerator:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al generar el flujo post-venta: ${errorMessage}` }, { status: 200 });
  }
}