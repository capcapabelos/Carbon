/**
 * @fileoverview Pattern Discovery Orchestrator v7.1 (Palantir Philosophy)
 * 
 * CAMBIO CLAVE vs v7.0:
 * Ahora lee raw_content de TODAS las señales, no solo summary/entities.
 * Esto significa que los profiles de Oracle, emails completos, mensajes
 * de Slack, etc. se pasan al LLM en su forma original.
 * 
 * CONTEXT BUDGETING:
 * Claude tiene límite de contexto. No podemos pasar 100 documentos
 * de 5KB cada uno. Usamos un budget inteligente:
 * - Señales con richness >= 7: contenido completo (hasta 4KB)
 * - Señales con richness 4-6: contenido truncado (hasta 1KB)
 * - Señales con richness 1-3: solo summary + entities
 * - DB schemas/profiles: SIEMPRE contenido completo (son la fuente de verdad)
 * 
 * FILOSOFÍA: El valor está en las CONEXIONES, no en los eventos individuales.
 */

import Anthropic from '@anthropic-ai/sdk';
import supabaseAdmin from '@/lib/db/client';
import { workerLogger } from '@/lib/logger';
import { normalizeStep, cleanParams } from '@/lib/workflows/dataChaining';
import { ToolRepository, type ToolDefinition } from '@/lib/ai/tools';

// ============================================================================
// CONFIGURATION
// ============================================================================

const MINIMUM_SIGNALS_FOR_ANALYSIS = 5;  // Bajado: DB profiles son densos, 5 ya da mucho
const PATTERN_LOOKBACK_HOURS = 72;
const MAX_SIGNALS_PER_BATCH = 100;

/** 
 * Context budget en caracteres (~4 chars = 1 token).
 * Para Claude Haiku con 200K context, podemos usar ~150K tokens = ~600K chars
 * Reservamos 100K para prompt + response, dejamos 500K para data.
 */
const MAX_CONTEXT_CHARS = 500_000;

/** Cuánto contenido dar a cada señal según su richness */
const CONTENT_BUDGET = {
  HIGH: 4000,    // richness >= 7 → hasta 4KB de raw_content
  MEDIUM: 1000,  // richness 4-6 → hasta 1KB
  LOW: 0,        // richness 1-3 → solo summary + entities
  DB_SOURCE: 6000, // DB profiles → hasta 6KB (son la fuente de verdad)
};

const anthropic = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY || '',
});

let toolRepository: ToolRepository | null = null;

function getToolRepository(): ToolRepository {
  if (!toolRepository) toolRepository = new ToolRepository(supabaseAdmin);
  return toolRepository;
}

// ============================================================================
// TOOL LOADING
// ============================================================================

async function loadAllAvailableTools(): Promise<ToolDefinition[]> {
  return getToolRepository().getActiveToolDefinitions();
}

