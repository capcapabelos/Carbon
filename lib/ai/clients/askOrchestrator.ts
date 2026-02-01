/**
 * @fileoverview Pattern Discovery Orchestrator (Palantir Philosophy)
 * 
 * FILOSOFÍA: El valor está en las CONEXIONES, no en los eventos individuales.
 * 
 * Este orquestador no busca "oportunidades obvias", sino patrones emergentes
 * en la masa de datos acumulados. Pequeños fragmentos de información que
 * individualmente parecen irrelevantes pueden revelar insights críticos
 * cuando se correlacionan.
 * 
 * Version: 7.0-palantir
 */

import Anthropic from '@anthropic-ai/sdk';
import supabaseAdmin from '@/lib/db/client';
import { workerLogger } from '@/lib/logger';
import { normalizeStep, cleanParams } from '@/lib/workflows/dataChaining';
import { ToolRepository, type ToolDefinition } from '@/lib/ai/tools';

// ============================================================================
// CONFIGURATION
// ============================================================================

const MINIMUM_SIGNALS_FOR_ANALYSIS = 10; // Necesitamos masa crítica para encontrar patrones
const PATTERN_LOOKBACK_HOURS = 72;       // Ventana de tiempo para correlaciones
const MAX_SIGNALS_PER_BATCH = 100;       // Límite para no saturar el contexto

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
// TOOL LOADING
// ============================================================================

async function loadAllAvailableTools(): Promise<ToolDefinition[]> {
  const repo = getToolRepository();
  return repo.getActiveToolDefinitions();
}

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
// DATA STRUCTURES
// ============================================================================

interface DataSignal {
  id: string;
  user_id: string;
  source_table: string;
  source_id: string;
  category: string;
  richness_score: number;
  summary: string;
  raw_intent?: string;
  entities: {
    people?: string[];
    organizations?: string[];
    amounts?: { value: number; currency: string }[];
    dates?: string[];
    locations?: string[];
    products?: string[];
    references?: string[];
  };
  raw_content: string;
  created_at: string;
  metadata?: Record<string, any>;
}

interface DiscoveredPattern {
  pattern_type: 'RELATIONSHIP' | 'SEQUENCE' | 'ANOMALY' | 'OPPORTUNITY' | 'RISK' | 'TREND';
  confidence: number;
  title: string;
  description: string;
  evidence_signal_ids: string[];
  suggested_workflow?: boolean;
  priority: number;
}

// ============================================================================
// MAIN ORCHESTRATOR FUNCTION
// ============================================================================

