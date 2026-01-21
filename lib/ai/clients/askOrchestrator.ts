/**
 * @fileoverview Ask Orchestrator - Dynamic Tools Version
 * 
 * FILOSOFÍA: El orquestador tiene TODAS las herramientas disponibles.
 * La validación de credenciales ocurre al EJECUTAR, no al diseñar.
 * 
 * Version: 6.1-unrestricted-tools
 */

import Anthropic from '@anthropic-ai/sdk';
import supabaseAdmin from '@/lib/db/client';
import { workerLogger } from '@/lib/logger';
import { normalizeStep, cleanParams } from '@/lib/workflows/dataChaining';
import { ToolRepository, type ToolDefinition } from '@/lib/ai/tools';

// ============================================================================
// CONFIGURATION
// ============================================================================

const BATCH_THRESHOLD = 5;
const anthropic = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY || '',
});

// Singleton del repositorio
let toolRepository: ToolRepository | null = null;

function getToolRepository(): ToolRepository {
  if (!toolRepository) {
    toolRepository = new ToolRepository(supabaseAdmin);
  }
  return toolRepository;
}

// ============================================================================
// TOOL LOADING (SIN FILTRO POR USUARIO)
// ============================================================================

/**
 * Carga TODAS las herramientas activas de la base de datos.
 * NO filtra por integraciones del usuario.
 * La validación de credenciales ocurre al ejecutar, no al diseñar.
 */
async function loadAllAvailableTools(): Promise<ToolDefinition[]> {
  const repo = getToolRepository();
  return repo.getActiveToolDefinitions();
}

/**
 * Formato simplificado para el prompt del LLM
 */
function formatToolsForPrompt(tools: ToolDefinition[]): Array<{ 
  name: string; 
  description: string; 
  parameters: unknown 
}> {
  return tools.map(t => ({
    name: t.name,
    description: t.description,
    parameters: t.parametersSchema,
  }));
}

// ============================================================================
// MAIN ORCHESTRATOR FUNCTION
// ============================================================================

