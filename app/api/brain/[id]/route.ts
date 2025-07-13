// app/api/brain/[id]/route.ts
import { NextRequest, NextResponse } from 'next/server';
// CAMBIO: Importamos supabaseAdmin en lugar de pool
import supabaseAdmin from '@/lib/db/client';
// La importación de supabaseAdmin aquí es redundante si ya se importa de '@/lib/db/client'
// import { supabaseAdmin } from '@/lib/supabase/server'; 

export async function DELETE(req: NextRequest) {
  // El 'id' del brain_item a borrar se extrae de la URL
  const id = req.nextUrl.pathname.split('/').pop();

  if (!id) {
    return NextResponse.json({ success: false, error: 'ID not found in URL' }, { status: 400 });
  }

  try {
    // 1️⃣ Obtener user_id, type y file_url ANTES de borrar el brain_item
    // CAMBIO CLAVE: Migración de pool.query a supabaseAdmin
    const { data: itemToDelete, error: fetchError } = await supabaseAdmin
      .from('brain_items')
      .select('user_id, type, file_url')
      .eq('id', id)
      .single(); // .single() si esperas un solo resultado

    if (fetchError) {
      console.error('Error fetching item for deletion from Supabase DB:', fetchError);
      return NextResponse.json({ success: false, error: fetchError.message }, { status: 500 });
    }
    if (!itemToDelete) {
      return NextResponse.json({ success: false, error: 'Item not found' }, { status: 404 });
    }

    const { user_id, type, file_url } = itemToDelete;

    // 2️⃣ Si el ítem es de tipo 'file' y tiene un 'file_url' (path de Storage), intentar borrarlo de Supabase Storage
    // Esta parte ya usaba supabaseAdmin.storage, así que solo necesita la importación correcta
    if (type === 'file' && file_url) {
      const bucketName = 'knowledge-files';

      const filePathInBucket = file_url;

      console.log(`Intentando eliminar archivo de Supabase Storage: "${filePathInBucket}" del bucket "${bucketName}"`);
      const { data, error: storageError } = await supabaseAdmin.storage
        .from(bucketName)
        .remove([filePathInBucket]);

      if (storageError) {
        console.error('❌ Error al eliminar archivo de Supabase Storage:', storageError);
      } else {
        console.log('✅ Archivo eliminado de Supabase Storage:', data);
      }
    }

    // 3️⃣ Borrar de brain_embeddings (documentos relacionados)
    // CAMBIO CLAVE: Migración de pool.query a supabaseAdmin
    const { error: deleteEmbeddingsError } = await supabaseAdmin
      .from('brain_embeddings')
      .delete()
      .eq('user_id', user_id)
      .eq('document_id', id);

    if (deleteEmbeddingsError) {
      console.error('❌ Error al eliminar embeddings de Supabase DB:', deleteEmbeddingsError);
      // Decide si quieres que la eliminación del ítem principal falle si esto falla
      // Por ahora, solo logueamos y continuamos
    }

    // 4️⃣ Borrar de brain_items (el ítem principal)
    // CAMBIO CLAVE: Migración de pool.query a supabaseAdmin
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
    console.log('🧠 Petición DELETE entrante para ID:', id);
    return NextResponse.json({ success: false, error: 'Internal Server Error' }, { status: 500 });
  }
}