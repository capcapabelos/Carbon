/**
 * Orchestrator Service (The Brain 2.2 - Smart Learning Edition)
 * Enfoque: Arquitectura de Ejecución Asíncrona & Inyección de Contexto Aprendido.
 * Mejoras: Schema Hardening, Greedy Batching & Normalización de Claves (IA Fault Tolerance).
 */

import { GoogleGenerativeAI } from "@google/generative-ai";
import supabaseAdmin from '@/lib/db/client';
import { allAvailableTools, Tool } from '@/lib/ai/tools/availableTools'; 
import { workerLogger } from '@/lib/logger';

// Configuración de Gemini 2.0 Flash
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');
const model = genAI.getGenerativeModel({ 
    model: "gemini-2.0-flash",
    generationConfig: {
        responseMimeType: "application/json",
        temperature: 0.1, 
    }
});

// Mapa de sinónimos para rescatar parámetros si la IA alucina con los nombres
const UNIVERSAL_KEY_MAP: Record<string, string[]> = {
    summary: ['title', 'subject', 'asunto', 'resumen', 'name', 'event_title'],
    start_time: ['date', 'time', 'start', 'fecha_inicio', 'startTime', 'start_date'],
    end_time: ['end', 'fecha_fin', 'duration', 'endTime', 'end_date'],
    text: ['message', 'body', 'content', 'mensaje', 'text_content', 'description'],
    channel: ['channelId', 'canal', 'destination', 'slack_channel'],
    filename: ['file_name', 'name', 'archivo'],
    content_base64: ['file_content', 'data', 'base64', 'content', 'file'],
    productId: ['product_id', 'id_producto', 'id'],
    query: ['busqueda', 'search', 'q', 'term'],
    to: ['email', 'recipient', 'destinatario', 'para']
};

/**
 * Catálogo enriquecido para que la IA conozca los parámetros exactos
 */
function getToolCatalogForPrompt(): any[] {
    return allAvailableTools.map(t => ({
        technical_action: t.function.name,
        description: t.function.description,
        category: t.function.category,
        parameters: Object.keys(t.function.parameters.properties).map(key => ({
            name: key,
            type: t.function.parameters.properties[key].type,
            description: t.function.parameters.properties[key].description,
            required: t.function.parameters.required?.includes(key) || false
        }))
    }));
}

/**
 * Reporte de calidad del workflow generado
 */
function logQualityMetrics(workflowTitle: string, steps: any[], signals: any[]) {
    const totalParams = steps.reduce((acc, step) => acc + Object.keys(step.params || {}).length, 0);
    const missingParams = steps.reduce((acc, step) => acc + (step.missing_params?.length || 0), 0);
    const efficiencyScore = totalParams > 0 ? ((totalParams - missingParams) / totalParams) * 100 : 0;
    
    workerLogger.info({
        workflow: workflowTitle,
        efficiency_score: `${efficiencyScore.toFixed(2)}%`,
        resolved: totalParams - missingParams,
        missing: missingParams,
        signals_consumed: signals.length
    }, `📊 [QUALITY REPORT] Workflow "${workflowTitle}" generado.`);
}

/**
 * NORMALIZACIÓN Y VALIDACIÓN QUIRÚRGICA
 * Se encarga de que los "manual_task_fallback" solo ocurran cuando sea estrictamente necesario.
 */
