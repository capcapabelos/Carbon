/**
 * Orchestrator Service (The Brain 2.2)
 * Corregido para evitar el error 400 de Schema dinámico en Gemini 2.0
 */

import { GoogleGenerativeAI } from "@google/generative-ai";
import supabaseAdmin from '@/lib/db/client';
import { allAvailableTools } from '@/lib/ai/tools/availableTools';
import { workerLogger } from '@/lib/logger';

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');
const model = genAI.getGenerativeModel({ 
    model: "gemini-2.0-flash"
    // 💡 Quitamos la configuración global restrictiva para permitir objetos dinámicos en 'params'
});

const MAX_WORKFLOWS_PER_USER = 15;

function hydrateAndValidateSteps(generatedSteps: any[]) {
    return generatedSteps.map(step => {
        const toolDef = allAvailableTools.find(t => t.function.name === step.technical_action);
        
        if (!toolDef) {
            return {
                ...step,
                status: 'incomplete',
                technical_action: 'manual_task_fallback',
                missing_params: [{
                    key: "manual_validation",
                    label: "ACCIÓN MANUAL",
                    type: "string",
                    description: `No hay una herramienta exacta para '${step.technical_action}'.`
                }]
            };
        }

        const requiredFields = toolDef.function.parameters.required || [];
        const missingParams: any[] = [];
        const currentParams = step.params || {};

        requiredFields.forEach((field: string) => {
            const value = currentParams[field];
            const isMissing = !value || (typeof value === 'string' && (value.includes("{{") || value.includes("MISSING")));

            if (isMissing) {
                const paramDef = toolDef.function.parameters.properties[field];
                missingParams.push({
                    key: field,
                    label: field.replace(/_/g, ' ').toUpperCase(),
                    type: paramDef?.type || 'string',
                    description: paramDef?.description || `Requerido`,
                    enum: paramDef?.enum || null
                });
            }
        });

        return {
            ...step,
            status: missingParams.length > 0 ? 'incomplete' : 'ready',
            missing_params: missingParams,
            params: currentParams
        };
    });
}

export async function askOrchestrator(userId: string) {
    try {
        workerLogger.info({ userId }, "🛡️ Iniciando Orquestador Gemini 2.0...");

        const { data: profile } = await supabaseAdmin.from('business_profiles_summary').select('*').eq('user_id', userId).single();
        const { data: existingWorkflows } = await supabaseAdmin.from('proposed_workflows').select('id, metadata').eq('user_id', userId);
        
        const signalIdsAlreadyProcessed = new Set(existingWorkflows?.flatMap(w => w.metadata?.origin_signals || []) || []);
        const { data: allSignals } = await supabaseAdmin.from('business_signals').select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(20);
        
        const freshSignals = allSignals?.filter(s => !signalIdsAlreadyProcessed.has(s.id)) || [];

        if (freshSignals.length === 0) return { has_workflow: false };

        // --- CAPA 1: CLASIFICADOR ---
        const classificationResult = await model.generateContent({
            contents: [{ role: 'user', parts: [{ text: `Clasifica estas señales en grupos lógicos. RESPONDE SOLO JSON.\nSeñales: ${JSON.stringify(freshSignals.map(s => ({ id: s.id, resumen: s.reason })))}` }]}],
            generationConfig: { responseMimeType: "application/json" }
        });

        const groups = JSON.parse(classificationResult.response.text() || '{"groups": []}').groups;
        const toolCatalog = allAvailableTools.map(t => ({ name: t.function.name, description: t.function.description }));

        // --- CAPA 2: GENERACIÓN ---
        const workflowPromises = groups.map(async (group: any) => {
            const groupSignals = freshSignals.filter(s => group.signal_ids.includes(s.id));
            if (groupSignals.length === 0) return null;

            try {
                const prompt = `Eres un Arquitecto de Soluciones. Diseña un workflow JSON para estas señales.
                
                REGLA TÉCNICA: El campo 'params' DEBE ser un objeto plano con pares clave-valor.
                
                CATÁLOGO: ${JSON.stringify(toolCatalog)}
                SEÑALES: ${JSON.stringify(groupSignals)}

                FORMATO:
                {
                  "title": "...",
                  "reasoning": "...",
                  "steps": [{
                      "display_title": "...",
                      "human_description": "...",
                      "technical_action": "...",
                      "params": {} 
                  }]
                }`;

                const genResult = await model.generateContent({
                    contents: [{ role: 'user', parts: [{ text: prompt }]}],
                    generationConfig: { 
                        responseMimeType: "application/json"
                        // ❌ Eliminamos cualquier restricción de schema que cause el error 400
                    }
                });

                const wf = JSON.parse(genResult.response.text() || '{}');

                if (wf.title) {
                    const validatedSteps = hydrateAndValidateSteps(wf.steps);
                    const needsConfig = validatedSteps.some(s => s.status === 'incomplete');

                    return {
                        user_id: userId,
                        title: wf.title,
                        reasoning: wf.reasoning,
                        steps: validatedSteps,
                        status: needsConfig ? 'needs_configuration' : 'pending',
                        metadata: {
                            origin_signals: group.signal_ids,
                            generated_at: new Date().toISOString()
                        }
                    };
                }
                return null;
            } catch (error: any) {
                workerLogger.error({ error: error.message }, "❌ Error en generación de workflow.");
                return null;
            }
        });

        const results = await Promise.all(workflowPromises);
        const workflowsToPersist = results.filter(w => w !== null);

        if (workflowsToPersist.length > 0) {
            const { data: inserted, error } = await supabaseAdmin.from('proposed_workflows').insert(workflowsToPersist).select();
            if (error) throw error;
            return { success: true, count: inserted.length };
        }

        return { has_workflow: false };

    } catch (error: any) {
        workerLogger.error({ error: error.message }, "❌ Error crítico");
        return { has_workflow: false };
    }
}