function formatToolsForPrompt(tools: ToolDefinition[]): Array<{ name: string; description: string; parameters: unknown }> {
  return tools.map(t => ({ name: t.name, description: t.description, parameters: t.parametersSchema }));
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
// SMART SIGNAL FORMATTING
// ============================================================================

/**
 * Determina si una señal viene de una fuente de base de datos.
 * Estas señales contienen profiles ricos que SIEMPRE deben pasarse completos.
 */
function isDbSource(sourceTable: string): boolean {
  const lower = sourceTable.toLowerCase();
  return (
    lower.startsWith('oracle_') || lower.startsWith('mysql_') ||
    lower.startsWith('postgresql_') || lower.startsWith('supabase_') ||
    lower.startsWith('sqlserver_') || lower.startsWith('mongodb_') ||
    lower.startsWith('dynamodb_') || lower.endsWith('_discovery')
  );
}

/**
 * Formatea una señal para el prompt del LLM.
 * Incluye raw_content según el budget de la señal.
 * 
 * La clave: raw_content ES la información valiosa.
 * summary/entities son solo índices; raw_content es el dato real.
 */
function formatSignalForPrompt(signal: DataSignal): string {
  const lines: string[] = [];

  lines.push(`--- SIGNAL [${signal.id.substring(0, 8)}] ---`);
  lines.push(`Source: ${signal.source_table} | Category: ${signal.category} | Richness: ${signal.richness_score}/10`);
  lines.push(`Time: ${signal.created_at}`);
  lines.push(`Summary: ${signal.summary}`);

  if (signal.raw_intent) {
    lines.push(`Intent: ${signal.raw_intent}`);
  }

  // Entities (siempre, son baratos)
  const entities = signal.entities;
  const entityParts: string[] = [];
  if (entities.people?.length) entityParts.push(`People: ${entities.people.join(', ')}`);
  if (entities.organizations?.length) entityParts.push(`Orgs: ${entities.organizations.join(', ')}`);
  if (entities.amounts?.length) entityParts.push(`Amounts: ${entities.amounts.map(a => `${a.value} ${a.currency}`).join(', ')}`);
  if (entities.dates?.length) entityParts.push(`Dates: ${entities.dates.join(', ')}`);
  if (entities.locations?.length) entityParts.push(`Locations: ${entities.locations.join(', ')}`);
  if (entities.products?.length) entityParts.push(`Products: ${entities.products.join(', ')}`);
  if (entities.references?.length) entityParts.push(`Refs: ${entities.references.join(', ')}`);
  if (entityParts.length > 0) lines.push(`Entities: { ${entityParts.join(' | ')} }`);

  // Raw content — el dato real
  if (signal.raw_content) {
    const dbSource = isDbSource(signal.source_table);
    let budget: number;

    if (dbSource) {
      budget = CONTENT_BUDGET.DB_SOURCE;
    } else if (signal.richness_score >= 7) {
      budget = CONTENT_BUDGET.HIGH;
    } else if (signal.richness_score >= 4) {
      budget = CONTENT_BUDGET.MEDIUM;
    } else {
      budget = CONTENT_BUDGET.LOW;
    }

    if (budget > 0 && signal.raw_content.length > 0) {
      const content = signal.raw_content.length > budget
        ? signal.raw_content.substring(0, budget) + '\n...[truncated]'
        : signal.raw_content;
      lines.push(`\nFULL CONTENT:\n${content}`);
    }
  }

  return lines.join('\n');
}

/**
 * Formatea todas las señales respetando el budget de contexto global.
 * Prioriza señales de mayor richness y DB sources.
 */
function formatAllSignalsForPrompt(signals: DataSignal[]): string {
  // Ordenar: DB sources primero, luego por richness desc
  const sorted = [...signals].sort((a, b) => {
    const aDb = isDbSource(a.source_table) ? 1 : 0;
    const bDb = isDbSource(b.source_table) ? 1 : 0;
    if (aDb !== bDb) return bDb - aDb; // DB sources primero
    return b.richness_score - a.richness_score; // Luego por richness
  });

  const parts: string[] = [];
  let totalChars = 0;

  for (const signal of sorted) {
    const formatted = formatSignalForPrompt(signal);

    if (totalChars + formatted.length > MAX_CONTEXT_CHARS) {
      // Si ya no cabe con content completo, intentar solo summary
      const minimal = `--- SIGNAL [${signal.id.substring(0, 8)}] ---\nSource: ${signal.source_table} | ${signal.category} | Summary: ${signal.summary}`;
      if (totalChars + minimal.length > MAX_CONTEXT_CHARS) break; // Ya no cabe nada
      parts.push(minimal);
      totalChars += minimal.length;
    } else {
      parts.push(formatted);
      totalChars += formatted.length;
    }
  }

  return parts.join('\n\n');
}

// ============================================================================
// MAIN ORCHESTRATOR
// ============================================================================

export async function askOrchestrator(userId: string, triggerType?: string) {
  try {
    workerLogger.info({ userId, triggerType }, "🔍 [ORCHESTRATOR] Iniciando Pattern Discovery v7.1...");

    // ========================================================================
    // 1. Contexto de Negocio
    // ========================================================================
    
    const { data: profile } = await supabaseAdmin
      .from('business_profiles_summary')
      .select('core_identity, active_context')
      .eq('user_id', userId)
      .single();

    const userContext = `USER ROLE: ${profile?.core_identity || 'General Manager'}\nCURRENT FOCUS: ${profile?.active_context || 'Growth & Efficiency'}`;

    // ========================================================================
    // 2. Carga de Data Signals CON raw_content
    // ========================================================================

    const lookbackDate = new Date(Date.now() - PATTERN_LOOKBACK_HOURS * 60 * 60 * 1000);

    const { data: recentSignals, count, error: fetchError } = await supabaseAdmin
      .from('data_signals')
      .select('*', { count: 'exact' })  // ← incluye raw_content
      .eq('user_id', userId)
      .eq('status', 'indexed')
      .gte('created_at', lookbackDate.toISOString())
      .order('richness_score', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(MAX_SIGNALS_PER_BATCH);

    if (fetchError) {
      workerLogger.error({ fetchError }, "❌ Error fetching data signals");
      return { success: false, error: fetchError.message };
    }

    workerLogger.info({ 
      userId, count, lookbackHours: PATTERN_LOOKBACK_HOURS,
      totalContentSize: recentSignals?.reduce((sum, s) => sum + (s.raw_content?.length || 0), 0) || 0,
    }, "📊 [ORCHESTRATOR] Data signals loaded (with raw_content)");

    if (!recentSignals || (count || 0) < MINIMUM_SIGNALS_FOR_ANALYSIS) {
      workerLogger.info({ count, minimum: MINIMUM_SIGNALS_FOR_ANALYSIS }, "⏸️ Insufficient data for analysis");
      return { has_patterns: false, reason: 'insufficient_data' };
    }

    // ========================================================================
    // 3. Entity Summary (para el overview rápido)
    // ========================================================================

    const entitySummary = extractEntitySummary(recentSignals as DataSignal[]);

    // ========================================================================
    // 4. Herramientas disponibles
    // ========================================================================

    const allTools = await loadAllAvailableTools();
    const toolsForPrompt = formatToolsForPrompt(allTools);

    workerLogger.info({ userId, totalTools: allTools.length }, "✅ [ORCHESTRATOR] Tools loaded");

    // ========================================================================
    // 5. Format ALL signals with raw_content (smart budgeting)
    // ========================================================================

    const formattedSignals = formatAllSignalsForPrompt(recentSignals as DataSignal[]);

    workerLogger.info({ 
      userId,
      signalCount: recentSignals.length,
      formattedSize: formattedSignals.length,
      dbSignals: recentSignals.filter(s => isDbSource(s.source_table)).length,
      commSignals: recentSignals.filter(s => !isDbSource(s.source_table)).length,
    }, "📝 [ORCHESTRATOR] Signals formatted for analysis");

    // ========================================================================
    // 6. Pattern Discovery (Claude con TODOS los datos)
    // ========================================================================

    const patternPrompt = buildPatternDiscoveryPrompt(
      userContext,
      formattedSignals,
      entitySummary,
      recentSignals.length
    );

    workerLogger.info({ userId, promptSize: patternPrompt.length }, "🧠 [ORCHESTRATOR] Starting Pattern Discovery...");

    const patternMessage = await anthropic.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 4096,
      temperature: 0.2,
      messages: [{ role: 'user', content: patternPrompt }]
    });

    const patternTextContent = patternMessage.content.find(block => block.type === 'text');
    const rawText = patternTextContent?.type === 'text' ? patternTextContent.text : '{}';
    const cleanText = rawText.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();

    let patternResponse;
    try {
      patternResponse = JSON.parse(cleanText);
    } catch (parseError: any) {
      workerLogger.error({ parseError: parseError.message, cleanText: cleanText.substring(0, 500) }, "❌ JSON parse error");
      return { success: false, error: "Invalid JSON from pattern discovery" };
    }

    workerLogger.info({ 
      userId,
      patternsFound: patternResponse.patterns?.length || 0,
      insightsGenerated: patternResponse.insights?.length || 0,
    }, "🔍 [ORCHESTRATOR] Patterns discovered");

    // ========================================================================
    // 7. Persist Insights
    // ========================================================================

    if (patternResponse.insights?.length > 0) {
      await persistInsights(userId, patternResponse.insights, recentSignals as DataSignal[]);
    }

    // ========================================================================
    // 8. Create Workflows for actionable patterns
    // ========================================================================

    const actionablePatterns = (patternResponse.patterns || []).filter(
      (p: DiscoveredPattern) => p.suggested_workflow && p.confidence >= 0.7
    );

    if (actionablePatterns.length === 0) {
      workerLogger.info({ userId }, "📝 Patterns saved, no workflows needed");
      await markSignalsAsAnalyzed(recentSignals.map(s => s.id));
      return { 
        success: true, 
        patterns_found: patternResponse.patterns?.length || 0,
        workflows_created: 0,
        reason: 'no_actionable_patterns'
      };
    }

    let workflowsCreated = 0;
    
    for (const pattern of actionablePatterns) {
      const relevantSignals = (recentSignals as DataSignal[]).filter(
        s => pattern.evidence_signal_ids.includes(s.id)
      );

      const created = await createWorkflowFromPattern(
        userId, pattern, relevantSignals, userContext, toolsForPrompt
      );
      if (created) workflowsCreated++;
    }

    // ========================================================================
    // 9. Mark signals as analyzed
    // ========================================================================

    await markSignalsAsAnalyzed(recentSignals.map(s => s.id));

    workerLogger.info({ 
      userId, 
      patternsFound: patternResponse.patterns?.length || 0,
      workflowsCreated 
    }, "✅ [ORCHESTRATOR] Pattern Discovery complete");

    return { 
      success: true, 
      patterns_found: patternResponse.patterns?.length || 0,
      workflows_created: workflowsCreated 
    };

  } catch (error: any) {
    workerLogger.error({ error: error.message, stack: error.stack }, "❌ [ORCHESTRATOR] Failure");
    return { success: false, error: error.message };
  }
}

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

