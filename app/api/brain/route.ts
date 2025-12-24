import { NextRequest, NextResponse } from 'next/server';
import { v4 as uuidv4 } from 'uuid';
import supabaseAdmin from '@/lib/db/client';
import { saveBrainEmbedding } from '@/lib/brain/saveEmbedding';
import { extractTextFromFileBuffer } from '@/lib/ai/utils/fileProcessing';
import { getProfileSyncQueue } from '@/lib/queues/definitions'; 
import OpenAI from 'openai';

const openai = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY!,
});

/**
 * ⭐⭐⭐ FUNCIÓN DE AYUDA: Destila el contenido a un hecho canónico ⭐⭐⭐
 */
async function getDestilledContent(content: string): Promise<string> {
    if (!content || content.length < 10) return content;
    
    try {
        const response = await openai.chat.completions.create({
            model: 'gpt-3.5-turbo', 
            messages: [
                {
                    role: 'system',
                    content: 'First, detect the language in which you received the content, and adapt your response to that language. You are an information distiller. Your sole task is to convert the user input into a concise, third-person fact ALWAYS IN THE LANGUAGE IN WHICH YOU RECEIVED THE TEXT, focused on the main subject (e.g., pet, mother, preference). Return ONLY the distilled fact and nothing else. If the input is already a fact, simply repeat it concisely.'
                },
                {
                    role: 'user',
                    content: `TRANSFORM THIS:\nUser: "Mi perro se llama Toby."\n\nCANONICAL FACT: "El perro del usuario se llama Toby."\n\nTRANSFORM THIS:\nUser: "${content}"\n\nCANONICAL FACT:`
                }],
            temperature: 0.1,
            max_tokens: 150,
        });

        const distilled = response.choices[0].message?.content?.trim() || content;
        if (distilled.length < 5 || distilled.toLowerCase().includes("hola")) {
            return content;
        }
        return distilled.replace(/["']+/g, '');
    } catch (error) {
        console.error("❌ Error durante la destilación de contenido:", error);
        return content;
    }
}

/**
 * 🧠 NUEVA FUNCIÓN: Evalúa si el contenido es relevante para el Perfil Vital del Negocio
 * Se ha suavizado el prompt para capturar mejor la identidad operativa.
 */
async function checkIfRelevantForBusinessProfile(content: string): Promise<boolean> {
    try {
        const response = await openai.chat.completions.create({
            model: 'gpt-3.5-turbo',
            messages: [
                {
                    role: 'system',
                    content: 'Eres un auditor de relevancia de negocio. Responde "TRUE" si el texto describe la profesión, identidad, servicios, herramientas, materiales, proveedores o clientes de una empresa. Responde "FALSE" solo si es spam, saludos genéricos o texto sin ningún valor operativo para un negocio.'
                },
                {
                    role: 'user',
                    content: `CONTENIDO: "${content}"\n\n¿ES RELEVANTE PARA LA IDENTIDAD DEL NEGOCIO?`
                }
            ],
            temperature: 0,
            max_tokens: 5,
        });

        const decision = response.choices[0].message?.content?.trim().toUpperCase();
        // Corrección del error de tipo: Aseguramos que el retorno sea estrictamente boolean
        return decision === 'TRUE' || (decision ? decision.includes('TRUE') : false);
    } catch (error) {
        console.error("⚠️ Error evaluando relevancia:", error);
        return false;
    }
}

// ✅ FUNCIÓN GET: Recuperación rápida de ítems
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

        if (error) throw error;
        return NextResponse.json({ items: items || [] });
    } catch (err: any) {
        console.error('Error general in GET /api/brain:', err);
        return NextResponse.json({ items: [], error: err.message }, { status: 500 });
    }
}

