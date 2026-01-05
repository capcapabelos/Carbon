/**
 * Orchestrator Service (The Brain 2.5 - Critical Mass & Semantic Convergence Edition)
 * Arquitecto de Flujos: Aplica "Pereza Estratégica". Solo actúa ante masa crítica de datos o urgencia real.
 */

import { GoogleGenerativeAI } from "@google/generative-ai";
import supabaseAdmin from '@/lib/db/client';
import { allAvailableTools } from '@/lib/ai/tools/availableTools'; 
import { workerLogger } from '@/lib/logger';

// Configuración de Gemini 2.0 Flash
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');
const model = genAI.getGenerativeModel({ 
    model: "gemini-2.0-flash",
    generationConfig: {
        responseMimeType: "application/json",
        temperature: 0.1, // Determinismo máximo
    }
});

// Mapa de sinónimos para recuperación de parámetros (Fault Tolerance)
const UNIVERSAL_KEY_MAP: Record<string, string[]> = {
    summary: ['title', 'subject', 'asunto', 'resumen', 'name', 'event_title'],
    start_time: ['date', 'time', 'start', 'fecha_inicio', 'startTime', 'start_date'],
    end_time: ['end', 'fecha_fin', 'duration', 'endTime', 'end_date'],
    text: ['message', 'body', 'content', 'mensaje', 'text_content', 'description'],
    channel: ['channelId', 'canal', 'destination', 'slack_channel'],
    productId: ['product_id', 'id_producto', 'id'],
    query: ['busqueda', 'search', 'q', 'term'],
    to: ['email', 'recipient', 'destinatario', 'para'],
    quantity: ['amount', 'cantidad', 'qty', 'count']
};

/**
 * 🛠️ HELPER: Genera el catálogo para el Prompt
 */
function getToolCatalogForPrompt(mode: 'lite' | 'full' = 'full') {
    return allAvailableTools.map(tool => {
        if (mode === 'lite') {
            return {
                name: tool.function.name,
                description: tool.function.description.substring(0, 200) + "..."
            };
        } else {
            return {
                name: tool.function.name,
                description: tool.function.description,
                parameters: tool.function.parameters,
                category: tool.function.category
            };
        }
    });
}

/**
 * Función Principal: El Orquestador
 */
