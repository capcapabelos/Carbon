import { NextRequest, NextResponse } from 'next/server';
// ❌ ELIMINA: Ya no necesitamos la importación de 'sql' de @vercel/postgres
// import { sql } from '@vercel/postgres';
// ✅ AÑADE: Importa el cliente de Supabase
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que lib/db/client.ts exporta supabaseAdmin

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const userId = searchParams.get('userId');
  const assistantId = searchParams.get('assistantId');

  if (!userId || !assistantId) {
    return NextResponse.json({ error: 'Missing params' }, { status: 400 });
  }

  try {
    // CAMBIO CLAVE: Migración de `await sql` a `supabaseAdmin.from().select().single()`
    const { data: settings, error } = await supabaseAdmin
      .from('assistant_settings')
      .select('tone, detailed')
      .eq('user_id', userId)
      .eq('assistant_id', assistantId)
      .single(); // Esperamos un único resultado

    if (error && error.code !== 'PGRST116') { // PGRST116 = no rows found
      console.error('Error fetching assistant settings from Supabase DB:', error);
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

  try {
    // CAMBIO CLAVE: Migración de `await sql` con ON CONFLICT a `supabaseAdmin.from().upsert()`
    const { data, error } = await supabaseAdmin
      .from('assistant_settings')
      .upsert(
        {
          user_id: userId,
          assistant_id: assistantId,
          tone: tone,
          detailed: detailed,
          updated_at: new Date().toISOString(), // Añade updated_at
          created_at: new Date().toISOString(), // Añade created_at para inserciones nuevas
        },
        {
          onConflict: 'user_id,assistant_id', // Columnas para detectar el conflicto
        }
      )
      .select(); // Opcional: para obtener el registro insertado/actualizado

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