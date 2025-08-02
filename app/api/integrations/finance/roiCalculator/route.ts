// app/api/integrations/finance/roiCalculator/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { net_profit, cost_of_investment, project_name } = await req.json();

  if (typeof net_profit !== 'number' || typeof cost_of_investment !== 'number' || cost_of_investment <= 0) {
    return NextResponse.json({ status: "error", message: 'Missing or invalid parameters: net_profit and cost_of_investment must be numbers, and cost_of_investment must be positive.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Calcula el retorno de inversión (ROI).
    console.log(`ROICalculator: Calculando ROI para el proyecto "${project_name || 'no especificado'}" para el usuario ${userId}.`);

    const roi = (net_profit / cost_of_investment) * 100;

    const calculationResult = {
      project: project_name || 'Proyecto no especificado',
      net_profit: net_profit.toFixed(2),
      cost_of_investment: cost_of_investment.toFixed(2),
      roi_percentage: roi.toFixed(2) + '%',
      notes: `Un ROI del ${roi.toFixed(2)}% para el proyecto "${project_name || 'dado'}". Un ROI positivo indica una inversión rentable.`,
    };

    return NextResponse.json({
      status: "success",
      message: `Cálculo de ROI completado con éxito.`,
      action_details: {
        calculation_result: calculationResult,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in roiCalculator:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al calcular el ROI: ${errorMessage}` }, { status: 200 });
  }
}