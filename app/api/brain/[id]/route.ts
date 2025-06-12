// app/api/brain/[id]/route.ts
import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db/client';
import { supabaseAdmin } from '@/lib/supabase/server'; // Importa tu cliente supabaseAdmin

export async function DELETE(req: NextRequest) {
  // El 'id' del brain_item a borrar se extrae de la URL
  const id = req.nextUrl.pathname.split('/').pop();

  if (!id) {
    return NextResponse.json({ success: false, error: 'ID not found in URL' }, { status: 400 });
  }

  try {
    // 1️⃣ Obtener user_id, type y file_url ANTES de borrar el brain_item
    // Ahora 'file_url' contendrá el path directo del archivo en Supabase Storage
    const result = await pool.query(
      `SELECT user_id, type, file_url FROM brain_items WHERE id = $1`,
      [id]
    );

    if (result.rows.length === 0) {
      return NextResponse.json({ success: false, error: 'Item not found' }, { status: 404 });
    }

    const { user_id, type, file_url } = result.rows[0];

    // 2️⃣ Si el ítem es de tipo 'file' y tiene un 'file_url' (path de Storage), intentar borrarlo de Supabase Storage
    if (type === 'file' && file_url) {
      const bucketName = 'knowledge-files'; // Asegúrate de que este sea el nombre correcto de tu bucket

      // ✅ CAMBIO CLAVE: filePathInBucket es directamente el valor de file_url de la DB
      const filePathInBucket = file_url; // Esto es el path que se usó al subir, ej: 'userId/uuid-filename.ext'

      console.log(`Intentando eliminar archivo de Supabase Storage: "${filePathInBucket}" del bucket "${bucketName}"`);
      const { data, error: storageError } = await supabaseAdmin.storage
        .from(bucketName)
        .remove([filePathInBucket]);

      if (storageError) {
        console.error('❌ Error al eliminar archivo de Supabase Storage:', storageError);
        // Aquí puedes decidir si quieres que la transacción falle completamente si falla el Storage,
        // o si solo quieres registrar el error y continuar con la eliminación de la DB.
        // Por ahora, solo registramos el error y continuamos limpiando la DB.
      } else {
        console.log('✅ Archivo eliminado de Supabase Storage:', data);
      }
    }

    // 3️⃣ Borrar de brain_embeddings (documentos relacionados)
    await pool.query(
      `DELETE FROM brain_embeddings WHERE user_id = $1 AND document_id = $2`,
      [user_id, id]
    );

    // 4️⃣ Borrar de brain_items (el ítem principal)
    await pool.query(`DELETE FROM brain_items WHERE id = $1`, [id]);


    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('❌ Error al procesar la petición DELETE:', err);
    console.log('🧠 Petición DELETE entrante para ID:', id);
    return NextResponse.json({ success: false, error: 'Internal Server Error' }, { status: 500 });
  }
}