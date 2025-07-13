// app/api/brain-access/route.ts
import { NextRequest, NextResponse } from 'next/server';
// CAMBIO CLAVE: Importa el cliente de Supabase (supabaseAdmin)
import supabaseAdmin from '@/lib/db/client'; // <-- Asegúrate de que lib/db/client.ts exporta supabaseAdmin

// GET: obtiene la lista de items con estado de acceso
export async function GET(req: NextRequest) {
  const userId = req.nextUrl.searchParams.get('userId');
  const assistantId = req.nextUrl.searchParams.get('assistantId');

  if (!userId || !assistantId) {
    return NextResponse.json({ error: 'Missing parameters' }, { status: 400 });
  }

  try {
    // CAMBIO CLAVE: Reemplazar pool.connect() y client.query() por el cliente de Supabase
    // Consulta 1: Obtener la lista de brain_items
    const { data: itemsRes, error: itemsError } = await supabaseAdmin
      .from('brain_items')
      .select('id, type, title, content') // Selecciona solo las columnas necesarias
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (itemsError) {
      console.error('Error fetching brain_items from Supabase DB:', itemsError);
      return NextResponse.json({ error: itemsError.message }, { status: 500 });
    }

    // Consulta 2: Obtener los permisos de acceso para los items
    const { data: permissionsRes, error: permissionsError } = await supabaseAdmin
      .from('brain_access_permissions')
      .select('item_id, allowed')
      .eq('user_id', userId)
      .eq('assistant_id', assistantId);

    if (permissionsError) {
      console.error('Error fetching brain_access_permissions from Supabase DB:', permissionsError);
      return NextResponse.json({ error: permissionsError.message }, { status: 500 });
    }

    // Procesamiento de los resultados (esta lógica no cambia)
    const permissionsMap = Object.fromEntries(
      permissionsRes.map((row) => [row.item_id, row.allowed])
    );

    const items = itemsRes.map((item: any) => {
      const hasTitle = item.title && item.title.trim() !== '';
      const fallbackTitle = item.content
        ? item.content.slice(0, 50).replace(/\s+/g, ' ') + '...'
        : 'Untitled';

      return {
        id: item.id,
        type: item.type,
        title: hasTitle ? item.title : fallbackTitle,
        allowed: permissionsMap[item.id] === undefined
          ? true // Por defecto permitido si no hay una entrada de permiso
          : permissionsMap[item.id] === true,
      };
    });

    return NextResponse.json(items);
  } catch (error) {
    console.error('❌ Error general in GET /api/brain-access:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

// PATCH: inserta o actualiza el permiso de un asistente a un ítem
export async function PATCH(req: Request) {
  try {
    const body = await req.json();
    const { userId, assistantId, itemId, allowed } = body;

    if (!userId || !assistantId || !itemId) {
      return NextResponse.json({ error: 'Missing data' }, { status: 400 });
    }

    // CAMBIO CLAVE: Reemplazar client.query() por el cliente de Supabase
    // Supabase maneja ON CONFLICT con .upsert()
    const { data, error } = await supabaseAdmin
      .from('brain_access_permissions')
      .upsert(
        {
          user_id: userId,
          assistant_id: assistantId,
          item_id: itemId,
          allowed: allowed,
          updated_at: new Date().toISOString(), // Supabase puede manejar NOW() en la base de datos si la columna es TIMESTAMPTZ con DEFAULT
        },
        {
          onConflict: 'user_id,assistant_id,item_id', // Columnas que definen el conflicto
          // Puedes especificar las columnas a actualizar si quieres un control más fino
          // update: ['allowed', 'updated_at'],
        }
      )
      .select(); // Opcional: para obtener el registro actualizado de vuelta

    if (error) {
      console.error('❌ Error upserting brain_access_permissions to Supabase DB:', error);
      return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('❌ Error general in PATCH /api/brain-access:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}