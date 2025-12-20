import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

export async function POST(req: NextRequest) {
    try {
        const { userId, question, answer } = await req.json();

        if (!userId || !question || !answer) {
            return NextResponse.json({ success: false, error: 'Missing required fields' }, { status: 400 });
        }

        // 1. Llamada al procesador LLM (el segundo código que me pasaste)
        const llmProcessorResponse = await fetch(`${req.nextUrl.origin}/api/brain-processor/llm`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ question, answer }),
        });

        const llmProcessorData = await llmProcessorResponse.json();

        if (!llmProcessorData.success) {
            console.error('❌ Error al procesar la respuesta con el LLM:', llmProcessorData.error);
            return NextResponse.json({ success: false, error: 'Failed to process the answer with the LLM.' }, { status: 500 });
        }

        const processedContent = llmProcessorData.processedContent;
        const titleContent = processedContent.slice(0, 50);

        // 2. ⭐ LIMPIEZA: Eliminar la pregunta de la cola de "pendientes"
        // Esto es vital para que el generador no la vuelva a ver.
        console.log(`🧹 Eliminando pregunta pendiente para el usuario ${userId}`);
        const { error: deleteError } = await supabaseAdmin
            .from('brain_items')
            .delete()
            .eq('user_id', userId)
            .eq('content', question)
            .eq('source', 'daily_questions_pending');

        if (deleteError) {
            console.error('⚠️ Error al eliminar la pendiente (posiblemente no se encontró):', deleteError);
            // No bloqueamos el proceso, intentamos seguir para no perder la respuesta del usuario
        }

        // 3. ⭐ INSERCIÓN: Guardar el nuevo conocimiento consolidado
        // Al usar .insert garantizamos un registro limpio con el timestamp de ahora
        const { data: insertData, error: insertError } = await supabaseAdmin
            .from('brain_items')
            .insert([
                {
                    user_id: userId,
                    type: 'daily_question_answer',
                    title: `Respuesta: ${titleContent}...`,
                    content: processedContent,
                    source: 'daily_questions', // Origen: Conocimiento consolidado
                    store_key: 'blue',
                },
            ])
            .select();

        if (insertError) {
            console.error('❌ Error al insertar el conocimiento:', insertError);
            return NextResponse.json({ success: false, error: 'Failed to save processed answer.' }, { status: 500 });
        }

        console.log('✅ Conocimiento guardado y pendiente eliminada con éxito.');

        return NextResponse.json({ 
            success: true, 
            message: 'Answer received, processed, and queue cleaned.' 
        });

    } catch (error) {
        console.error('❌ Error en el endpoint de procesamiento:', error);
        return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 });
    }
}