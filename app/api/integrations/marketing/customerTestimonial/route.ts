// app/api/integrations/marketing/customerTestimonial/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { customer_name, product_service_used, key_benefit_experienced, problem_solved, rating } = await req.json();

  if (!product_service_used || !key_benefit_experienced) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: product_service_used, key_benefit_experienced.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Redacta un testimonio.
    console.log(`CustomerTestimonial: Redactando testimonio para "${product_service_used}".`);

    const testimonialText = `"${customer_name || 'Un cliente satisfecho'} dice: Usar ${product_service_used} fue una revelación. El beneficio principal fue ${key_benefit_experienced}. ${problem_solved ? `Me ayudó a superar el problema de ${problem_solved}.` : ''} ¡Totalmente recomendado!" (Calificación: ${rating || 'N/A'})`; // Placeholder

    return NextResponse.json({
      status: "success",
      message: `Testimonio de cliente redactado con éxito.`,
      action_details: {
        product_service_used,
        generated_testimonial: testimonialText,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in customerTestimonial:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al redactar el testimonio: ${errorMessage}` }, { status: 200 });
  }
}