function hydrateAndValidateSteps(generatedSteps: any[], learnedContext: any[]) {
    if (!Array.isArray(generatedSteps)) return [];

    return generatedSteps.map(step => {
        // 1. NORMALIZACIÓN DE CLAVE DE ACCIÓN (Tolerancia a fallos de la IA)
        const rawActionName = step.technical_action || step.tool || step.tool_name || step.function || step.name;
        
        // 2. NORMALIZACIÓN DE TÍTULO PARA EL FRONTEND
        const displayTitle = step.display_title || step.action || step.task || step.title || "Acción Requerida";

        const toolDef = allAvailableTools.find(t => t.function.name === rawActionName);
        
        // FALLBACK: Si no existe la herramienta o la IA puso "null"
        if (!toolDef) {
            workerLogger.warn({ rawAction: rawActionName }, '⚠️ Fallback manual activado para el paso.');
            return {
                ...step,
                status: 'incomplete',
                technical_action: 'manual_task_fallback',
                display_title: displayTitle,
                missing_params: [{
                    key: "manual_validation",
                    label: "ACCIÓN MANUAL",
                    type: "string",
                    description: `IA sugirió '${rawActionName || 'null'}' pero no hay herramienta técnica vinculada.`
                }]
            };
        }

        // 3. SANITIZACIÓN DE PARÁMETROS (Resolución de sinónimos)
        const toolProperties = toolDef.function.parameters.properties;
        const requiredFields = toolDef.function.parameters.required || [];
        const rawParams = step.params || step.parameters || {}; 
        const sanitizedParams: any = {};

        Object.keys(toolProperties).forEach(officialKey => {
            let aiValue = rawParams[officialKey];

            // Si la clave no coincide, buscar en el mapa universal de sinónimos
            if (aiValue === undefined) {
                const aliases = UNIVERSAL_KEY_MAP[officialKey] || [];
                const foundAlias = aliases.find(alias => rawParams[alias] !== undefined);
                if (foundAlias) aiValue = rawParams[foundAlias];
            }

            const isPlaceholder = typeof aiValue === 'string' && (aiValue.includes('{{') || aiValue.includes('['));

            if (aiValue !== undefined && !isPlaceholder && aiValue !== null && aiValue !== "") {
                sanitizedParams[officialKey] = aiValue;
            } else {
                // Recuperación de Memoria (User Smart Context)
                const learnedValue = learnedContext.find(c => 
                    c.technical_action === toolDef.function.name && 
                    c.param_key === officialKey
                )?.last_value;

                if (learnedValue) sanitizedParams[officialKey] = learnedValue;
            }
        });

        // 4. VERIFICACIÓN DE REQUISITOS
        const missingParams: any[] = [];
        requiredFields.forEach((field: string) => {
            const value = sanitizedParams[field];
            const isMissing = value === undefined || value === null || value === "" || 
                              (typeof value === 'string' && (value.includes("{{") || value.includes("MISSING")));

            if (isMissing) {
                const paramDef = toolProperties[field];
                missingParams.push({
                    key: field,
                    label: field.replace(/_/g, ' ').toUpperCase(),
                    type: paramDef?.type || 'string',
                    description: paramDef?.description || `Parámetro requerido para ${toolDef.function.name}`,
                    enum: paramDef?.enum || null
                });
            }
        });

        return {
            ...step,
            technical_action: toolDef.function.name, // Aseguramos el nombre oficial
            display_title: displayTitle,
            status: missingParams.length > 0 ? 'incomplete' : 'ready',
            missing_params: missingParams,
            params: sanitizedParams 
        };
    });
}