function extractEntitySummary(signals: DataSignal[]) {
  const people = new Set<string>();
  const organizations = new Set<string>();
  const locations = new Set<string>();
  const products = new Set<string>();
  const references = new Set<string>();
  const amounts: { value: number; currency: string; signalId: string }[] = [];
  const categoryDistribution: Record<string, number> = {};
  const sourceDistribution: Record<string, number> = {};

  for (const signal of signals) {
    categoryDistribution[signal.category] = (categoryDistribution[signal.category] || 0) + 1;
    
    // Track source types
    const sourceBase = signal.source_table.split('_')[0];
    sourceDistribution[sourceBase] = (sourceDistribution[sourceBase] || 0) + 1;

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
    sourceDistribution,
    totalSignals: signals.length,
    timeSpan: {
      earliest: signals[signals.length - 1]?.created_at,
      latest: signals[0]?.created_at
    }
  };
}

/**
 * Prompt v7.1: Ahora incluye raw_content formateado con context budgeting.
 * Claude ve los documentos reales, no solo resúmenes.
 */
function buildPatternDiscoveryPrompt(
  userContext: string,
  formattedSignals: string,
  entitySummary: ReturnType<typeof extractEntitySummary>,
  signalCount: number
): string {
  return `
SYSTEM ROLE: Pattern Recognition & Intelligence Analyst (Palantir Philosophy)
CONTEXT: ${userContext}

YOUR MISSION:
You are analyzing ${signalCount} data signals collected over the last ${PATTERN_LOOKBACK_HOURS} hours.
These signals come from multiple sources: databases, emails, messages, calendars, etc.

IMPORTANT: The signals below include FULL CONTENT from their sources. Database profiles contain
actual statistics, sample data, and business metrics. Communication signals contain original messages.
USE THIS RAW DATA to make concrete, specific, data-driven observations — not vague generalities.

=== ENTITY OVERVIEW ===
People mentioned: ${entitySummary.people.join(', ') || 'None'}
Organizations: ${entitySummary.organizations.join(', ') || 'None'}
Products/Services: ${entitySummary.products.join(', ') || 'None'}
Locations: ${entitySummary.locations.join(', ') || 'None'}
Reference IDs: ${entitySummary.references.join(', ') || 'None'}
Financial activity: ${entitySummary.amounts.length} transactions/amounts detected
Category distribution: ${JSON.stringify(entitySummary.categoryDistribution)}
Source distribution: ${JSON.stringify(entitySummary.sourceDistribution)}

=== DATA SIGNALS (WITH FULL CONTENT) ===

${formattedSignals}

=== ANALYSIS INSTRUCTIONS ===

You have access to the ACTUAL DATA, not just summaries. Use this to:

1. **For DATABASE signals**: Read the statistics, sample rows, top values, and trends.
   - If you see "AMOUNT: min=10, max=500, avg=125" — reference these specific numbers.
   - If you see top values like "Status: Completed (3000), Pending (1500)" — calculate ratios.
   - If you see sample/recent rows — identify specific patterns in the actual data.

2. **For COMMUNICATION signals**: Read the actual messages.
   - Identify who is talking to whom and about what.
   - Look for urgency, sentiment, requests.
   - Cross-reference people/companies mentioned in emails with database records.

3. **CROSS-SOURCE CORRELATION**: The most valuable patterns connect DIFFERENT sources.
   - A client mentioned in an email AND appearing in the database with declining orders = risk signal.
   - A product with rising database metrics AND positive mentions in communications = opportunity.

=== PATTERN TYPES ===

1. **RELATIONSHIP**: Same entity appearing across multiple sources/contexts
2. **SEQUENCE**: Events forming a logical progression
3. **ANOMALY**: Unexpected combinations, outliers, deviations
4. **OPPORTUNITY**: Data suggesting untapped business value
5. **RISK**: Data suggesting potential problems
6. **TREND**: Gradual changes visible in the data

=== OUTPUT (JSON only, no markdown blocks) ===

{
  "analysis_summary": "2-3 sentences with SPECIFIC numbers and references from the data",
  
  "patterns": [
    {
      "pattern_type": "RELATIONSHIP|SEQUENCE|ANOMALY|OPPORTUNITY|RISK|TREND",
      "confidence": 0.0-1.0,
      "title": "Specific, descriptive title",
      "description": "What this pattern reveals — cite specific data points",
      "evidence_signal_ids": ["uuid1", "uuid2"],
      "suggested_workflow": true/false,
      "priority": 1-5
    }
  ],
  
  "insights": [
    {
      "type": "observation|recommendation|question",
      "content": "Specific insight with data references",
      "related_entities": ["entity1", "entity2"]
    }
  ],
  
  "entity_graph_updates": [
    {
      "entity": "Name",
      "relationship": "connected_to|works_at|mentioned_with|transacted_with",
      "target": "Another entity",
      "evidence_signal_id": "uuid"
    }
  ]
}

CRITICAL:
1. Be SPECIFIC — cite actual numbers, names, amounts from the raw data
2. Don't force patterns — if the data is truly random, say so
3. CROSS-SOURCE patterns are highest value (email + database, etc.)
4. suggested_workflow = true ONLY for patterns needing automated action
5. Respond with ONLY raw JSON
`;
}