export async function askOrchestrator(userId: string, triggerType?: string) {
  try {
    workerLogger.info({ userId, triggerType }, "🔍 [ORCHESTRATOR] Iniciando Pattern Discovery v7.0...");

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

    const userContext = `USER ROLE: ${profile?.core_identity || 'General Manager'}\nCURRENT FOCUS: ${profile?.active_context || 'Growth & Efficiency'}`;

    // ========================================================================
    // 2. Carga de Data Signals (ventana temporal)
    // ========================================================================

    const lookbackDate = new Date(Date.now() - PATTERN_LOOKBACK_HOURS * 60 * 60 * 1000);

    const { data: recentSignals, count, error: fetchError } = await supabaseAdmin
      .from('data_signals')
      .select('*', { count: 'exact' })
      .eq('user_id', userId)
      .eq('status', 'indexed')
      .gte('created_at', lookbackDate.toISOString())
      .order('richness_score', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(MAX_SIGNALS_PER_BATCH);

    workerLogger.info({ 
      userId, 
      count,
      lookbackHours: PATTERN_LOOKBACK_HOURS,
      hasData: !!recentSignals
    }, "📊 [ORCHESTRATOR] Data signals recuperadas");

    if (fetchError) {
      workerLogger.error({ fetchError }, "❌ Error al obtener data signals");
      return { success: false, error: fetchError.message };
    }

    if (!recentSignals || (count || 0) < MINIMUM_SIGNALS_FOR_ANALYSIS) {
      workerLogger.info({ 
        count,
        minimum: MINIMUM_SIGNALS_FOR_ANALYSIS 
      }, "⏸️ Insuficiente masa de datos para análisis de patrones");
      return { has_patterns: false, reason: 'insufficient_data' };
    }

    // ========================================================================
    // 3. Pre-procesamiento: Extraer Entidades Únicas
    // ========================================================================

    const entitySummary = extractEntitySummary(recentSignals as DataSignal[]);
    
    workerLogger.info({ 
      userId,
      uniquePeople: entitySummary.people.length,
      uniqueOrgs: entitySummary.organizations.length,
      totalAmounts: entitySummary.amounts.length,
      categories: Object.keys(entitySummary.categoryDistribution)
    }, "🔍 [ORCHESTRATOR] Resumen de entidades extraído");

    // ========================================================================
    // 4. CARGA DE HERRAMIENTAS
    // ========================================================================

    const allTools = await loadAllAvailableTools();
    const toolsForPrompt = formatToolsForPrompt(allTools);

    workerLogger.info({ 
      userId, 
      totalTools: allTools.length,
    }, "✅ [ORCHESTRATOR] Herramientas cargadas");

    // ========================================================================
    // 5. Pattern Discovery (Claude como Pattern Recognition Engine)
    // ========================================================================

    workerLogger.info({ userId, signalCount: count }, "🧠 [ORCHESTRATOR] Iniciando Pattern Discovery...");

    const patternPrompt = buildPatternDiscoveryPrompt(
      userContext,
      recentSignals as DataSignal[],
      entitySummary
    );

    const patternMessage = await anthropic.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 4096,
      temperature: 0.2, // Un poco más de creatividad para encontrar patrones no obvios
      messages: [{
        role: 'user',
        content: patternPrompt
      }]
    });

    const patternTextContent = patternMessage.content.find(block => block.type === 'text');
    const rawText = patternTextContent?.type === 'text' ? patternTextContent.text : '{}';
    
    const cleanText = rawText
      .replace(/```json\n?/g, '')
      .replace(/```\n?/g, '')
      .trim();

    let patternResponse;
    try {
      patternResponse = JSON.parse(cleanText);
    } catch (parseError: any) {
      workerLogger.error({ 
        parseError: parseError.message, 
        cleanText: cleanText.substring(0, 500)
      }, "❌ Error parseando JSON de pattern discovery");
      return { success: false, error: "JSON inválido en pattern discovery" };
    }

    workerLogger.info({ 
      userId,
      patternsFound: patternResponse.patterns?.length || 0,
      insightsGenerated: patternResponse.insights?.length || 0
    }, "🔍 [ORCHESTRATOR] Patrones descubiertos");

    // ========================================================================
    // 6. Persistir Insights (incluso sin workflows)
    // ========================================================================

    if (patternResponse.insights && patternResponse.insights.length > 0) {
      await persistInsights(userId, patternResponse.insights, recentSignals as DataSignal[]);
    }

    // ========================================================================
    // 7. Crear Workflows SOLO para patrones que los requieren
    // ========================================================================

    const actionablePatterns = (patternResponse.patterns || []).filter(
      (p: DiscoveredPattern) => p.suggested_workflow && p.confidence >= 0.7
    );

    if (actionablePatterns.length === 0) {
      workerLogger.info({ userId }, "📝 Patrones guardados pero ninguno requiere workflow inmediato");
      
      // Marcar señales como procesadas (pero no consumidas - pueden usarse de nuevo)
      await markSignalsAsAnalyzed(recentSignals.map(s => s.id));
      
      return { 
        success: true, 
        patterns_found: patternResponse.patterns?.length || 0,
        workflows_created: 0,
        reason: 'no_actionable_patterns'
      };
    }

    // ========================================================================
    // 8. Diseño de Workflows para Patrones Accionables
    // ========================================================================

    let workflowsCreated = 0;
    
    for (const pattern of actionablePatterns) {
      const relevantSignals = (recentSignals as DataSignal[]).filter(
        s => pattern.evidence_signal_ids.includes(s.id)
      );

      workerLogger.info({ 
        userId,
        patternTitle: pattern.title,
        patternType: pattern.pattern_type,
        evidenceCount: relevantSignals.length 
      }, "🔨 [ORCHESTRATOR] Diseñando workflow para patrón...");

      const created = await createWorkflowFromPattern(
        userId, 
        pattern, 
        relevantSignals, 
        userContext,
        toolsForPrompt
      );
      
      if (created) workflowsCreated++;
    }

    // ========================================================================
    // 9. Marcar señales procesadas
    // ========================================================================

    await markSignalsAsAnalyzed(recentSignals.map(s => s.id));

    workerLogger.info({ 
      userId, 
      patternsFound: patternResponse.patterns?.length || 0,
      workflowsCreated 
    }, "✅ [ORCHESTRATOR] Pattern Discovery completado");

    return { 
      success: true, 
      patterns_found: patternResponse.patterns?.length || 0,
      workflows_created: workflowsCreated 
    };

  } catch (error: any) {
    workerLogger.error({ 
      error: error.message, 
      stack: error.stack 
    }, "❌ [ORCHESTRATOR] Orchestrator Failure");
    return { success: false, error: error.message };
  }
}

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

