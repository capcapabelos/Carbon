// app/api/integrations/finance/profitLossCalculator/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { total_revenue, total_expenses, period_description } = await req.json();

  if (typeof total_revenue !== 'number' || typeof total_expenses !== 'number' || total_revenue < 0 || total_expenses < 0) {
    return NextResponse.json({ status: "error", message: 'Missing or invalid parameters: total_revenue and total_expenses must be positive numbers.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Calcula ganancias y pérdidas.
    console.log(`ProfitLossCalculator: Calculando ganancias y pérdidas para el usuario ${userId} para el período: "${period_description || 'no especificado'}".`);

    const netProfitOrLoss = total_revenue - total_expenses;
    const resultType = netProfitOrLoss >= 0 ? 'Ganancia' : 'Pérdida';

    const calculationResult = {
      period: period_description || 'Período no especificado',
      total_revenue: total_revenue.toFixed(2),
      total_expenses: total_expenses.toFixed(2),
      net_profit_or_loss: netProfitOrLoss.toFixed(2),
      result_type: resultType,
      notes: `Para el período "${period_description || 'dado'}", la empresa experimentó una ${resultType}.`,
    };

    return NextResponse.json({
      status: "success",
      message: `Cálculo de ganancias y pérdidas completado con éxito.`,
      action_details: {
        calculation_result: calculationResult,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in profitLossCalculator:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al calcular ganancias y pérdidas: ${errorMessage}` }, { status: 200 });
  }
}