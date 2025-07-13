// app/api/brain/stats/route.ts
import { NextResponse } from 'next/server';
// CAMBIO: Importamos supabaseAdmin en lugar de pool
import supabaseAdmin from '@/lib/db/client';

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const storeKey = searchParams.get('storeKey');
  const userId = searchParams.get('userId');

  // ¡¡ADVERTENCIA DE SEGURIDAD!!
  // Obtener el userId directamente del cliente sin validación del lado del servidor
  // es INSEGURO. Un usuario malintencionado podría manipular este ID.
  // Se recomienda encarecidamente usar el middleware de Clerk para proteger esta ruta.

  if (!userId) {
    return NextResponse.json({ error: 'User ID is required' }, { status: 400 });
  }

  if (!storeKey || (storeKey !== 'purple' && storeKey !== 'blue')) {
    return NextResponse.json({ error: 'Invalid storeKey' }, { status: 400 });
  }

  try {
    // CAMBIO CLAVE: Migración de pool.query a supabaseAdmin
    // Supabase no usa client.connect()/release() de la misma manera;
    // las operaciones son directas sobre el cliente.
    const [textResult, linkResult, fileResult] = await Promise.all([
      supabaseAdmin
        .from('brain_items')
        .select('count', { count: 'exact' }) // Usar count: 'exact' para obtener el conteo total
        .eq('user_id', userId)
        .eq('store_key', storeKey)
        .eq('type', 'text'),
      supabaseAdmin
        .from('brain_items')
        .select('count', { count: 'exact' })
        .eq('user_id', userId)
        .eq('store_key', storeKey)
        .eq('type', 'link'),
      supabaseAdmin
        .from('brain_items')
        .select('count', { count: 'exact' })
        .eq('user_id', userId)
        .eq('store_key', storeKey)
        .eq('type', 'file'),
    ]);

    // Extraer los conteos de los resultados de Supabase
    const textCount = textResult.count !== null ? textResult.count : 0;
    const linkCount = linkResult.count !== null ? linkResult.count : 0;
    const fileCount = fileResult.count !== null ? fileResult.count : 0;

    // Manejo de errores para cada promesa
    if (textResult.error) console.error('Error fetching text count:', textResult.error);
    if (linkResult.error) console.error('Error fetching link count:', linkResult.error);
    if (fileResult.error) console.error('Error fetching file count:', fileResult.error);
    
    // Si alguna de las consultas tiene un error, podrías decidir devolver un error 500
    if (textResult.error || linkResult.error || fileResult.error) {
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