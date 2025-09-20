import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

export async function POST(req: NextRequest) {
    try {
        const { userId, question, answer } = await req.json();

        if (!userId || !question || !answer) {
            return NextResponse.json({ success: false, error: 'Missing required fields' }, { status: 400 });
        }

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

        // ⭐ Lógica principal: Actualizar la pregunta pendiente por su contenido y userId
        console.log(`🔍 Intentando actualizar la pregunta con el contenido: "${question.slice(0, 30)}..." para el usuario ${userId}`);
        
        const { data, error: updateError } = await supabaseAdmin
            .from('brain_items')
            .update({
                type: 'daily_question_answer',
                title: `Respuesta a la pregunta: ${titleContent}...`, 
                content: processedContent,
                source: 'daily_questions', 
                store_key: 'blue', // ✅ Añadido para guardar en la store 'blue'
            })
            .eq('user_id', userId)
            .eq('content', question)
            .select();

        if (updateError) {
            console.error('❌ Error al actualizar la pregunta pendiente:', updateError);
            // Si la actualización falla, creamos un nuevo registro como respaldo
            const { data: insertData, error: insertError } = await supabaseAdmin
                .from('brain_items')
                .insert([
                    {
                        user_id: userId,
                        type: 'daily_question_answer',
                        title: `Respuesta a la pregunta: ${titleContent}...`,
                        content: processedContent,
                        source: 'daily_questions',
                        store_key: 'blue', // ✅ Añadido para guardar en la store 'blue'
                    },
                ])
                .select();

            if (insertError) {
                console.error('❌ Error al insertar el registro de respaldo:', insertError);
                return NextResponse.json({ success: false, error: 'Failed to process answer.' }, { status: 500 });
            }
            console.log('✅ Se creó un nuevo registro de respaldo, la actualización falló.');
        } else {
            console.log('✅ Pregunta pendiente actualizada con éxito. Registros actualizados:', data);
        }

        return NextResponse.json({ success: true, message: 'Answer received and processed successfully.' });

    } catch (error) {
        console.error('❌ Error en el endpoint de procesamiento del brain:', error);
        return NextResponse.json({ success: false, error: 'Failed to process the answer.' }, { status: 500 });
    }
}