import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const userId = req.headers.get('X-User-Id');
  if (!userId) {
    return NextResponse.json({ status: "error", message: 'User ID missing. Authentication required.' }, { status: 401 });
  }

  // ✅ CORRECCIÓN CLAVE: Desestructura con valores por defecto
  const { assets_data = [], liabilities_data = [], report_date } = await req.json();

  // ✅ Nueva validación para asegurar que son arrays
  if (!Array.isArray(assets_data) || !Array.isArray(liabilities_data)) {
    return NextResponse.json({ status: "error", message: 'Invalid data format. "assets_data" and "liabilities_data" must be arrays.' }, { status: 400 });
  }

  if (assets_data.length === 0 && liabilities_data.length === 0) {
    return NextResponse.json({ status: "error", message: 'At least one asset or liability must be provided.' }, { status: 400 });
  }

  try {
    console.log(`BalanceSheetGenerator: Generando balance financiero para la fecha ${report_date || 'actual'} para el usuario ${userId}.`);

    const totalAssets = assets_data.reduce((sum: number, asset: any) => {
        // Valida que cada elemento del array tenga una propiedad 'value'
        return sum + (asset && typeof asset.value === 'number' ? asset.value : 0);
    }, 0);
    
    const totalLiabilities = liabilities_data.reduce((sum: number, liability: any) => {
        // Valida que cada elemento del array tenga una propiedad 'value'
        return sum + (liability && typeof liability.value === 'number' ? liability.value : 0);
    }, 0);
    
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