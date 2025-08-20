// app/api/brain-access/route.ts (VERSIÓN FINAL Y CORREGIDA PARA GUARDAR PERMISOS)
import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client'; // Importa supabaseAdmin

export async function GET(req: NextRequest) {
    const userId = req.nextUrl.searchParams.get('userId');
    const assistantId = req.nextUrl.searchParams.get('assistantId');

    if (!userId || !assistantId) {
        return NextResponse.json({ error: 'Missing parameters' }, { status: 400 });
    }

    try {
        // Consulta 1: Obtener la lista de brain_items (tal cual está)
        const { data: itemsRes, error: itemsError } = await supabaseAdmin
            .from('brain_items')
            .select('id, type, title, content')
            .eq('user_id', userId) // userId de Clerk, que coincide con brain_items.user_id (TEXT)
            .order('created_at', { ascending: false });

        if (itemsError) {
            console.error('Error fetching brain_items from Supabase DB:', itemsError);
            return NextResponse.json({ error: itemsError.message }, { status: 500 });
        }

        // ⭐⭐⭐ CAMBIO CLAVE: Consulta REAL a brain_access_permissions ⭐⭐⭐
        const { data: permissionsRes, error: permissionsError } = await supabaseAdmin
            .from('brain_access_permissions')
            .select('item_id, allowed')
            .eq('user_id', userId) // userId de Clerk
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
                content: item.content, // <-- SE AGREGA EL CAMPO 'content'
                // El permiso se toma del mapa, si no existe, es true (permitido por defecto)
                allowed: permissionsMap[item.id] === undefined
                    ? true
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
        const { userId, assistantId, itemId, allowed } = body; // itemId es el UUID del brain_item

        if (!userId || !assistantId || !itemId) {
            return NextResponse.json({ error: 'Missing data' }, { status: 400 });
        }

        // ⭐⭐⭐ CAMBIO CLAVE: Lógica REAL de upsert en brain_access_permissions ⭐⭐⭐
        const { data, error } = await supabaseAdmin
            .from('brain_access_permissions')
            .upsert(
                {
                    user_id: userId, // TEXT
                    assistant_id: assistantId, // TEXT
                    item_id: itemId, // UUID (coincide con brain_items.id)
                    allowed: allowed, // BOOLEAN
                    updated_at: new Date().toISOString(),
                    created_at: new Date().toISOString(), // Para nuevas inserciones
                },
                {
                    onConflict: 'user_id,assistant_id,item_id', // Para actualizar si ya existe la combinación
                    ignoreDuplicates: false, // Asegura que se intente actualizar en caso de conflicto
                }
            )
            .select(); // Devuelve el registro insertado/actualizado

        if (error) {
            console.error('❌ Error upserting brain_access_permissions to Supabase DB:', error);
            return NextResponse.json({ success: false, error: error.message }, { status: 500 });
        }

        return NextResponse.json({ success: true, data }); // Devuelve éxito y los datos actualizados
    } catch (error) {
        console.error('❌ Error general in PATCH /api/brain-access:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}