async function persistInsights(userId: string, insights: any[], signals: DataSignal[]) {
  try {
    const insightRecords = insights.map(insight => ({
      user_id: userId,
      type: insight.type,
      content: insight.content,
      related_entities: insight.related_entities || [],
      source_signal_count: signals.length,
      metadata: {
        generated_at: new Date().toISOString(),
        model_version: 'claude-haiku-4.5-palantir-v7.1'
      }
    }));

    const { error } = await supabaseAdmin.from('discovered_insights').insert(insightRecords);
    if (error) workerLogger.warn({ error }, "⚠️ Error persisting insights");
    else workerLogger.info({ count: insightRecords.length }, "💡 Insights persisted");
  } catch (e: any) {
    workerLogger.warn({ error: e.message }, "⚠️ Error in persistInsights");
  }
}

async function markSignalsAsAnalyzed(signalIds: string[]) {
  // Batch en grupos de 100 para evitar queries enormes
  for (let i = 0; i < signalIds.length; i += 100) {
    const batch = signalIds.slice(i, i + 100);
    const { error } = await supabaseAdmin
      .from('data_signals')
      .update({ status: 'analyzed', analyzed_at: new Date().toISOString() })
      .in('id', batch);
    if (error) workerLogger.warn({ error }, "⚠️ Error marking signals as analyzed");
  }
}

