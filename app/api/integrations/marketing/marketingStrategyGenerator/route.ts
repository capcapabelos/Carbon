// app/api/integrations/marketing/marketingStrategyGenerator/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  // AHORA ESPERAMOS LOS NOMBRES DE PARÁMETROS ENVIADOS DESDE EL FRONTEND/LLM
  const { 
    strategyType,  // Coincide con el frontend
    business,      // Coincide con el frontend (antes product_service_name)
    objective,     // Coincide con el frontend (antes main_goal)
    targetAudience // Coincide con el frontend
  } = await req.json();

  // Las validaciones ahora usan los nombres de parámetros alineados
  if (!business || !targetAudience || !objective) {
    return NextResponse.json({ 
      status: "error", 
      message: 'Missing required parameters: business, targetAudience, objective.' 
    }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Genera una estrategia de marketing.
    // Usamos los nuevos nombres de variables aquí
    console.log(`MarketingStrategyGenerator: Generando estrategia para "${business}" con objetivo "${objective}".`);

    const marketingStrategy = {
      objective: objective, // Usamos 'objective'
      target_audience: targetAudience, // Usamos 'targetAudience' (podrías convertirlo a snake_case si tu lógica interna lo prefiere)
      key_channels: ["Redes Sociales", "Email Marketing", "Publicidad Pagada"], // Esto podría venir de un parámetro 'channels' si lo añades al modal
      tactics: [
        `Crear contenido relevante para ${targetAudience} en Redes Sociales.`,
        `Desarrollar una secuencia de emails para fomentar la conversión.`,
        `Lanzar campañas de PPC dirigidas a ${targetAudience}.`
      ],
      // budget_level no se está enviando desde el frontend según los logs,
      // así que no lo esperamos aquí directamente o le asignamos un valor por defecto.
      budget_consideration: "medio", 
    }; // Placeholder de generación

    return NextResponse.json({
      status: "success",
      message: `Estrategia de marketing generada con éxito para "${business}".`,
      action_details: {
        business,      // Enviamos el nombre con el que lo recibimos
        objective,     // Enviamos el nombre con el que lo recibimos
        targetAudience, // Enviamos el nombre con el que lo recibimos
        strategyType,   // Enviamos el nombre con el que lo recibimos
        generated_strategy: marketingStrategy,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in marketingStrategyGenerator:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al generar la estrategia de marketing: ${errorMessage}` }, { status: 500 });
  }
}