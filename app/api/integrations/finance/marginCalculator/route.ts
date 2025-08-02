// app/api/integrations/finance/marginCalculator/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { cost_price, selling_price } = await req.json();

  if (typeof cost_price !== 'number' || typeof selling_price !== 'number' || cost_price < 0 || selling_price < 0) {
    return NextResponse.json({ status: "error", message: 'Missing or invalid parameters: cost_price and selling_price must be positive numbers.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Calcula márgenes y rentabilidad.
    console.log(`MarginCalculator: Calculando márgenes para el usuario ${userId} con costo ${cost_price} y precio de venta ${selling_price}.`);

    const grossProfit = selling_price - cost_price;
    const grossMarginPercentage = (grossProfit / selling_price) * 100;
    const profitRatio = grossProfit / cost_price; // ROI de un solo producto

    const calculationResult = {
      cost_price: cost_price,
      selling_price: selling_price,
      gross_profit: grossProfit.toFixed(2),
      gross_margin_percentage: grossMarginPercentage.toFixed(2) + '%',
      profit_ratio_on_cost: profitRatio.toFixed(2),
      notes: "Un margen bruto más alto indica mayor rentabilidad por venta.",
    };

    return NextResponse.json({
      status: "success",
      message: `Cálculo de márgenes completado con éxito.`,
      action_details: {
        calculation_result: calculationResult,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in marginCalculator:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al calcular márgenes: ${errorMessage}` }, { status: 200 });
  }
}