async function createWorkflowFromPattern(
  userId: string, 
  pattern: DiscoveredPattern, 
  signals: DataSignal[], 
  userContext: string,
  availableTools: Array<{ name: string; description: string; parameters: unknown }>
): Promise<boolean> {
  try {
    workerLogger.info({ 
      userId, patternTitle: pattern.title, patternType: pattern.pattern_type,
      evidenceCount: signals.length 
    }, "🏗️ [ORCHESTRATOR] Designing workflow from pattern...");

    if (signals.length === 0) return false;

    // Incluir raw_content de las señales de evidencia para diseño preciso
    const evidenceData = signals.map(s => ({
      summary: s.summary,
      intent: s.raw_intent,
      entities: s.entities,
      source: s.source_table,
      // Incluir raw_content truncado para que el diseñador tenga datos reales
      content_preview: s.raw_content?.substring(0, 500) || '',
    }));

    const designPrompt = `
SYSTEM ROLE: Automation Architect
USER CONTEXT: ${userContext}

DISCOVERED PATTERN:
- Type: ${pattern.pattern_type}
- Title: ${pattern.title}
- Description: ${pattern.description}
- Confidence: ${pattern.confidence}
- Priority: ${pattern.priority}/5

EVIDENCE DATA (with source content):
${JSON.stringify(evidenceData, null, 2)}

AVAILABLE TOOLS:
${JSON.stringify(availableTools, null, 2)}

TASK:
Design a workflow that ACTS on this discovered pattern.
Use the actual data from the evidence to make the workflow specific and actionable.

RULES:
1. Every step must have clear business value
2. Use "{{REQUIRES_INPUT}}" for parameters that can't be inferred
3. Keep workflows focused - 2-5 steps maximum
4. Reference specific data points from the evidence

OUTPUT (JSON only):
{
  "confidence_score": 1-10,
  "workflow_rationale": "Why this workflow addresses the pattern — cite specific data",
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
      messages: [{ role: 'user', content: designPrompt }]
    });

    const designTextContent = designMessage.content.find(block => block.type === 'text');
    const rawDesignText = designTextContent?.type === 'text' ? designTextContent.text : '{}';
    const cleanDesignText = rawDesignText.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();

    let stepsData;
    try {
      stepsData = JSON.parse(cleanDesignText);
    } catch (parseError: any) {
      workerLogger.error({ parseError: parseError.message }, "❌ JSON parse error in workflow design");
      return false;
    }

    if (!stepsData.steps || stepsData.steps.length === 0) return false;

    const normalizedSteps = stepsData.steps.map((rawStep: any) => normalizeStep(rawStep));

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
          logic_version: '7.1-palantir',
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

    if (wfError) { workerLogger.error({ wfError }, "❌ Error inserting workflow"); throw wfError; }

    const links = signals.map(s => ({ workflow_id: wf.id, signal_id: s.id }));
    await supabaseAdmin.from('workflow_signal_links').insert(links);

    // Batch update
    for (let i = 0; i < signals.length; i += 100) {
      const batch = signals.slice(i, i + 100).map(s => s.id);
      await supabaseAdmin
        .from('data_signals')
        .update({ status: 'consumed', consumed_at: new Date().toISOString() })
        .in('id', batch);
    }

    workerLogger.info({ 
      workflowId: wf.id, title: wf.title, patternType: pattern.pattern_type,
    }, "✅ [ORCHESTRATOR] Workflow created from pattern");

    return true;

  } catch (error: any) {
    workerLogger.error({ error: error.message, userId }, "❌ [ORCHESTRATOR] Error in createWorkflowFromPattern");
    return false;
  }
}