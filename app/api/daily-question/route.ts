import { NextResponse, NextRequest } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import OpenAI from 'openai';

const DAILY_QUESTION_LIMIT = 4;
const MIN_ITEMS_FOR_PROACTIVE_MODE = 10;
const openai = new OpenAI();

export async function GET(req: NextRequest) {
    try {
        const userId = req.nextUrl.searchParams.get('userId');
        const resetFlag = req.nextUrl.searchParams.get('reset');
        const newQuestionsCount = req.nextUrl.searchParams.get('count');

        if (!userId) {
            return NextResponse.json({ error: 'User ID is required' }, { status: 400 });
        }

        const { data: brainItems, error: brainError } = await supabaseAdmin
            .from('brain_items')
            .select('content, created_at, source')
            .eq('user_id', userId)
            .order('created_at', { ascending: false });

        if (brainError) {
            console.error('Error fetching brain items:', brainError);
            return NextResponse.json({ error: 'Error al acceder a la información del usuario' }, { status: 500 });
        }
        
        let questionsToGenerate: number;
        
        if (resetFlag === 'true' && newQuestionsCount) {
            questionsToGenerate = parseInt(newQuestionsCount, 10);
        } else {
            const questionsAnsweredToday = brainItems.filter(item => {
                const today = new Date();
                const itemDate = new Date(item.created_at);
                return item.source === 'daily_questions' && 
                       itemDate.getFullYear() === today.getFullYear() &&
                       itemDate.getMonth() === today.getMonth() &&
                       itemDate.getDate() === today.getDate();
            }).length || 0;
            
            questionsToGenerate = Math.max(0, DAILY_QUESTION_LIMIT - questionsAnsweredToday);
        }
        
        if (questionsToGenerate <= 0) {
            return NextResponse.json({ questions: [], questionsLeft: 0 });
        }

        const generatedQuestions: string[] = [];
        const contentString = brainItems.map(item => item.content).join(' ');

        for (let i = 0; i < questionsToGenerate; i++) {
            let prompt;
            if (brainItems.length < MIN_ITEMS_FOR_PROACTIVE_MODE) {
                prompt = `Analiza el siguiente contenido del usuario y formula una pregunta muy específica para completar el mapa de conocimiento de su negocio. Céntrate en identificar y preguntar por las brechas de información más obvias (ej. público objetivo, canales de marketing, desafíos logísticos, etc.). La pregunta debe sonar natural y conversacional.

Contenido del usuario:
"""
${contentString}
"""

Pregunta para el usuario (solo la pregunta, sin saludos ni introducciones):`;
            } else {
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
            
            let output = response.choices[0].message.content?.trim() || null;
            if (brainItems.length >= MIN_ITEMS_FOR_PROACTIVE_MODE) {
                output = `💡 Idea proactiva: ${output}`;
            }

            if (output) {
                generatedQuestions.push(output);
            }
        }
        
        return NextResponse.json({ questions: generatedQuestions, questionsLeft: generatedQuestions.length });

    } catch (error) {
        console.error('❌ Error en el endpoint de la pregunta diaria:', error);
        return NextResponse.json({ error: 'Error al generar la pregunta diaria' }, { status: 500 });
    }
}