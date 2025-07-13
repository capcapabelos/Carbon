// app/api/brain/order/route.ts
import { NextRequest, NextResponse } from 'next/server';
// CAMBIO: Importamos supabaseAdmin en lugar de pool
import supabaseAdmin from '@/lib/db/client';

export async function PATCH(req: NextRequest) {
  try {
    const { items } = await req.json();

    // items = [{ id: 'abc123', position: 0 }, { id: 'def456', position: 1 }, ...]

    // CAMBIO CLAVE: Migración de pool.query a supabaseAdmin para UPDATE
    // Supabase permite actualizaciones por lotes o mapear promesas.
    const updatePromises = items.map(async (item: { id: string; position: number }) => {
      const { error } = await supabaseAdmin
        .from('brain_items')
        .update({ position: item.position })
        .eq('id', item.id);
      
      if (error) {
        console.error(`Error updating item ${item.id} position:`, error);
        // Puedes decidir cómo manejar errores individuales en un lote.
        // Por ahora, solo los logueamos. Promise.all seguirá esperando por todos.
      }
      return { id: item.id, success: !error };
    });

    const results = await Promise.all(updatePromises);

    // Puedes verificar si hubo algún error en los resultados individuales si es necesario
    const hasErrors = results.some(r => !r.success);
    if (hasErrors) {
        return NextResponse.json({ success: false, error: 'Some items failed to update' }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('Error updating order in Supabase (PATCH /api/brain/order):', err);
    return NextResponse.json({ success: false, error: 'Failed to update order' }, { status: 500 });
  }
}