export async function askOrchestrator(userId: string) {
  try {
    workerLogger.info({ userId }, "🔍 [ORCHESTRATOR] Iniciando orquestador v6.1 (unrestricted tools)...");

    // ========================================================================
    // 1. Contexto de Negocio
    // ========================================================================
    
    const { data: profile, error: profileError } = await supabaseAdmin
      .from('business_profiles_summary')
      .select('core_identity, active_context')
      .eq('user_id', userId)
      .single();
    
    if (profileError) {
      workerLogger.warn({ profileError }, "⚠️ No se pudo obtener perfil, usando defaults");
    }

    const userContext = `USER ROLE: ${profile?.core_identity || 'General Manager'}\nCURRENT FOCUS: ${profile?.active_context || 'Efficiency'}`;

    // ========================================================================
    // 2. Selección de Señales
    // ========================================================================

    const { data: pendingSignals, count, error: fetchError } = await supabaseAdmin
      .from('business_signals')
      .select('*', { count: 'exact' })
      .eq('user_id', userId)
      .eq('status', 'pending')
      .order('signal_strength', { ascending: false });

    workerLogger.info({ 
      userId, 
      count, 
      hasData: !!pendingSignals
    }, "📊 [ORCHESTRATOR] Señales recuperadas");

    if (fetchError) {
      workerLogger.error({ fetchError }, "❌ Error al obtener señales");
      return { success: false, error: fetchError.message };
    }

    if (!pendingSignals || (count || 0) < BATCH_THRESHOLD) {
      workerLogger.info({ count }, "⏸️ No hay suficientes señales para procesar");
      return { has_workflow: false };
    }

    // ========================================================================
    // 3. CARGA DE TODAS LAS HERRAMIENTAS (SIN FILTRO)
    // ========================================================================

    workerLogger.info({ userId }, "🔧 [ORCHESTRATOR] Cargando TODAS las herramientas disponibles...");

    const allTools = await loadAllAvailableTools();
    const toolsForPrompt = formatToolsForPrompt(allTools);

    workerLogger.info({ 
      userId, 
      totalTools: allTools.length,
      categories: [...new Set(allTools.map(t => t.category))],
    }, "✅ [ORCHESTRATOR] Herramientas cargadas (sin restricciones)");

    // ========================================================================
    // 4. Prompt de Clustering
    // ========================================================================

    workerLogger.info({ userId, count }, "🛡️ [ORCHESTRATOR] Analizando patrones estratégicos...");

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

OUTPUT SCHEMA (JSON - MUST BE VALID JSON):
{
  "analysis_summary": "Brief text explaining the discovered pattern",
  "clusters": [{
    "status": "MATURE",
    "priority": 3,
    "workflow_title": "Strategic Title",
    "strategic_intent": "Why is this workflow necessary?",
    "consumed_signal_ids": ["uuid", "uuid"]
  }],
  "orphaned_signal_ids": ["uuid"]
}

CRITICAL: Respond with ONLY raw JSON. Do NOT wrap in markdown code blocks. Do NOT include \`\`\`json or \`\`\`. Just pure JSON starting with { and ending with }.
`;

    workerLogger.info({ userId }, "🤖 [ORCHESTRATOR] Llamando a Claude para clustering...");

    const clusterMessage = await anthropic.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 2048,
      temperature: 0.1,
      messages: [{
        role: 'user',
        content: clusteringPrompt
      }]
    });

    const clusterTextContent = clusterMessage.content.find(block => block.type === 'text');
    const rawText = clusterTextContent?.type === 'text' ? clusterTextContent.text : '{}';
    
    const cleanText = rawText
      .replace(/```json\n?/g, '')
      .replace(/```\n?/g, '')
      .trim();

    let clusterResponse;
    try {
      clusterResponse = JSON.parse(cleanText);
    } catch (parseError: any) {
      workerLogger.error({ 
        parseError: parseError.message, 
        cleanText: cleanText.substring(0, 500)
      }, "❌ Error parseando JSON de clustering");
      return { success: false, error: "JSON inválido en clustering" };
    }

    workerLogger.info({ 
      userId,
      clustersCount: clusterResponse.clusters?.length || 0,
      orphansCount: clusterResponse.orphaned_signal_ids?.length || 0
    }, "🔍 [ORCHESTRATOR] Clusters detectados");

    if (!clusterResponse.clusters || clusterResponse.clusters.length === 0) {
      workerLogger.warn({ userId }, "⚠️ No se generaron clusters MATURE");
      return { success: true, workflows_created: 0 };
    }

    // ========================================================================
    // 5. Creación de Workflows
    // ========================================================================

    let workflowsCreated = 0;
    for (const cluster of clusterResponse.clusters) {
      if (cluster.status === 'MATURE') {
        const signalsForWf = pendingSignals.filter(s => 
          cluster.consumed_signal_ids.includes(s.id)
        );

        workerLogger.info({ 
          userId,
          clusterTitle: cluster.workflow_title,
          signalsCount: signalsForWf.length 
        }, "🔨 [ORCHESTRATOR] Procesando cluster...");

        const created = await createWorkflow(
          userId, 
          cluster, 
          signalsForWf, 
          userContext,
          toolsForPrompt
        );
        if (created) workflowsCreated++;
      }
    }

    workerLogger.info({ 
      userId, 
      workflowsCreated 
    }, "✅ [ORCHESTRATOR] Orquestación completada");

    return { success: true, workflows_created: workflowsCreated };

  } catch (error: any) {
    workerLogger.error({ 
      error: error.message, 
      stack: error.stack 
    }, "❌ [ORCHESTRATOR] Orchestrator Failure");
    return { success: false, error: error.message };
  }
}

// ============================================================================
// CREATE WORKFLOW FUNCTION
// ============================================================================

