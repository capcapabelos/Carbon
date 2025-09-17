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
            console.error('❌ Error: User ID is required');
            return NextResponse.json({ error: 'User ID is required' }, { status: 400 });
        }

        // ⭐ Lógica principal: Primero, buscar preguntas pendientes
        const { data: pendingItems, error: pendingError } = await supabaseAdmin
            .from('brain_items')
            .select('content')
            .eq('user_id', userId)
            .eq('source', 'daily_questions_pending')
            .order('created_at', { ascending: true }); // Asegura que se devuelvan en el mismo orden

        if (pendingError) {
            console.error('❌ Error fetching pending questions:', pendingError);
            return NextResponse.json({ error: 'Error al acceder a las preguntas pendientes' }, { status: 500 });
        }

        // Si hay preguntas pendientes Y no se ha solicitado un reinicio
        if (pendingItems && pendingItems.length > 0 && resetFlag !== 'true') {
            const questions = pendingItems.map(item => item.content);
            console.log('✅ Preguntas pendientes encontradas. Devolviendo preguntas existentes.');
            return NextResponse.json({ questions: questions, questionsLeft: questions.length });
        }

        // Si llegamos aquí, es porque se solicitó un reinicio o no hay preguntas pendientes
        let questionsToGenerate;
        
        if (resetFlag === 'true' && newQuestionsCount) {
            questionsToGenerate = parseInt(newQuestionsCount, 10);
            console.log('✅ Solicitud de reinicio detectada. Eliminando preguntas antiguas...');
            // ⭐ Eliminar preguntas pendientes anteriores antes de generar nuevas
            await supabaseAdmin.from('brain_items').delete().eq('user_id', userId).eq('source', 'daily_questions_pending');
        } else {
            // Lógica para determinar cuántas preguntas nuevas generar (si no hay pendientes)
            const { data: brainItems, error: brainError } = await supabaseAdmin
                .from('brain_items')
                .select('created_at, source')
                .eq('user_id', userId);
            
            if (brainError) {
                console.error('Error fetching brain items:', brainError);
                return NextResponse.json({ error: 'Error al acceder a la información del usuario' }, { status: 500 });
            }

            const questionsAnsweredToday = brainItems.filter(item => {
                const today = new Date();
                const itemDate = new Date(item.created_at);
                return item.source === 'daily_questions' && 
                        itemDate.getFullYear() === today.getFullYear() &&
                        itemDate.getMonth() === today.getMonth() &&
                        itemDate.getDate() === today.getDate();
            }).length;
            
            questionsToGenerate = Math.max(0, DAILY_QUESTION_LIMIT - questionsAnsweredToday);
            console.log(`✅ No hay preguntas pendientes. Generando ${questionsToGenerate} preguntas nuevas.`);
        }
        
        if (questionsToGenerate <= 0) {
            console.log('✅ Límite de preguntas diarias alcanzado. No se generan nuevas preguntas.');
            return NextResponse.json({ questions: [], questionsLeft: 0 });
        }

        const { data: allUserContent, error: contentError } = await supabaseAdmin
            .from('brain_items')
            .select('content')
            .eq('user_id', userId)
            .order('created_at', { ascending: false });

        if (contentError) {
            console.error('Error fetching user content:', contentError);
            return NextResponse.json({ error: 'Error al obtener el contenido del usuario' }, { status: 500 });
        }

        const generatedQuestions = [];
        const contentString = allUserContent.map(item => item.content).join(' ');

        for (let i = 0; i < questionsToGenerate; i++) {
            let prompt;
            if (allUserContent.length < MIN_ITEMS_FOR_PROACTIVE_MODE) {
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
            if (allUserContent.length >= MIN_ITEMS_FOR_PROACTIVE_MODE) {
                output = `💡 Idea proactiva: ${output}`;
            }

            if (output) {
                generatedQuestions.push(output);
            }
        }
        
        // ⭐ Guardar las preguntas generadas en brain_items
        const itemsToInsert = generatedQuestions.map(q => ({
            user_id: userId,
            type: 'daily_question_pending',
            title: `Pregunta pendiente: ${q.slice(0, 50)}...`,
            content: q,
            source: 'daily_questions_pending',
        }));
        await supabaseAdmin.from('brain_items').insert(itemsToInsert);
        
        return NextResponse.json({ questions: generatedQuestions, questionsLeft: generatedQuestions.length });

    } catch (error) {
        console.error('❌ Error en el endpoint de la pregunta diaria:', error);
        return NextResponse.json({ error: 'Error al generar la pregunta diaria' }, { status: 500 });
    }
}