/**
 * Extrae un resumen de todas las entidades únicas en el batch
 */
function extractEntitySummary(signals: DataSignal[]) {
  const people = new Set<string>();
  const organizations = new Set<string>();
  const locations = new Set<string>();
  const products = new Set<string>();
  const references = new Set<string>();
  const amounts: { value: number; currency: string; signalId: string }[] = [];
  const categoryDistribution: Record<string, number> = {};

  for (const signal of signals) {
    // Contar categorías
    categoryDistribution[signal.category] = (categoryDistribution[signal.category] || 0) + 1;

    // Agregar entidades
    signal.entities.people?.forEach(p => people.add(p));
    signal.entities.organizations?.forEach(o => organizations.add(o));
    signal.entities.locations?.forEach(l => locations.add(l));
    signal.entities.products?.forEach(p => products.add(p));
    signal.entities.references?.forEach(r => references.add(r));
    signal.entities.amounts?.forEach(a => amounts.push({ ...a, signalId: signal.id }));
  }

  return {
    people: Array.from(people),
    organizations: Array.from(organizations),
    locations: Array.from(locations),
    products: Array.from(products),
    references: Array.from(references),
    amounts,
    categoryDistribution,
    totalSignals: signals.length,
    timeSpan: {
      earliest: signals[signals.length - 1]?.created_at,
      latest: signals[0]?.created_at
    }
  };
}

/**
 * Construye el prompt para Pattern Discovery
 */