async function createWorkflow(
  userId: string, 
  cluster: any, 
  signals: any[], 
  userContext: string,
  availableTools: Array<{ name: string; description: string; parameters: unknown }>
): Promise<boolean> {
  try {
    workerLogger.info({ 
      userId,
      clusterTitle: cluster.workflow_title,
      signalsCount: signals.length,
      availableToolsCount: availableTools.length
    }, "🏗️ [ORCHESTRATOR] Iniciando creación de workflow...");

    if (signals.length === 0) {
      workerLogger.warn({ userId }, "⚠️ No hay señales para este cluster");
      return false;
    }

    // ========================================================================
    // PROMPT DE DISEÑO - TODAS LAS HERRAMIENTAS DISPONIBLES
    // ========================================================================

    const designPrompt = `
SYSTEM ROLE: Senior Operations Architect.
PHILOSOPHY: "Minimum Effective Action". 
USER CONTEXT: ${userContext}

GOAL: Resolve the workflow "${cluster.workflow_title}" using available tools.
STRATEGIC INTENT: ${cluster.strategic_intent}
EVIDENCE (SIGNALS): ${JSON.stringify(signals.map(s => s.payload))}

AVAILABLE TOOLS (FULL CATALOG - use any that fits the task):
${JSON.stringify(availableTools, null, 2)}

IMPORTANT NOTES:
- You have access to the COMPLETE tool catalog
- Use whichever tools best solve the problem
- The user will configure credentials later if needed
- Don't worry about whether the user has connected these services yet

STRATEGIC THINKING RULES:
1. **NO BUSY WORK:** Do not use a tool just because a keyword matches. Every step must have clear business value.
2. **VALUE ADD:** Every step must transform data or advance the state of the business.
3. **PATTERN EXPLOITATION:** Use data from MULTIPLE signals to fill the arguments of a SINGLE tool when possible.
4. **CREATIVITY:** If no tool fits perfectly, can you combine tools or use them in unconventional ways?
5. **MISSING PARAMETERS:** If a required parameter cannot be inferred from the signals, use the placeholder "{{REQUIRES_INPUT}}" so the user can fill it later.

OUTPUT SCHEMA REQUIREMENTS:

You must return a JSON object with this structure:
- "confidence_score": A number from 1-10 indicating how confident you are this workflow solves the problem
- "steps": An array of step objects

Each step object MUST have these 4 fields:
- "technical_action": The exact name of the tool from the available tools list (case-sensitive, must match exactly)
- "params": An object containing the parameters for that tool (use the parameter names defined in the tool's parameters)
- "display_title": A short human-readable title for this step (e.g. what it does in 3-5 words)
- "human_description": A brief explanation of what this step accomplishes and why it's necessary

CRITICAL FIELD NAMING RULES:
- The action field MUST be called "technical_action" (NOT "tool", NOT "action", NOT "function")
- The parameters field MUST be called "params" (NOT "args", NOT "arguments", NOT "parameters")
- All 4 fields (technical_action, params, display_title, human_description) are REQUIRED for each step

PARAMETER VALUE RULES:
- Extract real values from the signals whenever possible
- If a required parameter cannot be determined from the signals, use the exact string "{{REQUIRES_INPUT}}"
- Never invent workspace IDs, channel IDs, or other system identifiers - use "{{REQUIRES_INPUT}}" instead
- Preserve actual data from signals (emails, names, dates, content) when available

CRITICAL: Respond with ONLY raw JSON. Do NOT wrap in markdown code blocks. Do NOT include \`\`\`json or \`\`\`. Just pure JSON starting with { and ending with }.
`;

    workerLogger.info({ userId }, "🤖 [ORCHESTRATOR] Llamando a Claude para diseño...");

    const designMessage = await anthropic.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 2048,
      temperature: 0.1,
      messages: [{
        role: 'user',
        content: designPrompt
      }]
    });

    const designTextContent = designMessage.content.find(block => block.type === 'text');
    const rawDesignText = designTextContent?.type === 'text' ? designTextContent.text : '{}';

    const cleanDesignText = rawDesignText
      .replace(/```json\n?/g, '')
      .replace(/```\n?/g, '')
      .trim();

    let stepsData;
    try {
      stepsData = JSON.parse(cleanDesignText);
    } catch (parseError: any) {
      workerLogger.error({ 
        parseError: parseError.message, 
        cleanDesignText: cleanDesignText.substring(0, 500)
      }, "❌ Error parseando JSON de diseño");
      return false;
    }

    if (!stepsData.steps || stepsData.steps.length === 0) {
      workerLogger.warn({ userId }, "⚠️ No se generaron steps para el workflow");
      return false;
    }

    workerLogger.info({ 
      userId,
      rawStepsCount: stepsData.steps.length 
    }, "📋 [ORCHESTRATOR] Steps recibidos del LLM");

    // ========================================================================
    // NORMALIZACIÓN DE STEPS
    // ========================================================================

    const normalizedSteps = stepsData.steps.map((rawStep: any, idx: number) => {
      const normalized = normalizeStep(rawStep);
      
      workerLogger.info({ 
        userId,
        stepIndex: idx,
        technical_action: normalized.technical_action,
        paramsCount: Object.keys(normalized.params).length,
        missingParamsCount: normalized.missing_params?.length || 0
      }, "🔍 [ORCHESTRATOR] Step normalizado");
      
      return normalized;
    });

    workerLogger.info({ 
      userId,
      normalizedStepsCount: normalizedSteps.length
    }, "✅ [ORCHESTRATOR] Todos los steps normalizados");

    // ========================================================================
    // INSERCIÓN DEL WORKFLOW
    // El status es 'needs_configuration' - el usuario configurará credenciales después
    // ========================================================================

    const { data: wf, error: wfError } = await supabaseAdmin
      .from('proposed_workflows')
      .insert({
        user_id: userId,
        title: cluster.workflow_title,
        reasoning: cluster.strategic_intent,
        steps: normalizedSteps,
        strategic_priority: cluster.priority,
        status: 'needs_configuration', // Usuario debe configurar credenciales
        metadata: { 
          logic_version: '6.1-unrestricted-tools',
          signals_count: signals.length,
          confidence_score: stepsData.confidence_score,
          original_format: 'claude-haiku-4',
          normalized: true,
          normalization_timestamp: new Date().toISOString(),
          tools_source: 'full_catalog',
          total_tools_available: availableTools.length,
        }
      })
      .select()
      .single();

    if (wfError) {
      workerLogger.error({ wfError }, "❌ Error insertando workflow");
      throw wfError;
    }

    workerLogger.info({ 
      userId,
      workflowId: wf.id 
    }, "💾 [ORCHESTRATOR] Workflow insertado");

    // ========================================================================
    // CREAR VÍNCULOS CON SEÑALES
    // ========================================================================

    const links = signals.map(s => ({
      workflow_id: wf.id,
      signal_id: s.id
    }));
    
    const { error: linkError } = await supabaseAdmin
      .from('workflow_signal_links')
      .insert(links);

    if (linkError) {
      workerLogger.error({ linkError }, "⚠️ Error vinculando señales");
    } else {
      workerLogger.info({ 
        userId,
        linksCreated: links.length 
      }, "🔗 [ORCHESTRATOR] Vínculos creados");
    }

    // ========================================================================
    // MARCAR SEÑALES COMO CONSUMIDAS
    // ========================================================================

    const { error: updateError } = await supabaseAdmin
      .from('business_signals')
      .update({ 
        status: 'consumed', 
        processed_at: new Date().toISOString() 
      })
      .in('id', signals.map(s => s.id));

    if (updateError) {
      workerLogger.error({ updateError }, "⚠️ Error actualizando señales");
    } else {
      workerLogger.info({ 
        userId,
        signalsUpdated: signals.length 
      }, "✅ [ORCHESTRATOR] Señales marcadas como consumidas");
    }

    workerLogger.info({ 
      workflowId: wf.id,
      title: wf.title 
    }, "✅ [ORCHESTRATOR] Workflow completo y vínculos persistidos");

    return true;

  } catch (error: any) {
    workerLogger.error({ 
      error: error.message,
      stack: error.stack,
      userId 
    }, "❌ [ORCHESTRATOR] Error en createWorkflow");
    return false;
  }
}