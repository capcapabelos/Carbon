// app/api/brain/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { v4 as uuidv4 } from 'uuid';
import supabaseAdmin from '@/lib/db/client';
import { saveBrainEmbedding } from '@/lib/brain/saveEmbedding';
import { extractTextFromFileBuffer } from '@/lib/ai/utils/fileProcessing';
import { BrainItem } from '@/lib/db/schema'; // Asegúrate de importar esto

// ✅ FUNCIÓN GET para /api/brain
export async function GET(req: NextRequest) {
    const userId = req.nextUrl.searchParams.get('userId');
    const storeKey = req.nextUrl.searchParams.get('storeKey');

    if (!userId || !storeKey) {
        return NextResponse.json({ items: [], error: 'User ID and Store Key are required' }, { status: 400 });
    }

    try {
        const { data: items, error } = await supabaseAdmin
            .from('brain_items')
            .select('*')
            .eq('user_id', userId)
            .eq('store_key', storeKey)
            .order('created_at', { ascending: false });

        if (error) {
            console.error('Error fetching from Supabase DB (GET /api/brain):', error);
            return NextResponse.json({ items: [], error: error.message }, { status: 500 });
        }

        return NextResponse.json({ items: items || [] });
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
        } else if (isForm) {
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

        const { data: insertedItem, error: insertError } = await supabaseAdmin
            .from('brain_items')
            .insert([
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
            .select();

        if (insertError) {
            console.error('❌ Error al insertar en Supabase DB (POST /api/brain):', insertError);
            return NextResponse.json({ success: false, error: insertError.message }, { status: 500 });
        }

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

// ✅ NUEVA FUNCIÓN PATCH para /api/brain
export async function PATCH(req: NextRequest) {
    const url = new URL(req.url);
    const id = url.pathname.split('/').pop();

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
            // Eliminar embeddings antiguos (opcional, pero buena práctica)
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