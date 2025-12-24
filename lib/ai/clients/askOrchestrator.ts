import OpenAI from 'openai';
import supabaseAdmin from '@/lib/db/client';
import { allAvailableTools } from '@/lib/ai/tools/availableTools';
import { workerLogger } from '@/lib/logger';

const openai = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY,
});

const MAX_WORKFLOWS_PER_USER = 15;

export async function askOrchestrator(userId: string) {
    try {
        workerLogger.info({ userId }, "🛡️ Iniciando Orquestador de Fragmentación Lógica...");

        // 1. OBTENER CONTEXTO Y SEÑALES
        // Nota: userId aquí es el string "user_2wb9..."
        const { data: profile } = await supabaseAdmin.from('business_profiles_summary').select('*').eq('user_id', userId).single();
        const { data: existingWorkflows } = await supabaseAdmin.from('proposed_workflows').select('id, metadata').eq('user_id', userId);
        
        const signalIdsAlreadyProcessed = new Set(existingWorkflows?.flatMap(w => w.metadata?.origin_signals || []) || []);
        const { data: allSignals } = await supabaseAdmin.from('business_signals').select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(20);
        
        const freshSignals = allSignals?.filter(s => !signalIdsAlreadyProcessed.has(s.id)) || [];

        if (freshSignals.length === 0) {
            workerLogger.info({ userId }, "💤 No hay señales nuevas para procesar.");
            return { has_workflow: false };
        }

        // --- CAPA 1: EL CLASIFICADOR ---
        const classificationResponse = await openai.chat.completions.create({
            model: "gpt-4o",
            messages: [
                { 
                    role: "system", 
                    content: "Eres un clasificador de tareas. Tu único trabajo es agrupar señales relacionadas. Responde JSON: { \"groups\": [ { \"mission_name\": \"\", \"signal_ids\": [] } ] }" 
                },
                { 
                    role: "user", 
                    content: `Señales a clasificar: ${JSON.stringify(freshSignals.map(s => ({ id: s.id, resumen: s.reason })))}` 
                }
            ],
            response_format: { type: "json_object" }
        });

        const groups = JSON.parse(classificationResponse.choices[0].message.content || '{"groups": []}').groups;
        workerLogger.info({ userId, totalGroups: groups.length }, "📂 Señales fragmentadas en grupos lógicos.");

        const toolCatalog = allAvailableTools.map(t => ({ name: t.function.name, description: t.function.description }));
        const workflowsToPersist = [];

        // --- CAPA 2: GENERACIÓN INDEPENDIENTE ---
        for (const group of groups) {
            const groupSignals = freshSignals.filter(s => group.signal_ids.includes(s.id));
            if (groupSignals.length === 0) continue;

            workerLogger.info({ group: group.mission_name }, "🧠 Generando workflow atómico...");

            const genResponse = await openai.chat.completions.create({
                model: "gpt-4o",
                messages: [
                    { 
                        role: "system", 
                        content: "Crea UN SOLO workflow corto (máximo 3 pasos). Responde JSON: { \"title\": \"\", \"reasoning\": \"\", \"steps\": [] }" 
                    },
                    { 
                        role: "user", 
                        content: `CONTEXTO: ${profile?.core_identity}\nSEÑALES: ${JSON.stringify(groupSignals)}\nTOOLS: ${JSON.stringify(toolCatalog)}` 
                    }
                ],
                response_format: { type: "json_object" }
            });

            const wf = JSON.parse(genResponse.choices[0].message.content || '{}');

            if (wf.title) {
                workflowsToPersist.push({
                    user_id: userId, // Ahora enviamos el string "user_2wb9..." directamente a la columna TEXT
                    title: wf.title,
                    reasoning: wf.reasoning,
                    steps: wf.steps,
                    status: 'pending',
                    metadata: { 
                        origin_signals: group.signal_ids,
                        generated_at: new Date().toISOString()
                    }
                });
            }
        }

        // 3. PERSISTENCIA MULTI-ROW
        if (workflowsToPersist.length > 0) {
            if (existingWorkflows && (existingWorkflows.length + workflowsToPersist.length) > MAX_WORKFLOWS_PER_USER) {
                const toDelete = (existingWorkflows.length + workflowsToPersist.length) - MAX_WORKFLOWS_PER_USER;
                const idsToDelete = existingWorkflows.slice(0, toDelete).map(w => w.id);
                await supabaseAdmin.from('proposed_workflows').delete().in('id', idsToDelete);
            }

            const { data: inserted, error } = await supabaseAdmin
                .from('proposed_workflows')
                .insert(workflowsToPersist)
                .select();

            if (error) throw error;

            workerLogger.info({ userId, rowsCreated: inserted.length }, "✅ Éxito: Se han creado múltiples filas independientes.");
            return { success: true, count: inserted.length };
        }

        return { has_workflow: false };

    } catch (error: any) {
        workerLogger.error({ error: error.message, userId }, "❌ Error en Orquestador");
        return { has_workflow: false, error: error.message };
    }
}