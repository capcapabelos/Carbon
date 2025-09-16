// app/api/daily-question/route.ts
import { NextResponse, NextRequest } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import OpenAI from 'openai';

const DAILY_QUESTION_LIMIT = 4;
const MIN_ITEMS_FOR_PROACTIVE_MODE = 10;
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
            // ✅ CORRECCIÓN: Se añade 'source' a la selección
            .select('content, created_at, source')
            .eq('user_id', userId)
            .order('created_at', { ascending: false });

        if (brainError) {
            console.error('Error fetching brain items:', brainError);
            return NextResponse.json({ error: 'Error al acceder a la información del usuario' }, { status: 500 });
        }

        const questionsAnsweredToday = brainItems.filter(item => item.source === 'daily_questions').length || 0;
        const questionsLeft = Math.max(0, DAILY_QUESTION_LIMIT - questionsAnsweredToday - 1);

        if (questionsLeft < 0) {
            return NextResponse.json({ question: null, questionsLeft: 0 });
        }

        const contentString = brainItems.map(item => item.content).join(' ');

        let prompt;
        // 🚀 Lógica de cambio de modo: ¿Estamos en modo de aprendizaje o proactivo?
        if (brainItems.length < MIN_ITEMS_FOR_PROACTIVE_MODE) {
            // ✅ MODO APRENDIZAJE: El sistema es "hambriento" de información.
            prompt = `Analiza el siguiente contenido del usuario y formula una pregunta muy específica para completar el mapa de conocimiento de su negocio. Céntrate en identificar y preguntar por las brechas de información más obvias (ej. público objetivo, canales de marketing, desafíos logísticos, etc.). La pregunta debe sonar natural y conversacional.

Contenido del usuario:
"""
${contentString}
"""

Pregunta para el usuario (solo la pregunta, sin saludos ni introducciones):`;
        } else {
            // 💡 MODO PROACTIVO: El sistema aporta ideas basadas en lo que ya sabe.
            prompt = `Basándote en el siguiente contenido, identifica una brecha o un punto de dolor no resuelto del negocio. Luego, formula una sugerencia o idea proactiva y accionable para resolverlo. La sugerencia debe ser muy específica y útil.

Contenido del usuario:
"""
${contentString}
"""

Sugerencia proactiva para el usuario (solo la sugerencia):`;
        }

        const response = await openai.chat.completions.create({
            model: 'gpt-4o',
            messages: [{ role: 'user', content: prompt }],
            max_tokens: 200,
        });

        const output = response.choices[0].message.content?.trim() || null;
        let finalOutput;

        if (brainItems.length < MIN_ITEMS_FOR_PROACTIVE_MODE) {
            finalOutput = output; // Es una pregunta
        } else {
            // Formatear la sugerencia como una pregunta o afirmación proactiva
            finalOutput = `💡 Idea proactiva: ${output}`;
        }

        return NextResponse.json({ question: finalOutput, questionsLeft: questionsLeft });

    } catch (error) {
        console.error('❌ Error en el endpoint de la pregunta diaria:', error);
        return NextResponse.json({ error: 'Error al generar la pregunta diaria' }, { status: 500 });
    }
}