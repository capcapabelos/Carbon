// app/api/daily-question/route.js
import { NextResponse, NextRequest } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import OpenAI from 'openai';

const DAILY_QUESTION_LIMIT = 4;
const openai = new OpenAI();

export async function GET(req: NextRequest) {
    try {
        const userId = req.nextUrl.searchParams.get('userId');
        if (!userId) {
            return NextResponse.json({ error: 'User ID is required' }, { status: 400 });
        }

        // 1. Obtener el perfil del usuario a partir del contenido de su "brain"
        const { data: brainItems, error: brainError } = await supabaseAdmin
            .from('brain_items')
            .select('content, created_at')
            .eq('user_id', userId)
            .order('created_at', { ascending: false })
            .limit(10); // Analiza solo los 10 items más recientes para ser más reactivo.

        if (brainError) {
            console.error('Error fetching brain items:', brainError);
            return NextResponse.json({ error: 'Error al acceder a la información del usuario' }, { status: 500 });
        }

        const contentString = brainItems.map(item => item.content).join(' ');

        // 2. Usar OpenAI para identificar el tono, brechas y posibles necesidades
        const prompt = `Analiza el siguiente contenido del usuario para un negocio de e-commerce y detecta su tono, el nicho de mercado, los posibles problemas o cuellos de botella, y las brechas de información. Luego, formula una pregunta muy específica y proactiva que complete esta información para ayudar al usuario a mejorar su negocio. La pregunta debe sonar natural, como si fuera de un asistente de confianza.

Contenido del usuario:
"""
${contentString}
"""

Respuesta esperada (solo la pregunta):`;

        const response = await openai.chat.completions.create({
            model: 'gpt-4o', 
            messages: [{ role: 'user', content: prompt }],
            max_tokens: 100,
        });

        const questionToAsk = response.choices[0].message.content?.trim() || '¿Hay algo específico en lo que te gustaría que te ayudara hoy?';

        // 3. Contar las preguntas ya respondidas para el día
        const { data: answeredQuestions } = await supabaseAdmin
            .from('brain_items')
            .select('title')
            .eq('user_id', userId)
            .eq('source', 'daily_questions')
            .order('created_at', { ascending: false });

        const questionsAnsweredToday = answeredQuestions?.length || 0;
        const questionsLeft = Math.max(0, DAILY_QUESTION_LIMIT - questionsAnsweredToday - 1); // -1 porque estamos sirviendo una nueva pregunta

        if (questionsLeft < 0) {
            return NextResponse.json({ question: null, questionsLeft: 0 });
        }

        return NextResponse.json({ question: questionToAsk, questionsLeft: questionsLeft });

    } catch (error) {
        console.error('❌ Error en el endpoint de la pregunta diaria:', error);
        return NextResponse.json({ error: 'Error al generar la pregunta diaria' }, { status: 500 });
    }
}