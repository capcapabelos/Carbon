// app/api/integrations/marketing/advertorialWriter/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { product_service_name, key_benefits, target_publication_style, call_to_action } = await req.json();

  if (!product_service_name || !key_benefits || !target_publication_style) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: product_service_name, key_benefits, target_publication_style.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Crea un advertorial.
    console.log(`AdvertorialWriter: Creando advertorial para "${product_service_name}" en estilo "${target_publication_style}".`);

    const advertorialContent = `
      <h1>Descubre cómo ${product_service_name} Revoluciona tu ${target_publication_style.includes('tecnología') ? 'mundo tecnológico' : 'vida diaria'}</h1>
      <p>En un mundo que avanza rápidamente, ${product_service_name} se posiciona como la solución clave. Con beneficios como ${key_benefits.join(', ')}, redefine la experiencia del usuario.</p>
      <p>Más información y compra: ${call_to_action || 'Haz clic aquí'}.</p>
    `; // Placeholder

    return NextResponse.json({
      status: "success",
      message: `Advertorial generado con éxito para "${product_service_name}".`,
      action_details: {
        product_service_name,
        target_publication_style,
        generated_content: advertorialContent,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in advertorialWriter:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al generar el advertorial: ${errorMessage}` }, { status: 200 });
  }
}