// app/api/brain/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { v4 as uuidv4 } from 'uuid';
import pool from '@/lib/db/client';
import { saveBrainEmbedding } from '@/lib/brain/saveEmbedding';
import { extractTextFromFileBuffer } from '@/lib/ai/utils/fileProcessing';
import { supabaseAdmin } from '@/lib/supabase/server'; // Asegúrate de que esto está importado correctamente

// ✅ FUNCIÓN GET para /api/brain
export async function GET(req: NextRequest) {
  const userId = req.nextUrl.searchParams.get('userId');
  const storeKey = req.nextUrl.searchParams.get('storeKey');

  if (!userId) {
    return NextResponse.json({ items: [], error: 'User ID is required' }, { status: 400 });
  }
  if (!storeKey) {
    return NextResponse.json({ items: [], error: 'Store Key is required' }, { status: 400 });
  }

  try {
    const res = await pool.query(
      `SELECT * FROM brain_items WHERE user_id = $1 AND store_key = $2 ORDER BY created_at DESC`,
      [userId, storeKey]
    );
    return NextResponse.json({ items: res.rows });
  } catch (err) {
    console.error('Error fetching from Neon:', err);
    return NextResponse.json({ items: [], error: 'Internal Server Error' }, { status: 500 });
  }
}

// ✅ FUNCIÓN POST para /api/brain
export async function POST(req: NextRequest) {
  try {
    const contentType = req.headers.get('content-type');
    const isJson = contentType?.includes('application/json');
    const isForm = contentType?.includes('multipart/form-data');

    let newItem: any = {
      id: uuidv4(),
      createdAt: new Date().toISOString(),
      position: 0,
      fileUrl: null, // Se establecerá con el path del Storage si es un archivo
      content: '', // Se establecerá con el texto o contenido del archivo
      title: '', // Se establecerá con el título personalizado o nombre del archivo
    };

    let userIdFromRequest: string | null = null;
    let extractedFileContent: string | null = null;
    // fileUrl ya no se usa para almacenar la URL pública aquí, sino el path relativo del Storage

    if (isJson) {
      const body = await req.json();
      userIdFromRequest = body.userId;

      Object.assign(newItem, {
        userId: body.userId,
        storeKey: body.storeKey,
        folderId: body.folderId || null,
        type: body.type,
        title: body.title || '',
        content: body.content || '',
        fileUrl: body.fileUrl || null, // Para enlaces, esto podría ser la URL completa
        source: body.source || null,
        category: body.category || null,
      });
    } else if (isForm) { // Lógica para subida de archivos
      const formData = await req.formData();
      userIdFromRequest = formData.get('userId') as string;
      const file = formData.get('file') as File;
      const customTitle = formData.get('title') as string; // Obtén el título personalizado del formData

      if (!file) {
        return NextResponse.json({ error: 'File not provided' }, { status: 400 });
      }

      const fileBuffer = Buffer.from(await file.arrayBuffer());
      const mimetype = file.type;
      // Define el path en Supabase Storage (userId/UUID-originalFileName)
      // ESTE ES EL PATH REAL DEL ARCHIVO DENTRO DEL BUCKET, QUE SE GUARDARÁ EN DB
      const fileNameInStorage = `${userIdFromRequest}/${uuidv4()}-${file.name}`;

      const { data: uploadData, error: uploadError } = await supabaseAdmin.storage
        .from('knowledge-files') // Asegúrate de que este es el nombre de tu bucket
        .upload(fileNameInStorage, fileBuffer, {
          contentType: mimetype,
          upsert: true,
        });

      if (uploadError) {
        console.error('❌ Error al subir archivo a Supabase Storage:', uploadError);
        return NextResponse.json({ error: 'Failed to upload file' }, { status: 500 });
      }

      try {
        // Extrae el texto del archivo para los embeddings
        extractedFileContent = await extractTextFromFileBuffer(fileBuffer, mimetype);
        if (extractedFileContent) {
            console.log("✅ Texto extraído del archivo (primeros 200 chars):", extractedFileContent.slice(0, 200) + '...');
        } else {
            console.log("⚠️ No se pudo extraer texto del archivo.");
        }
      } catch (error) {
        console.error('❌ Error durante la extracción de texto:', error);
        // Si falla la extracción, aún podemos guardar el archivo y su título, pero sin embeddings
      }

      Object.assign(newItem, {
        userId: userIdFromRequest,
        storeKey: formData.get('storeKey'),
        folderId: formData.get('folderId') || null,
        type: 'file',
        title: customTitle || file.name, // Usa el título personalizado, o el nombre del archivo como fallback
        content: extractedFileContent || '', // El contenido es el texto extraído del archivo
        fileUrl: fileNameInStorage, // <<<--- CAMBIO CLAVE: Guarda el path directo del archivo dentro del bucket
        source: formData.get('source') || null,
        category: formData.get('category') || null,
      });

    } else {
      return NextResponse.json({ error: 'Unsupported content type' }, { status: 400 });
    }

    if (!userIdFromRequest) {
      console.error('❌ Error: userId no proporcionado en la petición POST.');
      return NextResponse.json({ success: false, error: 'User ID is required' }, { status: 400 });
    }

    // ✅ Guardar en brain_items
    await pool.query(
      `INSERT INTO brain_items (
        id, user_id, store_key, type, title, content, file_url,
        created_at, position, folder_id, source, category
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [
        newItem.id,
        newItem.userId,
        newItem.storeKey,
        newItem.type,
        newItem.title,
        newItem.content,
        newItem.fileUrl, // Aquí se inserta el path del archivo o null
        newItem.createdAt,
        newItem.position,
        newItem.folderId,
        newItem.source,
        newItem.category,
      ]
    );

    // ✅ Guardar embeddings
    // Solo si hay contenido que procesar y es de un tipo elegible para embeddings
    if ((newItem.type === 'text' || newItem.type === 'link' || newItem.type === 'file') && newItem.content && newItem.content.length > 0) {
      const contentToEmbed = newItem.content;
      const assistantIds = ['sofia', 'mara', 'ciro', 'tariq', 'echo', 'thalia'];

      for (const assistantId of assistantIds) {
        console.log(`🧠 Generando embedding para ${assistantId} con contenido (chunk):`, contentToEmbed.slice(0, 80) + '...');
        await saveBrainEmbedding({
          userId: newItem.userId,
          assistantId,
          content: contentToEmbed,
          documentId: newItem.id,
          type: newItem.type,
          folder: newItem.folderId,
          source: newItem.source,
          category: newItem.category,
        });
      }
    } else {
        console.warn('⚠️ No se generarán embeddings: Contenido vacío o tipo no elegible para embeddings.');
    }

    return NextResponse.json({ success: true, item: newItem });
  } catch (err) {
    console.error('❌ Error processing POST request:', err);
    return NextResponse.json({ success: false, error: 'Failed to process item' }, { status: 500 });
  }
}