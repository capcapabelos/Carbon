import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const storeKey = searchParams.get('storeKey');
  const userId = searchParams.get('userId');

  if (!userId) {
    return NextResponse.json({ error: 'User ID is required' }, { status: 400 });
  }

  if (!storeKey || (storeKey !== 'purple' && storeKey !== 'blue')) {
    return NextResponse.json({ error: 'Invalid storeKey' }, { status: 400 });
  }

  try {
    // CAMBIO MAESTRO: Usamos .in() para incluir todos los tipos de texto posibles
    // Esto sumará tanto los textos normales como las preguntas/respuestas de auditoría.
    const [textResult, linkResult, fileResult] = await Promise.all([
      supabaseAdmin
        .from('brain_items')
        .select('count', { count: 'exact', head: true })
        .eq('user_id', userId)
        .eq('store_key', storeKey)
        // Buscamos cualquier variante de texto o auditoría
        .or('type.eq.text,type.ilike.%daily_question%'), 
      
      supabaseAdmin
        .from('brain_items')
        .select('count', { count: 'exact', head: true })
        .eq('user_id', userId)
        .eq('store_key', storeKey)
        .eq('type', 'link'),
      
      supabaseAdmin
        .from('brain_items')
        .select('count', { count: 'exact', head: true })
        .eq('user_id', userId)
        .eq('store_key', storeKey)
        .eq('type', 'file'),
    ]);

    const textCount = textResult.count ?? 0;
    const linkCount = linkResult.count ?? 0;
    const fileCount = fileResult.count ?? 0;

    if (textResult.error || linkResult.error || fileResult.error) {
        console.error('❌ Error en conteo:', { text: textResult.error, link: linkResult.error, file: fileResult.error });
        return NextResponse.json({ error: 'Failed to fetch some counts' }, { status: 500 });
    }

    return NextResponse.json({
      text: textCount,
      link: linkCount,
      file: fileCount,
    });
  } catch (err) {
    console.error('[STATS ERROR]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}