function buildPatternDiscoveryPrompt(
  userContext: string,
  signals: DataSignal[],
  entitySummary: ReturnType<typeof extractEntitySummary>
): string {
  return `
SYSTEM ROLE: Pattern Recognition & Intelligence Analyst (Palantir Philosophy)
CONTEXT: ${userContext}

YOUR MISSION:
You are analyzing a stream of ${signals.length} data points collected over the last ${PATTERN_LOOKBACK_HOURS} hours.
Your goal is NOT to filter for "important" events, but to DISCOVER HIDDEN PATTERNS and CONNECTIONS.

Think like an intelligence analyst: small, seemingly trivial pieces of information often reveal 
critical insights when correlated with other data.

=== ENTITY OVERVIEW ===
People mentioned: ${entitySummary.people.join(', ') || 'None'}
Organizations: ${entitySummary.organizations.join(', ') || 'None'}
Products/Services: ${entitySummary.products.join(', ') || 'None'}
Locations: ${entitySummary.locations.join(', ') || 'None'}
Reference IDs: ${entitySummary.references.join(', ') || 'None'}
Financial activity: ${entitySummary.amounts.length} transactions/amounts detected
Category distribution: ${JSON.stringify(entitySummary.categoryDistribution)}

=== RAW DATA STREAM ===
${JSON.stringify(signals.map(s => ({
  id: s.id,
  time: s.created_at,
  source: s.source_table,
  category: s.category,
  richness: s.richness_score,
  summary: s.summary,
  intent: s.raw_intent,
  entities: s.entities
})), null, 2)}

=== PATTERN DETECTION PROTOCOL ===

Look for these types of patterns:

1. **RELATIONSHIP patterns**: Same person/org appearing in multiple contexts
   - Example: "John mentioned in email AND in calendar invite AND in Slack" = relationship worth tracking

2. **SEQUENCE patterns**: Events that form a logical progression
   - Example: "Quote sent → Follow-up call → Contract reference" = sales pipeline movement

3. **ANOMALY patterns**: Unexpected combinations or deviations
   - Example: "Unusual transaction amount" or "Message from unknown sender about known project"

4. **OPPORTUNITY patterns**: Data suggesting potential business value
   - Example: "Client mentioned expanding" + "Budget approval email" = expansion opportunity

5. **RISK patterns**: Data suggesting potential problems
   - Example: "Delayed payment" + "Complaint email" = at-risk client

6. **TREND patterns**: Gradual changes over time
   - Example: "Increasing message frequency from client" = engagement trend

=== OUTPUT REQUIREMENTS ===

Return JSON with this structure:
{
  "analysis_summary": "2-3 sentence overview of what you found in this data batch",
  
  "patterns": [
    {
      "pattern_type": "RELATIONSHIP" | "SEQUENCE" | "ANOMALY" | "OPPORTUNITY" | "RISK" | "TREND",
      "confidence": 0.0-1.0,
      "title": "Short descriptive title",
      "description": "What this pattern reveals and why it matters",
      "evidence_signal_ids": ["uuid1", "uuid2"],
      "suggested_workflow": true/false,  // Does this need automated action?
      "priority": 1-5  // 5 = critical, 1 = minor
    }
  ],
  
  "insights": [
    {
      "type": "observation" | "recommendation" | "question",
      "content": "The insight text",
      "related_entities": ["entity1", "entity2"]
    }
  ],
  
  "entity_graph_updates": [
    {
      "entity": "Person or Org name",
      "relationship": "connected_to" | "works_at" | "mentioned_with" | "transacted_with",
      "target": "Another entity",
      "evidence_signal_id": "uuid"
    }
  ]
}

CRITICAL RULES:
1. Find AT LEAST 2-3 patterns if there's sufficient data
2. Don't force patterns - if the data is truly random, say so
3. Prioritize CONNECTIONS between entities over individual events
4. suggested_workflow = true ONLY for patterns that need immediate automated action
5. Respond with ONLY raw JSON. No markdown code blocks.
`;
}

/**
 * Persiste insights descubiertos
 */
async function persistInsights(
  userId: string, 
  insights: any[], 
  signals: DataSignal[]
) {
  try {
    const insightRecords = insights.map(insight => ({
      user_id: userId,
      type: insight.type,
      content: insight.content,
      related_entities: insight.related_entities || [],
      source_signal_count: signals.length,
      metadata: {
        generated_at: new Date().toISOString(),
        model_version: 'claude-haiku-4-palantir'
      }
    }));

    const { error } = await supabaseAdmin
      .from('discovered_insights')
      .insert(insightRecords);

    if (error) {
      workerLogger.warn({ error }, "⚠️ Error persistiendo insights");
    } else {
      workerLogger.info({ count: insightRecords.length }, "💡 Insights persistidos");
    }
  } catch (e: any) {
    workerLogger.warn({ error: e.message }, "⚠️ Error en persistInsights");
  }
}

/**
 * Marca señales como analizadas (pero no consumidas)
 */
async function markSignalsAsAnalyzed(signalIds: string[]) {
  const { error } = await supabaseAdmin
    .from('data_signals')
    .update({ 
      status: 'analyzed',
      analyzed_at: new Date().toISOString()
    })
    .in('id', signalIds);

  if (error) {
    workerLogger.warn({ error }, "⚠️ Error marcando señales como analizadas");
  }
}

