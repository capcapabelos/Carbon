import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que lib/db/client.ts exporta supabaseAdmin

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const userId = searchParams.get('userId'); // user_2wb9iEFrPq3RnTteyx4nGVoI9IB
  const assistantId = searchParams.get('assistantId');

  if (!userId || !assistantId) {
    return NextResponse.json({ error: 'Missing params' }, { status: 400 });
  }

  // ⭐⭐ CORRECCIÓN QUIRÚRGICA: Limpiar el userId para que sea un UUID válido ⭐⭐
  let cleanUserId = userId;
  if (userId.startsWith('user_')) {
    cleanUserId = userId.substring(5); // Elimina los primeros 5 caracteres ('user_')
  }
  // console.log(`[API Assistant Settings GET] Cleaned userId for Supabase: ${cleanUserId}`); // Opcional para depuración


  try {
    const { data: settings, error } = await supabaseAdmin
      .from('assistant_settings')
      .select('tone, detailed')
      .eq('user_id', cleanUserId) // ⭐ Usar el userId limpio aquí
      .eq('assistant_id', assistantId)
      .single();

    if (error && error.code !== 'PGRST116') { // PGRST116 = no rows found
      console.error('Error fetching assistant settings from Supabase DB:', error);
      // Devolver un error 500 para la API si la base de datos devuelve un error real (no solo "no rows found")
      return NextResponse.json({ error: error.message || 'Failed to fetch settings' }, { status: 500 });
    }

    if (!settings) { // Si no se encontraron resultados, devuelve los valores por defecto
      return NextResponse.json({ tone: 'friendly', detailed: true });
    }

    return NextResponse.json(settings); // 'settings' ya es el objeto {tone, detailed} directamente
  } catch (err: any) {
    console.error('Error general fetching assistant settings:', err);
    return NextResponse.json({ error: err.message || 'Internal Server Error' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  const { userId, assistantId, tone, detailed } = await req.json();

  if (!userId || !assistantId || !tone || detailed === undefined) {
    return NextResponse.json({ error: 'Missing fields' }, { status: 400 });
  }

  // ⭐⭐ CORRECCIÓN QUIRÚRGICA: Limpiar el userId para que sea un UUID válido ⭐⭐
  let cleanUserId = userId;
  if (userId.startsWith('user_')) {
    cleanUserId = userId.substring(5); // Elimina los primeros 5 caracteres ('user_')
  }
  // console.log(`[API Assistant Settings PATCH] Cleaned userId for Supabase: ${cleanUserId}`); // Opcional para depuración

  try {
    const { data, error } = await supabaseAdmin
      .from('assistant_settings')
      .upsert(
        {
          user_id: cleanUserId, // ⭐ Usar el userId limpio aquí
          assistant_id: assistantId,
          tone: tone,
          detailed: detailed,
          updated_at: new Date().toISOString(),
          created_at: new Date().toISOString(),
        },
        {
          onConflict: 'user_id,assistant_id',
        }
      )
      .select();

    if (error) {
      console.error('Error saving assistant settings to Supabase DB:', error);
      return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error('Error general saving assistant settings:', err);
    return NextResponse.json({ error: err.message || 'Internal Server Error' }, { status: 500 });
  }
}