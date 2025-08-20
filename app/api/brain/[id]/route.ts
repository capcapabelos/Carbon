import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { saveBrainEmbedding } from '@/lib/brain/saveEmbedding';

// ✅ FUNCIÓN DELETE para /api/brain/[id]
export async function DELETE(req: NextRequest) {
    const id = req.nextUrl.pathname.split('/').pop();

    if (!id) {
        return NextResponse.json({ success: false, error: 'ID not found in URL' }, { status: 400 });
    }

    try {
        // 1️⃣ Obtener user_id, type y file_url ANTES de borrar el brain_item
        const { data: itemToDelete, error: fetchError } = await supabaseAdmin
            .from('brain_items')
            .select('user_id, type, file_url')
            .eq('id', id)
            .single();

        if (fetchError) {
            console.error('Error fetching item for deletion from Supabase DB:', fetchError);
            return NextResponse.json({ success: false, error: fetchError.message }, { status: 500 });
        }
        if (!itemToDelete) {
            return NextResponse.json({ success: false, error: 'Item not found' }, { status: 404 });
        }

        const { user_id, type, file_url } = itemToDelete;

        // 2️⃣ Si el ítem es de tipo 'file', intentar borrarlo de Storage
        if (type === 'file' && file_url) {
            const bucketName = 'knowledge-files';
            const { error: storageError } = await supabaseAdmin.storage
                .from(bucketName)
                .remove([file_url]);

            if (storageError) {
                console.error('❌ Error al eliminar archivo de Supabase Storage:', storageError);
            } else {
                console.log('✅ Archivo eliminado de Supabase Storage:', file_url);
            }
        }

        // 3️⃣ Borrar de brain_embeddings
        const { error: deleteEmbeddingsError } = await supabaseAdmin
            .from('brain_embeddings')
            .delete()
            .eq('user_id', user_id)
            .eq('document_id', id);

        if (deleteEmbeddingsError) {
            console.error('❌ Error al eliminar embeddings de Supabase DB:', deleteEmbeddingsError);
        }

        // 4️⃣ Borrar de brain_items
        const { error: deleteItemError } = await supabaseAdmin
            .from('brain_items')
            .delete()
            .eq('id', id);

        if (deleteItemError) {
            console.error('❌ Error al eliminar item de Supabase DB:', deleteItemError);
            return NextResponse.json({ success: false, error: deleteItemError.message }, { status: 500 });
        }

        return NextResponse.json({ success: true });
    } catch (err) {
        console.error('❌ Error al procesar la petición DELETE /api/brain/[id]:', err);
        return NextResponse.json({ success: false, error: 'Internal Server Error' }, { status: 500 });
    }
}

// ✅ NUEVA FUNCIÓN PATCH para /api/brain/[id]
export async function PATCH(req: NextRequest) {
    const id = req.nextUrl.pathname.split('/').pop();

    if (!id) {
        return NextResponse.json({ error: 'Missing item ID' }, { status: 400 });
    }

    try {
        const body = await req.json();
        const { title, content } = body;
        const updatedAt = new Date().toISOString();

        // Lógica de actualización del ítem
        const { data, error } = await supabaseAdmin
            .from('brain_items')
            .update({ title, content, updated_at: updatedAt })
            .eq('id', id)
            .select();

        if (error) {
            console.error('❌ Error al actualizar el ítem en Supabase (PATCH /api/brain):', error);
            return NextResponse.json({ success: false, error: error.message }, { status: 500 });
        }

        if (!data || data.length === 0) {
            return NextResponse.json({ success: false, error: 'Item not found' }, { status: 404 });
        }

        // Lógica para actualizar los embeddings
        const updatedItem = data[0];
        if (updatedItem.content && updatedItem.content.length > 0) {
            // Eliminar embeddings antiguos
            await supabaseAdmin.from('brain_embeddings').delete().eq('document_id', id);

            // Generar y guardar nuevos embeddings
            const assistantIds = ['sofia', 'mara', 'ciro', 'tariq', 'echo', 'thalia'];
            for (const assistantId of assistantIds) {
                await saveBrainEmbedding({
                    userId: updatedItem.user_id,
                    assistantId,
                    content: updatedItem.content,
                    documentId: updatedItem.id,
                    type: updatedItem.type,
                    folder: updatedItem.folder_id,
                    source: updatedItem.source,
                    category: updatedItem.category,
                });
            }
        }

        return NextResponse.json({ success: true, item: updatedItem });
    } catch (err) {
        console.error('❌ Error general en la petición PATCH /api/brain:', err);
        return NextResponse.json({ success: false, error: 'Failed to process update' }, { status: 500 });
    }
}