export async function askOrchestrator(userId: string) {
    try {
        workerLogger.info({ userId }, "🛡️ [ORCHESTRATOR] Activando Arquitecto de Flujos...");

        // 1. Recogemos señales pendientes
        const { data: pendingSignals } = await supabaseAdmin.from('business_signals')
            .select('*')
            .eq('user_id', userId)
            .eq('status', 'pending')
            .order('created_at', { ascending: true });

        if (!pendingSignals || pendingSignals.length === 0) {
            workerLogger.info({ userId }, "🛡️ [ORCHESTRATOR] Sin señales pendientes. Hibernando.");
            return { has_workflow: false };
        }

        // 2. Contexto Aprendido
        const { data: learnedContext } = await supabaseAdmin
            .from('user_smart_context')
            .select('*')
            .eq('user_id', userId);

        // 3. 🧠 FASE 1: CLUSTERING Y EVALUACIÓN (Conciencia de Masa Crítica)
        const availableCapabilities = getToolCatalogForPrompt('lite');

        const clusteringPrompt = `
        ROLE: Autonomous Workflow Architect.
        TASK: Analyze the Pending Signal Stack and determine Execution Readiness based on DATA DENSITY.

        SYSTEM CAPABILITIES: 
        ${JSON.stringify(availableCapabilities)}

        INPUT SIGNAL STACK: 
        ${JSON.stringify(pendingSignals.map(s => ({ 
            id: s.id, 
            category: s.category,
            strength: s.signal_strength, 
            payload: s.payload
        })))}

        **DECISION MATRIX (Strict Principles):**

        1. **CRITICAL MASS REQUIREMENT**: 
           - Do NOT authorize a workflow for isolated signals unless they possess 'Critical' urgency (Strength >= 9).
           - **Standard Behavior**: If the stack contains isolated or weak signals (Strength < 8) that do not form a complete narrative -> STATUS: 'INCUBATING'. Wait for more context to converge.
           - **Fragmentation is Failure**: It is better to wait (Incubate) than to create a workflow with missing data.

        2. **SEMANTIC CONVERGENCE**:
           - Identify signals that belong to the same narrative (e.g., multiple emails regarding the same project, order, or client). Group them into a single 'MATURE' cluster.
           - Merge intent: 3 small signals about "Cement" are worth more than 1 isolated signal.

        3. **NOISE SUPPRESSION**:
           - Signals classified as 'INFORMATION' (e.g., marketing, newsletters, "Free Trials", system updates) WITHOUT an explicit transactional request must be marked as 'OBSOLETE'. 
           - Do not incubate noise. Discard it.

        OUTPUT SCHEMA (JSON):
        {
            "clusters": [
                {
                    "status": "MATURE" | "INCUBATING" | "OBSOLETE",
                    "workflow_title": "Professional Title (only for MATURE)",
                    "reasoning": "Justification based on data density and tool availability.",
                    "consumed_signal_ids": ["uuid..."], // IDs to process or discard
                    "pending_signal_ids": ["uuid..."]   // IDs to keep waiting (Incubating)
                }
            ]
        }
        `;

        const clusterResult = await model.generateContent({
            contents: [{ role: 'user', parts: [{ text: clusteringPrompt }] }],
        });

        const result = JSON.parse(clusterResult.response.text() || '{"clusters": []}');
        const clusters = result.clusters || [];
        
        let workflowsCreated = 0;

        // 4. PROCESAMIENTO DE DECISIONES
        for (const cluster of clusters) {
            
            // A. LIMPIEZA (Ruido confirmado)
            if (cluster.status === 'OBSOLETE' && cluster.consumed_signal_ids?.length) {
                await supabaseAdmin.from('business_signals')
                    .update({ status: 'ignored', metadata: { discard_reason: cluster.reasoning } })
                    .in('id', cluster.consumed_signal_ids);
                workerLogger.info({ count: cluster.consumed_signal_ids.length }, `🗑️ [ORCHESTRATOR] Pruned Noise: ${cluster.reasoning}`);
            }

            // B. INCUBACIÓN (Falta de Masa Crítica)
            else if (cluster.status === 'INCUBATING') {
                // No tocamos la DB. Las señales siguen en 'pending' para la próxima ejecución.
                workerLogger.info({ 
                    reason: cluster.reasoning, 
                    count: cluster.pending_signal_ids?.length 
                }, `zzz [ORCHESTRATOR] Masa crítica insuficiente. Hibernando señales.`);
            }

            // C. EJECUCIÓN (Workflow Maduro)
            else if (cluster.status === 'MATURE' && cluster.consumed_signal_ids?.length) {
                workerLogger.info(`🚀 [ORCHESTRATOR] Mature Workflow: ${cluster.workflow_title}`);
                
                const groupSignals = pendingSignals.filter(s => cluster.consumed_signal_ids.includes(s.id));
                
                const workflow = await generateWorkflowSteps(
                    userId, 
                    cluster.workflow_title, 
                    cluster.reasoning, 
                    groupSignals, 
                    learnedContext || []
                );
                
                if (workflow) {
                    await supabaseAdmin.from('business_signals')
                        .update({ status: 'consumed', processed_at: new Date().toISOString() })
                        .in('id', cluster.consumed_signal_ids);
                    workflowsCreated++;
                }
            }
        }

        return { success: true, workflowsCreated };

    } catch (error: any) {
        workerLogger.error({ error: error.message }, "❌ CRITICAL: Orchestrator Failure");
        return { has_workflow: false };
    }
}

/**
 * 🏗️ FASE 2: INGENIERÍA DE PASOS (Detallada y Realista)
 */
