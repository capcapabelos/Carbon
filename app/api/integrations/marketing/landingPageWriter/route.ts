// app/api/integrations/marketing/landingPageWriter/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { contentType, topic, tone, details } = await req.json();

  if (!contentType || !topic || !details) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: contentType, topic, details.' }, { status: 400 });
  }

  try {
    console.log(`LandingPageWriter: Generando landing page para "${topic}".`);

    // Lógica real de la acción.
    const detailsArray = details.split(/[,.!?\n]/).map((d: string) => d.trim()).filter(Boolean);
    const firstBenefit = detailsArray[0] || "Una solución definitiva para tus necesidades";
    
    const landingPageContent = {
      headline: `Descubre cómo nuestro servicio de ${topic} puede ayudarte.`,
      sub_headline: `La solución definitiva para tus necesidades de ${topic}.`,
      body: `Con nuestro servicio, experimentarás beneficios como: ${detailsArray.join(', ')}. No te quedes atrás.`,
      call_to_action_button: detailsArray.find((d: string) => d.toLowerCase().includes('registra')) || 'Regístrate hoy',
    };

    return NextResponse.json({
      status: "success",
      message: `Contenido de landing page generado con éxito para "${topic}".`,
      action_details: {
        product_service_name: topic,
        generated_content: landingPageContent,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in landingPageWriter:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al generar la landing page: ${errorMessage}` }, { status: 200 });
  }
}