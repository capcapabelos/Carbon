import { NextResponse, NextRequest } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import OpenAI from 'openai';

const QUESTIONS_PER_WINDOW = 3; 
const COOLDOWN_HOURS = 18; 
const MAX_STACK_QUESTIONS = 9; 
const openai = new OpenAI();

export async function GET(req: NextRequest) {
    try {
        const userId = req.nextUrl.searchParams.get('userId');
        if (!userId) return NextResponse.json({ error: 'User ID is required' }, { status: 400 });

        // 1. RECUPERAR PREGUNTAS PENDIENTES ACTUALES
        const { data: pendingItems } = await supabaseAdmin
            .from('brain_items')
            .select('content, created_at, type')
            .eq('user_id', userId)
            .eq('type', 'daily_question_pending')
            .order('created_at', { ascending: true });

        const currentPendingCount = pendingItems?.length || 0;

        // 2. COMPROBAR EL COOLDOWN DE GENERACIÓN
        const { data: lastGenRecord } = await supabaseAdmin
            .from('brain_items')
            .select('created_at')
            .eq('user_id', userId)
            .ilike('type', '%daily_question%') 
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();

        const now = new Date();
        let questionsToGenerate = 0;
        let cooldownActive = false;

        if (lastGenRecord) {
            const lastDate = new Date(lastGenRecord.created_at).getTime();
            const hoursSinceLast = (now.getTime() - lastDate) / (1000 * 60 * 60);
            
            if (hoursSinceLast < COOLDOWN_HOURS) {
                cooldownActive = true;
                questionsToGenerate = 0; 
            } else if (currentPendingCount < MAX_STACK_QUESTIONS) {
                const windowsPassed = Math.floor(hoursSinceLast / COOLDOWN_HOURS);
                const potentialNew = windowsPassed * QUESTIONS_PER_WINDOW;
                questionsToGenerate = Math.min(potentialNew, MAX_STACK_QUESTIONS - currentPendingCount);
            }
        } else {
            questionsToGenerate = QUESTIONS_PER_WINDOW;
        }

        // 3. RESPUESTA SI NO HAY GENERACIÓN NUEVA
        if (questionsToGenerate <= 0) {
            const questions = pendingItems?.map(item => item.content) || [];
            return NextResponse.json({ 
                questions, 
                questionsLeft: questions.length,
                cooldown: cooldownActive && questions.length === 0 
            });
        }

        // 4. GENERACIÓN DE NUEVO CONOCIMIENTO CON OPENAI
        const { data: allContent } = await supabaseAdmin
            .from('brain_items')
            .select('content')
            .eq('user_id', userId)
            .not('type', 'ilike', '%_pending%') 
            .order('created_at', { ascending: false })
            .limit(30);

        const knowledgeBase = allContent?.map((i, idx) => `[DATO #${idx + 1}]: ${i.content}`).join('\n');

        const prompt = `Misión: Auditor Estratégico de Negocios.
        CONTEXTO ACTUAL:
        """ ${knowledgeBase || "Sin datos previos."} """

        INSTRUCCIÓN: Genera exactamente ${questionsToGenerate} preguntas para profundizar en el modelo.
        REGLAS: Una pregunta por línea. Sin números ni guiones.`;

        const response = await openai.chat.completions.create({
            model: 'gpt-4o',
            messages: [
                { role: 'system', content: "Eres un auditor disruptivo que extrae información clave." },
                { role: 'user', content: prompt }
            ],
            temperature: 0.6,
        });

        const rawOutput = response.choices[0].message.content?.trim() || "";
        const newQuestions = rawOutput
            .split('\n')
            .filter(l => l.trim().length > 10)
            .map(q => q.trim().replace(/^[-*0-9.]+\s*/, ''))
            .slice(0, questionsToGenerate);

        // 5. INSERCIÓN EN BASE DE DATOS CON ASIGNACIÓN A TARJETA AZUL
        if (newQuestions.length > 0) {
            const itemsToInsert = newQuestions.map(q => ({
                user_id: userId,
                type: 'daily_question_pending',
                content: q,
                // 🔥 ESTA MEJORA HACE QUE APAREZCAN EN EL STOREKEY BLUE (PASIVO)
                store_key: 'blue', 
                source: 'daily_questions_engine',
                title: '❓ Auditoría de Perfilado',
                created_at: new Date().toISOString()
            }));

            const { error: insertError } = await supabaseAdmin
                .from('brain_items')
                .insert(itemsToInsert);

            if (insertError) throw insertError;
        }

        const finalStack = [...(pendingItems?.map(i => i.content) || []), ...newQuestions];

        return NextResponse.json({ 
            questions: finalStack, 
            questionsLeft: finalStack.length,
            cooldown: false 
        });

    } catch (error: any) {
        console.error('❌ Error en Auditoría Stackable:', error);
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}