async function generateWorkflowSteps(
    userId: string, 
    title: string, 
    reasoning: string, 
    signals: any[], 
    learnedContext: any[]
) {
    const enrichedToolCatalog = getToolCatalogForPrompt('full');

    const designPrompt = `
    ROLE: Automation Engineer.
    TASK: Design executable steps for MATURE workflow: "${title}".
    
    CONTEXT (Signals): ${JSON.stringify(signals.map(s => s.payload))}
    AVAILABLE TOOLS: ${JSON.stringify(enrichedToolCatalog)}
    
    **PROTOCOL FOR MISSING TOOLS (Critical):**
    If the workflow intent requires an action (e.g., "Create Purchase Order", "Update ERP") but NO specific tool exists in the catalog:
    1. **PROHIBITION**: Do NOT invent tool names. Do NOT create steps with tools that are not in the list.
    2. **COMMUNICATION FALLBACK**: Instead of defaulting to 'manual_task_fallback', use a general communication tool (e.g., 'sendGmailEmail', 'sendSlackMessage') to perform the intent via human communication.
       - *Logic*: "I cannot create an order in the DB, but I can email the supplier with the order details."
    3. Use 'manual_task_fallback' ONLY if no communication channel is viable or if physical action is required.
    
    OUTPUT JSON: { 
      "steps": [{
        "technical_action": "tool_name", 
        "display_title": "Action Title",
        "params": { "key": "value" }
      }] 
    }
    `;

    try {
        const genResult = await model.generateContent({ contents: [{ role: 'user', parts: [{ text: designPrompt }] }] });
        const cleanJson = genResult.response.text().replace(/```json/g, '').replace(/```/g, '').trim();
        const wf = JSON.parse(cleanJson || '{}');

        if (!Array.isArray(wf.steps)) return null;

        const validatedSteps = hydrateAndValidateSteps(wf.steps, learnedContext);

        const { data } = await supabaseAdmin.from('proposed_workflows').insert({
            user_id: userId,
            title: title,
            reasoning: reasoning,
            steps: validatedSteps,
            status: validatedSteps.some((s: any) => s.status === 'incomplete') ? 'needs_configuration' : 'pending',
            metadata: { origin_signals: signals.map(s => s.id) }
        }).select().single();

        return data;

    } catch (error) {
        workerLogger.error({ error }, "❌ Error generating workflow steps");
        return null;
    }
}

/**
 * 💧 HIDRATACIÓN Y VALIDACIÓN (Sanitización)
 */
function hydrateAndValidateSteps(generatedSteps: any[], learnedContext: any[]) {
    return generatedSteps.map(step => {
        const rawActionName = step.technical_action || step.tool;
        const toolDef = allAvailableTools.find(t => t.function.name === rawActionName);
        const displayTitle = step.display_title || "Acción del Sistema";

        // Fallback si la herramienta no existe (Safety Net)
        if (!toolDef) {
            return {
                ...step,
                status: 'incomplete',
                technical_action: 'manual_task_fallback',
                display_title: displayTitle,
                missing_params: [{ key: "manual_validation", label: "ACCIÓN MANUAL", type: "string", description: `Herramienta '${rawActionName}' no encontrada.` }]
            };
        }

        const sanitizedParams: any = {};
        const requiredFields = toolDef.function.parameters.required || [];
        const missingParams: any[] = [];

        Object.keys(toolDef.function.parameters.properties).forEach(key => {
            let val = step.params?.[key];
            
            // 1. Buscar en sinónimos
            if (val === undefined) {
                const aliases = UNIVERSAL_KEY_MAP[key] || [];
                const found = aliases.find(a => step.params?.[a] !== undefined);
                if (found) val = step.params[found];
            }

            // 2. Buscar en memoria aprendida
            if (val === undefined) {
                val = learnedContext.find(c => c.technical_action === rawActionName && c.param_key === key)?.last_value;
            }

            if (val !== undefined && val !== null) sanitizedParams[key] = val;
        });

        // 3. Verificación estricta de requeridos
        requiredFields.forEach((field: string) => {
            if (!sanitizedParams[field]) {
                 missingParams.push({ key: field, label: field, type: "string", description: "Requerido" });
            }
        });

        return {
            technical_action: toolDef.function.name,
            display_title: displayTitle,
            params: sanitizedParams,
            status: missingParams.length > 0 ? 'incomplete' : 'ready',
            missing_params: missingParams
        };
    });
}