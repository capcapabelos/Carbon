// app/api/brain/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { v4 as uuidv4 } from 'uuid';
// ¡CAMBIO CLAVE AQUÍ! Asegúrate de importar el cliente de Supabase (supabaseAdmin)
// desde tu archivo actualizado lib/db/client.ts
import supabaseAdmin from '@/lib/db/client'; // <-- ¡Este es el cliente de Supabase ahora!

import { saveBrainEmbedding } from '@/lib/brain/saveEmbedding';
import { extractTextFromFileBuffer } from '@/lib/ai/utils/fileProcessing';
// Esta línea ya no debería ser necesaria si tu supabaseAdmin viene de lib/db/client
// import { supabaseAdmin } from '@/lib/supabase/server'; 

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
    // ¡Aquí está la CORRECCIÓN para la función GET!
    // Ya NO USAS pool.query. Ahora usas supabaseAdmin.from().select()
    const { data: items, error } = await supabaseAdmin
      .from('brain_items') // Especifica el nombre de tu tabla
      .select('*') // Selecciona todas las columnas
      .eq('user_id', userId) // Equivalente a WHERE user_id = $1
      .eq('store_key', storeKey) // Equivalente a AND store_key = $2
      .order('created_at', { ascending: false }); // Equivalente a ORDER BY created_at DESC

    if (error) {
      console.error('Error fetching from Supabase DB (GET /api/brain):', error);
      // Devuelve el mensaje de error de Supabase para depuración
      return NextResponse.json({ items: [], error: error.message }, { status: 500 });
    }

    return NextResponse.json({ items: items || [] }); // 'items' ya es el array de filas directamente
  } catch (err) {
    console.error('Error general in GET /api/brain:', err);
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
      fileUrl: null,
      content: '',
      title: '',
    };

    let userIdFromRequest: string | null = null;
    let extractedFileContent: string | null = null;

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
        fileUrl: body.fileUrl || null,
        source: body.source || null,
        category: body.category || null,
      });
    } else if (isForm) { // Lógica para subida de archivos
      const formData = await req.formData();
      userIdFromRequest = formData.get('userId') as string;
      const file = formData.get('file') as File;
      const customTitle = formData.get('title') as string;

      if (!file) {
        return NextResponse.json({ error: 'File not provided' }, { status: 400 });
      }

      const fileBuffer = Buffer.from(await file.arrayBuffer());
      const mimetype = file.type;
      const fileNameInStorage = `${userIdFromRequest}/${uuidv4()}-${file.name}`;

      // Aquí ya estabas usando supabaseAdmin.storage correctamente, ¡eso no cambia!
      const { data: uploadData, error: uploadError } = await supabaseAdmin.storage
        .from('knowledge-files')
        .upload(fileNameInStorage, fileBuffer, {
          contentType: mimetype,
          upsert: true,
        });

      if (uploadError) {
        console.error('❌ Error al subir archivo a Supabase Storage:', uploadError);
        return NextResponse.json({ error: 'Failed to upload file' }, { status: 500 });
      }

      try {
        extractedFileContent = await extractTextFromFileBuffer(fileBuffer, mimetype);
        if (extractedFileContent) {
            console.log("✅ Texto extraído del archivo (primeros 200 chars):", extractedFileContent.slice(0, 200) + '...');
        } else {
            console.log("⚠️ No se pudo extraer texto del archivo.");
        }
      } catch (error) {
        console.error('❌ Error durante la extracción de texto:', error);
      }

      Object.assign(newItem, {
        userId: userIdFromRequest,
        storeKey: formData.get('storeKey'),
        folderId: formData.get('folderId') || null,
        type: 'file',
        title: customTitle || file.name,
        content: extractedFileContent || '',
        fileUrl: fileNameInStorage,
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

    // ¡Aquí está la CORRECCIÓN para la función POST!
    // Ya NO USAS pool.query. Ahora usas supabaseAdmin.from().insert()
    const { data: insertedItem, error: insertError } = await supabaseAdmin
      .from('brain_items') // Especifica el nombre de tu tabla
      .insert([ // El método insert espera un array de objetos
        {
          id: newItem.id,
          user_id: newItem.userId,
          store_key: newItem.storeKey,
          type: newItem.type,
          title: newItem.title,
          content: newItem.content,
          file_url: newItem.fileUrl,
          created_at: newItem.createdAt,
          position: newItem.position,
          folder_id: newItem.folderId,
          source: newItem.source,
          category: newItem.category,
        },
      ])
      .select(); // Usa .select() para obtener el/los item(s) insertado(s) de vuelta

    if (insertError) {
      console.error('❌ Error al insertar en Supabase DB (POST /api/brain):', insertError);
      return NextResponse.json({ success: false, error: insertError.message }, { status: 500 });
    }

    // ✅ Guardar embeddings (esta lógica no cambia)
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

    return NextResponse.json({ success: true, item: insertedItem ? insertedItem[0] : newItem });
  } catch (err) {
    console.error('❌ Error processing POST request /api/brain:', err);
    return NextResponse.json({ success: false, error: 'Failed to process item' }, { status: 500 });
  }
}