export async function askOrchestrator(userId: string) {
    try {
        workerLogger.info({ userId }, "🛡️ Activando Orquestador (Brain 2.2)...");

        // 1. Extracción de Datos
        const [
            { data: learnedContext },
            { data: pendingSignals },
            { data: historicalContext }
        ] = await Promise.all([
            supabaseAdmin.from('user_smart_context').select('*').eq('user_id', userId),
            supabaseAdmin.from('business_signals')
                .select('*')
                .eq('user_id', userId)
                .eq('status', 'pending')
                .order('created_at', { ascending: false })
                .limit(50),
            supabaseAdmin.from('business_signals')
                .select('category, reason, suggested_action, created_at')
                .eq('user_id', userId)
                .eq('status', 'consumed')
                .gt('created_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())
                .order('created_at', { ascending: false })
                .limit(10)
        ]);

        if (!pendingSignals || pendingSignals.length === 0) return { has_workflow: false };

        // 2. Capa 1: Clasificación y Agrupación Voraz
        const classificationPrompt = `
        ROLE: Expert Workflow Architect.
        TASK: Group PENDING SIGNALS into logical, high-efficiency workflows.
        
        PENDING SIGNALS: ${JSON.stringify(pendingSignals.map(s => ({ id: s.id, reason: s.reason, category: s.category })))}
        RECENT HISTORY (Context): ${JSON.stringify(historicalContext)}

        STRICT RULES:
        1. **Maximize Grouping:** Related signals MUST be in the same workflow.
        2. **Coverage:** Every pending signal MUST be assigned. No signals left behind.
        3. **Logic:** Group by project (e.g., 'Los Pinos'), category (e.g., 'Legal'), or operational urgency.

        OUTPUT JSON: {"groups": [{"name": "Workflow Title", "reasoning": "...", "signal_ids": ["..."]}]}
        `;

        const classificationResult = await model.generateContent({
            contents: [{ role: 'user', parts: [{ text: classificationPrompt }] }],
        });

        const parsed = JSON.parse(classificationResult.response.text() || '{"groups": []}');
        const groups = parsed.groups || [];
        const enrichedToolCatalog = getToolCatalogForPrompt();

        // 3. Capa 2: Generación Detallada de Workflows
        const results = await Promise.all(groups.map(async (group: any) => {
            if (!group?.signal_ids?.length) return null;
            const groupSignals = pendingSignals.filter(s => group.signal_ids.includes(s.id));

            try {
                const designPrompt = `
                ROLE: Automation Engineer.
                TASK: Design an executable workflow for: "${group.name}".
                
                SIGNALS TO PROCESS: ${JSON.stringify(groupSignals)}
                AVAILABLE TOOLS: ${JSON.stringify(enrichedToolCatalog)}

                INSTRUCTIONS:
                - Use 'technical_action' exactly as defined in the catalog.
                - Match parameters precisely.
                - If a required step has no tool, use 'manual_task_fallback'. This is NOT a simple description; it is a tactical advice.
                - Extract ALL relevant data (amounts, names, dates) from signals.

                FORMAT JSON: {
                  "title": "...", "reasoning": "...",
                  "steps": [{
                    "technical_action": "...", 
                    "display_title": "...",
                    "params": {"key": "value"}
                  }]
                }
                `;

                const genResult = await model.generateContent({
                    contents: [{ role: 'user', parts: [{ text: designPrompt }]}],
                });

                const cleanJson = genResult.response.text().replace(/```json/g, '').replace(/```/g, '').trim();
                const wf = JSON.parse(cleanJson || '{}');

                if (wf.title && Array.isArray(wf.steps)) {
                    const validatedSteps = hydrateAndValidateSteps(wf.steps, learnedContext || []);
                    
                    const { data: inserted, error: wfError } = await supabaseAdmin
                        .from('proposed_workflows')
                        .insert({
                            user_id: userId,
                            title: wf.title,
                            reasoning: wf.reasoning,
                            steps: validatedSteps,
                            status: validatedSteps.some(s => s.status === 'incomplete') ? 'needs_configuration' : 'pending',
                            metadata: {
                                origin_signals: group.signal_ids,
                                generated_at: new Date().toISOString()
                            }
                        }).select().single();

                    if (wfError) throw wfError;

                    logQualityMetrics(wf.title, validatedSteps, groupSignals);

                    // Consumir señales procesadas
                    await supabaseAdmin
                        .from('business_signals')
                        .update({ status: 'consumed', processed_at: new Date().toISOString() })
                        .in('id', group.signal_ids);

                    return inserted;
                }
                return null;
            } catch (err) {
                workerLogger.error({ err, group: group.name }, "❌ Error en generación de grupo");
                return null;
            }
        }));

        return { success: true, count: results.filter(w => w !== null).length };

    } catch (error: any) {
        workerLogger.error({ error: error.message }, "❌ CRITICAL: Orchestrator Failure");
        return { has_workflow: false };
    }
}