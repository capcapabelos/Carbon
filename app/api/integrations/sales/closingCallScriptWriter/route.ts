// app/api/integrations/sales/closingCallScriptWriter/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { product_service, common_objections, key_selling_points, call_to_action } = await req.json();

  if (!product_service || !key_selling_points || !call_to_action) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: product_service, key_selling_points, call_to_action.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Crea un guion persuasivo para llamadas de cierre de ventas.
    console.log(`ClosingCallScriptWriter: Generando guion de cierre para "${product_service}".`);

    const scriptContent = {
      opening: `Gracias por tu tiempo hoy. Basado en lo que hemos visto, ¿estás listo para dar el siguiente paso con ${product_service}?`,
      recap_benefits: `Como hemos conversado, ${product_service} te proporcionará ${key_selling_points.join(', ')}.`,
      objection_handling: common_objections && common_objections.length > 0
        ? common_objections.map((obj: string) => `Para "${obj}", nuestra solución ofrece [respuesta clave].`)
        : "No se especificaron objeciones comunes.",
      final_close: `¿Podemos proceder con ${call_to_action} hoy?`,
      alternative_close: "Si hay algo que te detiene, ¿qué es y cómo podemos ayudarte?",
    }; // Placeholder de generación

    return NextResponse.json({
      status: "success",
      message: `Guion de llamada de cierre de ventas generado con éxito para "${product_service}".`,
      action_details: {
        product_service,
        generated_script: scriptContent,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in closingCallScriptWriter:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al generar el guion de cierre de ventas: ${errorMessage}` }, { status: 200 });
  }
}