/**
 * Crea un workflow a partir de un patrón descubierto
 */
async function createWorkflowFromPattern(
  userId: string, 
  pattern: DiscoveredPattern, 
  signals: DataSignal[], 
  userContext: string,
  availableTools: Array<{ name: string; description: string; parameters: unknown }>
): Promise<boolean> {
  try {
    workerLogger.info({ 
      userId,
      patternTitle: pattern.title,
      patternType: pattern.pattern_type,
      signalsCount: signals.length,
      availableToolsCount: availableTools.length
    }, "🏗️ [ORCHESTRATOR] Diseñando workflow desde patrón...");

    if (signals.length === 0) {
      workerLogger.warn({ userId }, "⚠️ No hay señales de evidencia para este patrón");
      return false;
    }

    const designPrompt = `
SYSTEM ROLE: Automation Architect
USER CONTEXT: ${userContext}

DISCOVERED PATTERN:
- Type: ${pattern.pattern_type}
- Title: ${pattern.title}
- Description: ${pattern.description}
- Confidence: ${pattern.confidence}
- Priority: ${pattern.priority}/5

EVIDENCE DATA:
${JSON.stringify(signals.map(s => ({
  summary: s.summary,
  intent: s.raw_intent,
  entities: s.entities,
  raw: s.raw_content?.substring(0, 300)
})), null, 2)}

AVAILABLE TOOLS:
${JSON.stringify(availableTools, null, 2)}

TASK:
Design a workflow that ACTS on this discovered pattern.
The workflow should either:
- Capitalize on an opportunity
- Mitigate a risk
- Strengthen a relationship
- Complete a sequence

RULES:
1. Every step must have clear business value
2. Use "{{REQUIRES_INPUT}}" for parameters that can't be inferred
3. Keep workflows focused - 2-5 steps maximum
4. Match the urgency of the workflow to the pattern priority

OUTPUT (JSON only):
{
  "confidence_score": 1-10,
  "workflow_rationale": "Why this workflow addresses the pattern",
  "steps": [
    {
      "technical_action": "exact_tool_name",
      "params": { "param1": "value1" },
      "display_title": "Short title",
      "human_description": "What this step does"
    }
  ]
}

CRITICAL: Respond with ONLY raw JSON. No markdown.
`;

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

    // Normalizar steps
    const normalizedSteps = stepsData.steps.map((rawStep: any, idx: number) => {
      const normalized = normalizeStep(rawStep);
      return normalized;
    });

    // Insertar workflow
    const { data: wf, error: wfError } = await supabaseAdmin
      .from('proposed_workflows')
      .insert({
        user_id: userId,
        title: pattern.title,
        reasoning: `${pattern.description}\n\nWorkflow rationale: ${stepsData.workflow_rationale}`,
        steps: normalizedSteps,
        strategic_priority: pattern.priority,
        status: 'needs_configuration',
        metadata: { 
          logic_version: '7.0-palantir',
          pattern_type: pattern.pattern_type,
          pattern_confidence: pattern.confidence,
          signals_count: signals.length,
          confidence_score: stepsData.confidence_score,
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

    // Vincular señales
    const links = signals.map(s => ({
      workflow_id: wf.id,
      signal_id: s.id
    }));
    
    await supabaseAdmin.from('workflow_signal_links').insert(links);

    // Marcar señales como consumidas (estas sí se usaron para un workflow)
    await supabaseAdmin
      .from('data_signals')
      .update({ 
        status: 'consumed', 
        consumed_at: new Date().toISOString() 
      })
      .in('id', signals.map(s => s.id));

    workerLogger.info({ 
      workflowId: wf.id,
      title: wf.title,
      patternType: pattern.pattern_type
    }, "✅ [ORCHESTRATOR] Workflow creado desde patrón");

    return true;

  } catch (error: any) {
    workerLogger.error({ 
      error: error.message,
      stack: error.stack,
      userId 
    }, "❌ [ORCHESTRATOR] Error en createWorkflowFromPattern");
    return false;
  }
}