import { GoogleGenerativeAI } from "@google/generative-ai";
import supabaseAdmin from '@/lib/db/client';
import { allAvailableTools } from '@/lib/ai/tools/availableTools';
import { workerLogger } from '@/lib/logger';

const BATCH_THRESHOLD = 5;
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');

// Configuración del modelo con esquema de respuesta forzado
const model = genAI.getGenerativeModel({
    model: "gemini-2.0-flash",
    generationConfig: {
        responseMimeType: "application/json",
        temperature: 0.1
    }
});

/**
 * Función principal que orquesta la lógica de señales
 */
export async function askOrchestrator(userId: string) {
    try {
        // 1. Verificación de Seguridad de Masa Crítica
        const { data: pendingSignals, count, error: fetchError } = await supabaseAdmin.from('business_signals')
            .select('*', { count: 'exact' })
            .eq('user_id', userId)
            .eq('status', 'pending')
            .order('created_at', { ascending: true });

        if (fetchError) {
            workerLogger.error({ fetchError }, "❌ Error consultando señales pendientes");
            return { success: false };
        }

        if (!pendingSignals || (count || 0) < BATCH_THRESHOLD) {
            workerLogger.info({ userId, count }, "🛡️ [ORCHESTRATOR] Abortando: No se ha alcanzado la masa crítica de 5.");
            return { has_workflow: false };
        }

        workerLogger.info({ userId }, "🛡️ [ORCHESTRATOR] Procesando cluster de señales...");

        // 2. Prompt de Clustering Absoluto
        const clusteringPrompt = `
ROLE: Autonomous Business Workflow Architect.
TASK: Analyze the current Signal Stack and group them into logical, high-value workflows.

INPUT SIGNALS: ${JSON.stringify(pendingSignals.map(s => ({ id: s.id, payload: s.payload, strength: s.signal_strength })))}
CAPABILITIES: ${JSON.stringify(allAvailableTools.map(t => ({ name: t.function.name, desc: t.function.description })))}

DIRECTIVES:
1. DATA EXPLOITATION: Extract names, project titles, dates, and specific tasks from 'payload'.
2. HUMAN-CENTRIC REASONING:
   - NEVER use technical IDs (UUIDs) in the 'reasoning' field.
   - Write as a professional assistant explaining to a manager WHY these tasks are grouped.
   - Example: "He agrupado estas señales porque ambas detectan una necesidad de organizar el inventario del Proyecto X antes de la fecha límite."
   - Focus on the SEMANTIC connection, not the database ID.
3. CREATIVE SYNERGY: If signals overlap, unify them.

OUTPUT JSON SCHEMA:
{
    "clusters": [{
        "status": "MATURE" | "OBSOLETE",
        "workflow_title": "Actionable Title (e.g., 'Optimización de Logística Real Madrid')",
        "reasoning": "Professional explanation in Spanish, no IDs allowed.",
        "consumed_signal_ids": ["uuid"]
    }]
}
`;

        const clusterResult = await model.generateContent(clusteringPrompt);
        const clusterText = clusterResult.response.text();
       
        let clusters;
        try {
            clusters = JSON.parse(clusterText).clusters;
        } catch (e) {
            workerLogger.error({ clusterText }, "❌ Error parseando JSON de clustering");
            return { success: false };
        }

        for (const cluster of clusters) {
            if (cluster.status === 'MATURE') {
                const signalsForWf = pendingSignals.filter(s => cluster.consumed_signal_ids.includes(s.id));
                // LLAMADA A LA FUNCIÓN DE CREACIÓN
                await createWorkflow(userId, cluster, signalsForWf);
            } else {
                workerLogger.info({ reason: cluster.reasoning }, "⚠️ Señales marcadas como OBSOLETE/IGNORADAS");
                await supabaseAdmin.from('business_signals')
                    .update({ status: 'ignored' })
                    .in('id', cluster.consumed_signal_ids);
            }
        }

        return { success: true };
    } catch (error: any) {
        workerLogger.error({ error: error.message, stack: error.stack }, "❌ Orchestrator Failure");
    }
}

/**
 * Diseña los pasos específicos e inserta en la base de datos
 */
async function createWorkflow(userId: string, cluster: any, signals: any[]) {
    try {
        workerLogger.info({ title: cluster.workflow_title }, "🎨 Diseñando pasos para el workflow...");

        const designPrompt = `
        TASK: Design steps for: ${cluster.workflow_title}.
        REASONING CONTEXT: ${cluster.reasoning}.
        DATA: ${JSON.stringify(signals.map(s => s.payload))}
        TOOLS: ${JSON.stringify(allAvailableTools)}

        OUTPUT JSON SCHEMA:
        {
            "steps": [
                { "tool": "tool_name", "args": { "param": "value" }, "thought": "Why this step" }
            ]
        }
        `;

        const result = await model.generateContent(designPrompt);
        const responseText = result.response.text();
       
        let wfSteps;
        try {
            wfSteps = JSON.parse(responseText).steps;
        } catch (e) {
            workerLogger.error({ responseText }, "❌ Error parseando JSON de pasos (Design Phase)");
            return;
        }

        if (!wfSteps || !Array.isArray(wfSteps)) {
            workerLogger.error({ wfSteps }, "❌ Los pasos generados no son un array válido");
            return;
        }

        // --- INSERCIÓN EN proposed_workflows ---
        const { data: insertedWf, error: insertError } = await supabaseAdmin
            .from('proposed_workflows')
            .insert({
                user_id: userId,
                title: cluster.workflow_title,
                steps: wfSteps, // Asegúrate que esta columna sea JSONB
                status: 'needs_configuration',
                metadata: {
                    signals: signals.map(s => s.id),
                    reasoning: cluster.reasoning
                }
            })
            .select();

        if (insertError) {
            workerLogger.error({
                error: insertError.message,
                code: insertError.code,
                details: insertError.details
            }, "❌ Error de Supabase al insertar Workflow");
            return; // Detenemos el flujo para no consumir señales si no se guardó el WF
        }

        workerLogger.info({ workflowId: insertedWf[0]?.id }, "✅ [DATABASE] Workflow persistido con éxito");

        // --- ACTUALIZACIÓN DE SEÑALES ---
        const { error: updateError } = await supabaseAdmin.from('business_signals')
            .update({
                status: 'consumed',
                processed_at: new Date().toISOString()
            })
            .in('id', signals.map(s => s.id));

        if (updateError) {
            workerLogger.error({ updateError }, "❌ Error marcando señales como CONSUMED");
        } else {
            workerLogger.info("🎯 Señales vinculadas y marcadas como consumidas.");
        }

    } catch (error: any) {
        workerLogger.error({ error: error.message }, "❌ Excepción en createWorkflow");
    }
}