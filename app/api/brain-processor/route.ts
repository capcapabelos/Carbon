import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

export async function POST(req: NextRequest) {
    try {
        const { userId, question, answer } = await req.json();

        if (!userId || !question || !answer) {
            return NextResponse.json({ success: false, error: 'Missing required fields' }, { status: 400 });
        }

        // 💡 Nuevo paso: Llamar al nuevo endpoint para procesar la respuesta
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
            // Opcional: Podrías guardar la respuesta original como fallback si el procesamiento falla
            // const contentToSave = `Pregunta: ${question}\nRespuesta: ${answer}`;
            // En este caso, simplemente retornamos un error
            return NextResponse.json({ success: false, error: 'Failed to process the answer with the LLM.' }, { status: 500 });
        }

        const processedContent = llmProcessorData.processedContent;
        const titleContent = processedContent.slice(0, 50);

        const { data, error } = await supabaseAdmin
            .from('brain_items')
            .insert([
                {
                    user_id: userId,
                    type: 'daily_question_answer',
                    // ✅ Se utiliza el contenido procesado para el título
                    title: `Respuesta a la pregunta: ${titleContent}...`, 
                    // ✅ Se guarda el contenido procesado en lugar del original
                    content: processedContent,
                    source: 'daily_questions',
                },
            ])
            .select();

        if (error) {
            console.error('❌ Error al guardar la respuesta en el brain_items:', error);
            return NextResponse.json({ success: false, error: 'Failed to process answer.' }, { status: 500 });
        }

        console.log('✅ Respuesta procesada y guardada en el brain_items:', data);

        return NextResponse.json({ success: true, message: 'Answer received and processed successfully.' });

    } catch (error) {
        console.error('❌ Error en el endpoint de procesamiento del brain:', error);
        return NextResponse.json({ success: false, error: 'Failed to process the answer.' }, { status: 500 });
    }
}