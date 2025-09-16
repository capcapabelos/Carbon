// app/api/process-answer/route.js
import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

export async function POST(req: NextRequest) {
    try {
        const { userId, question, answer } = await req.json();

        if (!userId || !question || !answer) {
            return NextResponse.json({ success: false, error: 'Missing required fields' }, { status: 400 });
        }

        const { data, error } = await supabaseAdmin
            .from('brain_items')
            .insert([
                {
                    user_id: userId,
                    type: 'daily_question_answer',
                    title: `Respuesta a la pregunta: ${question.slice(0, 50)}...`,
                    content: `Pregunta: ${question}\nRespuesta: ${answer}`,
                    source: 'daily_questions',
                },
            ])
            .select();

        if (error) {
            console.error('❌ Error al guardar la respuesta en el brain_items:', error);
            return NextResponse.json({ success: false, error: 'Failed to process answer.' }, { status: 500 });
        }

        console.log('✅ Respuesta guardada en el brain_items:', data);

        return NextResponse.json({ success: true, message: 'Answer received and processed successfully.' });

    } catch (error) {
        console.error('❌ Error en el endpoint de procesamiento del brain:', error);
        return NextResponse.json({ success: false, error: 'Failed to process the answer.' }, { status: 500 });
    }
}