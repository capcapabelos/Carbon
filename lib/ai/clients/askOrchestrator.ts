import { GoogleGenerativeAI } from "@google/generative-ai";
import supabaseAdmin from '@/lib/db/client';
import { allAvailableTools } from '@/lib/ai/tools/availableTools';
import { workerLogger } from '@/lib/logger';

const BATCH_THRESHOLD = 5;
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');

const model = genAI.getGenerativeModel({
    model: "gemini-2.0-flash",
    generationConfig: {
        responseMimeType: "application/json",
        temperature: 0.1 // Bajamos ligeramente para mayor consistencia en JSON
    }
});

export async function askOrchestrator(userId: string) {
    try {
        // 1. Contexto de Negocio
        const { data: profile } = await supabaseAdmin
             .from('business_profiles_summary')
             .select('core_identity, active_context')
             .eq('user_id', userId)
             .single();
        
        const userContext = `USER ROLE: ${profile?.core_identity || 'General Manager'}\nCURRENT FOCUS: ${profile?.active_context || 'Efficiency'}`;

        // 2. Selección de Señales (Priorizamos por fuerza de señal)
        const { data: pendingSignals, count, error: fetchError } = await supabaseAdmin.from('business_signals')
            .select('*', { count: 'exact' })
            .eq('user_id', userId)
            .eq('status', 'pending')
            .order('signal_strength', { ascending: false });

        if (fetchError || !pendingSignals || (count || 0) < BATCH_THRESHOLD) {
            return { has_workflow: false };
        }

        workerLogger.info({ userId, count }, "🛡️ [ORCHESTRATOR] Analizando patrones estratégicos...");

        // 3. Prompt de Clustering (CSO Mode)
        const clusteringPrompt = `
SYSTEM ROLE: Chief Strategy Officer (CSO) & Pattern Recognition Engine.
CONTEXT: ${userContext}

INPUT DATA: 
A chaotic stream of ${count} business signals/events.
${JSON.stringify(pendingSignals.map(s => ({ 
    id: s.id, 
    created: s.created_at, 
    category: s.category, 
    strength: s.signal_strength, 
    content: s.payload 
})))}

OBJECTIVE:
Do NOT simply list tasks. You must synthesize these signals into ONE or TWO cohesive high-level workflows based on HIDDEN PATTERNS.

ANALYSIS PROTOCOL (Mental Steps):
1. **Time & Sequence:** Are there related events happening in sequence?
2. **Semantic Gravity:** Do multiple signals point to the same Project, Client, or Problem? Group them aggressively.
3. **Noise Filtering:** If a signal does not fit the main narrative patterns, MARK IT AS 'ORPHAN'. Do not force it into a workflow.

CLUSTERING RULES:
- **AGGRESSIVE MERGING:** If Signal A is "Email from John" and Signal B is "File shared by John", that is ONE workflow: "Manage John's Interaction".
- **IGNORE TRIVIALITY:** If a signal is weak (strength < 5) and isolated, mark as 'ORPHAN'.
- **MAX CLUSTERS:** Produce maximum 2 clusters. We prefer ONE strong workflow over 5 weak ones.

OUTPUT SCHEMA (JSON):
{
    "analysis_summary": "Brief text explaining the discovered pattern (e.g., 'Detected a surge in client complaints regarding Project Alpha').",
    "clusters": [{
        "status": "MATURE",
        "priority": 1-5,
        "workflow_title": "Strategic Title (Action + Context)",
        "strategic_intent": "Why is this workflow necessary? What is the business value?",
        "consumed_signal_ids": ["uuid", "uuid"]
    }],
    "orphaned_signal_ids": ["uuid"] // Signals to leave for next batch
}
`;

        const clusterResult = await model.generateContent(clusteringPrompt);
        const clusterResponse = JSON.parse(clusterResult.response.text());

        for (const cluster of clusterResponse.clusters) {
            if (cluster.status === 'MATURE') {
                const signalsForWf = pendingSignals.filter(s => cluster.consumed_signal_ids.includes(s.id));
                await createWorkflow(userId, cluster, signalsForWf, userContext);
            }
        }

        // Opcional: Podrías marcar los orphans como 'ignored' si tienen baja fuerza
        return { success: true };

    } catch (error: any) {
        workerLogger.error({ error: error.message }, "❌ Orchestrator Failure");
        return { success: false };
    }
}

async function createWorkflow(userId: string, cluster: any, signals: any[], userContext: string) {
    try {
        // 4. Prompt de Diseño (Architect Mode - Sobriedad de Herramientas)
         const designPrompt = `
SYSTEM ROLE: Senior Operations Architect.
PHILOSOPHY: "Minimum Effective Action". 
USER CONTEXT: ${userContext}

GOAL: Resolve the workflow "${cluster.workflow_title}" using available tools.
STRATEGIC INTENT: ${cluster.strategic_intent}
EVIDENCE (SIGNALS): ${JSON.stringify(signals.map(s => s.payload))}

AVAILABLE TOOLS: 
${JSON.stringify(allAvailableTools.map(t => ({ 
    name: t.function.name, 
    description: t.function.description,
    parameters: t.function.parameters 
})))}

STRICT TOOL USAGE RULES (READ CAREFULLY):
1. **NO BUSY WORK:** Do not use a tool just because a keyword matches.
2. **VALUE ADD:** Every step must transform data or advance the state of the business.
4. **PATTERN EXPLOITATION:** Use data from MULTIPLE signals to fill the arguments of a SINGLE tool. 
5. **CREATIVITY:** If no tool fits perfectly, can you combine tools? Or is it better to just generate a summary report?

OUTPUT SCHEMA (JSON):
{
    "confidence_score": 1-10,
    "steps": [
        { 
            "tool": "tool_name", 
            "args": { "param": "value" }, 
            "thought_process": "Why implies strictly necessary value? Why is this not noise?",
            "patter_utilization": "How does this step utilize the combination of signals?"
        }
    ]
}
`;
        const result = await model.generateContent(designPrompt);
        const stepsData = JSON.parse(result.response.text());

        if (!stepsData.steps || stepsData.steps.length === 0) return;

        // 5. Inserción Atómica (Workflow + Links)
        const { data: wf, error: wfError } = await supabaseAdmin
            .from('proposed_workflows')
            .insert({
                user_id: userId,
                title: cluster.workflow_title,
                reasoning: cluster.strategic_intent, // Columna de texto
                steps: stepsData.steps,
                strategic_priority: cluster.priority,
                status: 'needs_configuration',
                metadata: { logic_version: '3.0-flash', signals_count: signals.length }
            })
            .select()
            .single();

        if (wfError) throw wfError;

        // 6. Crear Vínculos en la Tabla Puente (workflow_signal_links)
        const links = signals.map(s => ({
            workflow_id: wf.id,
            signal_id: s.id
        }));
        
        const { error: linkError } = await supabaseAdmin.from('workflow_signal_links').insert(links);
        if (linkError) workerLogger.error({ linkError }, "⚠️ Error vinculando señales");

        // 7. Marcar Señales como Consumidas
        await supabaseAdmin.from('business_signals')
            .update({ status: 'consumed', processed_at: new Date().toISOString() })
            .in('id', signals.map(s => s.id));

        workerLogger.info({ id: wf.id }, "✅ Workflow y vínculos persistidos.");

    } catch (error: any) {
        workerLogger.error({ error: error.message }, "❌ Error en createWorkflow");
    }
}