// ✅ FUNCIÓN POST: Inserción con Destilación, Embeddings y Evaluación de Perfil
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
        let originalContent = '';

        if (isJson) {
            const body = await req.json();
            userIdFromRequest = body.userId;
            originalContent = body.content || '';
            Object.assign(newItem, {
                userId: body.userId,
                storeKey: body.storeKey,
                folderId: body.folderId || null,
                type: body.type,
                title: body.title || '',
                content: originalContent,
                fileUrl: body.fileUrl || null,
                source: body.source || null,
                category: body.category || null,
            });
        } else if (isForm) {
            const formData = await req.formData();
            userIdFromRequest = formData.get('userId') as string;
            const file = formData.get('file') as File;
            if (!file) return NextResponse.json({ error: 'File not provided' }, { status: 400 });

            const fileBuffer = Buffer.from(await file.arrayBuffer());
            const extracted = await extractTextFromFileBuffer(fileBuffer, file.type);
            originalContent = extracted || '';
            const fileNameInStorage = `${userIdFromRequest}/${uuidv4()}-${file.name}`;

            Object.assign(newItem, {
                userId: userIdFromRequest,
                storeKey: formData.get('storeKey'),
                folderId: formData.get('folderId') || null,
                type: 'file',
                title: (formData.get('title') as string) || file.name,
                content: originalContent,
                fileUrl: fileNameInStorage,
                source: formData.get('source') || null,
                category: formData.get('category') || null,
            });
        }

        if (!userIdFromRequest) return NextResponse.json({ error: 'User ID is required' }, { status: 400 });
        
        // 🧠 1. DESTILACIÓN ÚNICA
        if (newItem.content && newItem.content.length > 0) {
            newItem.content = await getDestilledContent(newItem.content);
        }

        // 💾 2. INSERCIÓN EN DB
        const { data: insertedItem, error: insertError } = await supabaseAdmin
            .from('brain_items')
            .insert([{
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
            }])
            .select();

        if (insertError) throw insertError;

        // 🚀 3. PROCESAMIENTO PARALELO: Embeddings + Evaluación de Relevancia
        if (newItem.content && newItem.content.length > 0) {
            const assistantIds = ['sofia', 'mara', 'ciro', 'tariq', 'echo', 'thalia'];
            
            const embeddingPromises = assistantIds.map(assistantId => 
                saveBrainEmbedding({
                    userId: newItem.userId,
                    assistantId,
                    content: newItem.content,
                    documentId: newItem.id,
                    type: newItem.type,
                    folder: newItem.folderId,
                    source: newItem.source,
                    category: newItem.category,
                })
            );

            // 🔥 LOGICA DE PERFIL CON DIAGNÓSTICO
            const profileUpdatePromise = (async () => {
                if (newItem.storeKey === 'blue' || newItem.storeKey === 'purple') {
                    console.log(`🔍 Evaluando relevancia para perfil: "${newItem.content}"`);
                    
                    const isRelevant = await checkIfRelevantForBusinessProfile(newItem.content);
                    
                    console.log(`🧠 Decisión Auditor IA: ${isRelevant ? '✅ RELEVANTE' : '❌ NO RELEVANTE'}`);

                    if (isRelevant) {
                        console.log(`🚀 Añadiendo a cola profile-sync para: ${newItem.userId}`);
                        await getProfileSyncQueue().add('update-business-summary', {
                            userId: newItem.userId,
                            newItemContent: newItem.content,
                        }, {
                            jobId: `profile-sync-${newItem.userId}`,
                            delay: 5000 // 5s para pruebas rápidas
                        });
                    }
                }
            })();

            await Promise.all([...embeddingPromises, profileUpdatePromise]).catch(err => 
                console.error("⚠️ Error en procesamiento paralelo:", err)
            );
        }

        return NextResponse.json({ success: true, item: insertedItem ? insertedItem[0] : newItem });
    } catch (err: any) {
        console.error('❌ Error POST /api/brain:', err);
        return NextResponse.json({ success: false, error: err.message }, { status: 500 });
    }
}

// ✅ FUNCIÓN PATCH
export async function PATCH(req: NextRequest) {
    const url = new URL(req.url);
    const id = url.pathname.split('/').pop();
    if (!id) return NextResponse.json({ error: 'Missing item ID' }, { status: 400 });

    try {
        const body = await req.json();
        let { title, content } = body;
        const updatedAt = new Date().toISOString();
        
        if (content && content.length > 0) {
            content = await getDestilledContent(content);
        }

        const { data, error } = await supabaseAdmin
            .from('brain_items')
            .update({ title, content, updated_at: updatedAt })
            .eq('id', id)
            .select();

        if (error) throw error;
        if (!data || data.length === 0) return NextResponse.json({ error: 'Not found' }, { status: 404 });

        const updatedItem = data[0];

        if (updatedItem.content && updatedItem.content.length > 0) {
            await supabaseAdmin.from('brain_embeddings').delete().eq('document_id', id);
            
            const assistantIds = ['sofia', 'mara', 'ciro', 'tariq', 'echo', 'thalia'];
            const updatePromises = assistantIds.map(assistantId => 
                saveBrainEmbedding({
                    userId: updatedItem.user_id,
                    assistantId,
                    content: updatedItem.content,
                    documentId: updatedItem.id,
                    type: updatedItem.type,
                    folder: updatedItem.folder_id,
                    source: updatedItem.source,
                    category: updatedItem.category,
                })
            );

            const profileReEvalPromise = (async () => {
                if (updatedItem.store_key === 'blue' || updatedItem.store_key === 'purple') {
                    console.log(`🔍 Re-evaluando PATCH para perfil: "${updatedItem.content}"`);
                    const isRelevant = await checkIfRelevantForBusinessProfile(updatedItem.content);
                    console.log(`🧠 Decisión Auditor IA (PATCH): ${isRelevant ? '✅ RELEVANTE' : '❌ NO RELEVANTE'}`);
                    
                    if (isRelevant) {
                        await getProfileSyncQueue().add('update-business-summary', {
                            userId: updatedItem.user_id,
                            newItemContent: updatedItem.content,
                        }, { jobId: `profile-sync-${updatedItem.user_id}`, delay: 5000 });
                    }
                }
            })();

            await Promise.all([...updatePromises, profileReEvalPromise]).catch(err => 
                console.error("⚠️ Error en update paralelo:", err)
            );
        }

        return NextResponse.json({ success: true, item: updatedItem });
    } catch (err: any) {
        console.error('❌ Error PATCH /api/brain:', err);
        return NextResponse.json({ success: false, error: err.message }, { status: 500 });
    }
}