// app/api/integrations/finance/balanceSheetGenerator/route.ts
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  const { assets_data, liabilities_data, report_date } = await req.json();

  if (!assets_data || assets_data.length === 0 || !liabilities_data || liabilities_data.length === 0) {
    return NextResponse.json({ status: "error", message: 'Missing required parameters: assets_data and liabilities_data.' }, { status: 400 });
  }

  try {
    // Lógica real de la acción: Genera un balance financiero.
    // Esto implicaría sumar los activos y pasivos para calcular el patrimonio neto.
    console.log(`BalanceSheetGenerator: Generando balance financiero para la fecha ${report_date || 'actual'} para el usuario ${userId}.`);

    const totalAssets = assets_data.reduce((sum: number, asset: any) => sum + asset.value, 0);
    const totalLiabilities = liabilities_data.reduce((sum: number, liability: any) => sum + liability.value, 0);
    const equity = totalAssets - totalLiabilities;

    const balanceSheet = {
      report_date: report_date || new Date().toISOString().split('T')[0],
      assets: assets_data,
      total_assets: totalAssets.toFixed(2),
      liabilities: liabilities_data,
      total_liabilities: totalLiabilities.toFixed(2),
      equity: equity.toFixed(2),
      notes: "El balance general muestra la situación financiera de la empresa en un momento específico.",
    };

    return NextResponse.json({
      status: "success",
      message: `Balance financiero generado con éxito para la fecha ${report_date || 'actual'}.`,
      action_details: {
        balance_sheet: balanceSheet,
      }
    }, { status: 200 });

  } catch (error: any) {
    console.error('Error in balanceSheetGenerator:', error.message || error);
    const errorMessage = error.message || 'Unknown error.';
    return NextResponse.json({ status: "error", message: `Error al generar el balance financiero: ${errorMessage}` }, { status: 200 });
  }
}