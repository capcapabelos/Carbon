import { NextResponse, NextRequest } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import OpenAI from 'openai';

const MIN_CONTEXT_ITEMS = 15; 
const COOLDOWN_HOURS = 18; 

const openai = new OpenAI();

export async function GET(req: NextRequest) {
    try {
        const userId = req.nextUrl.searchParams.get('userId');
        if (!userId) return NextResponse.json({ error: 'User ID is required' }, { status: 400 });

        // 1. BLOQUEO ESTRICTO: Buscar la última idea (sea pendiente o completada)
        const { data: lastIdea } = await supabaseAdmin
            .from('brain_items')
            .select('created_at, content, type')
            .eq('user_id', userId)
            .ilike('type', '%proactive%') // Detecta 'proactive_idea_pending' y 'proactive_idea_done'
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();

        if (lastIdea) {
            const lastCreation = new Date(lastIdea.created_at).getTime();
            const now = new Date().getTime();
            const hoursSince = (now - lastCreation) / (1000 * 60 * 60);

            if (hoursSince < COOLDOWN_HOURS) {
                console.log(`⏳ COOLDOWN ACTIVO: Faltan ${(COOLDOWN_HOURS - hoursSince).toFixed(1)}h`);
                
                // Si la idea sigue pendiente, la devolvemos. Si ya se procesó, enviamos vacío.
                const isPending = lastIdea.type.includes('pending');
                return NextResponse.json({ 
                    ideas: isPending ? [lastIdea.content] : [], 
                    ideasLeft: isPending ? 1 : 0, 
                    cooldown: true 
                });
            }
        }

        // 2. CONTEO DE CONTEXTO
        const { data: realContext, error: contextError } = await supabaseAdmin
            .from('brain_items')
            .select('content')
            .eq('user_id', userId)
            .not('source', 'ilike', '%_pending%');

        if (contextError) throw contextError;
        const contextCount = realContext?.length || 0;

        if (contextCount < MIN_CONTEXT_ITEMS) {
            return NextResponse.json({ ideas: [], ideasLeft: 0, currentContext: contextCount, cooldown: false });
        }

        // 3. RECUPERAR HISTORIAL PARA EVITAR REPETICIONES
        const { data: pastInsights } = await supabaseAdmin
            .from('brain_items')
            .select('content')
            .eq('user_id', userId)
            .ilike('type', '%proactive%')
            .order('created_at', { ascending: false })
            .limit(10);

        const historialIdeas = pastInsights?.map(i => i.content).join(' | ') || "Ninguna.";
        const knowledgeBase = realContext?.map((i, idx) => `[DATO #${idx + 1}]: ${i.content}`).join('\n');

        // 4. GENERACIÓN CON OPENAI
        const prompt = `Misión: Eres un Estratega de Negocios de Élite. 
        Contexto del usuario: ${knowledgeBase}
        HISTORIAL (PROHIBIDO REPETIR O PARAFRASEAR): "${historialIdeas}"
        Genera un insight disruptivo NUEVO (máximo 20 palabras). Si no hay nada nuevo, responde: SILENCIO.`;

        const response = await openai.chat.completions.create({
            model: 'gpt-4o',
            messages: [
                { role: 'system', content: "Eres un mentor disruptivo. No te repitas jamás." },
                { role: 'user', content: prompt }
            ],
            temperature: 0.8, 
        });

        const rawOutput = response.choices[0].message.content?.trim() || "";

        if (rawOutput.includes("SILENCIO") || rawOutput.length < 5) {
            return NextResponse.json({ ideas: [], ideasLeft: 0, cooldown: false });
        }

        // 5. GUARDAR Y FINALIZAR
        await supabaseAdmin.from('brain_items').insert([{
            user_id: userId,
            type: 'proactive_idea_pending',
            content: rawOutput,
            source: 'proactive_idea_pending',
            title: '⚡ Evolución Estratégica',
            created_at: new Date().toISOString()
        }]);

        return NextResponse.json({ ideas: [rawOutput], ideasLeft: 1, cooldown: false });

    } catch (error: any) {
        console.error('❌ Error:', error);
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}