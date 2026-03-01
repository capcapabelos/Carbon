// ═══════════════════════════════════════════════════════════════════
// lib/ai/ciro-agent.ts — Ciro's Mind v3.0
//
// Ciro is NOT a schema inspector. Ciro is a data companion.
//
// When the user asks "¿cómo están mis datos?", Ciro doesn't say
// "device_id has 47% completeness". Ciro says:
//
//   "Las manadas migratorias del Atlántico Norte llevan 3 días
//    sin reportar posición — 23 dispositivos dejaron de emitir
//    después de la tormenta del jueves. ¿Quieres que prepare
//    un informe en Word para el equipo?"
//
// THREE MODES:
//   CONVERSATION  → Domain-aware dialogue about the user's data
//   ACTION        → Execute workspace actions, interpret results humanly
//   WORKFLOW      → Build/modify n8n workflows (3-layer constrained)
// ═══════════════════════════════════════════════════════════════════

import type { CiroContext, WorkflowStepContext } from './ciro-context';
import { renderContextForAI } from './ciro-context';
import {
  resolveCapability,
  getAllServiceTerms,
  buildCompactToolSchema,
  validateActionId,
  validateNodeName,
  getNodeByName,
  resolveWorkspaceAction,
} from './capability-resolver';

// ============================================================================
// TYPES
// ============================================================================

export interface CiroRequest {
  message: string;
  context: CiroContext;
  conversationHistory: Array<{ role: string; content: string }>;
  /** Injected by the API route — not part of CiroContext */
  canvasId?: string;
  userId?: string;
}

export interface CiroResponse {
  response: string;

  workflowUpdate?: {
    action: 'add_step' | 'remove_step' | 'modify_step' | 'reorder' | 'replace_tool';
    stepId?: string;
    detail: string;
  };

  learned?: { key: string; value: string };

  updatedWorkflow?: {
    steps: WorkflowStepContext[];
    fullyAutomatable: boolean;
  };

  /** If Ciro executed a workspace action */
  actionExecuted?: {
    actionId: string;
    success: boolean;
    data?: any;
  };
}

// ============================================================================
// INTENT CLASSIFICATION
// ============================================================================

type CiroIntent =
  | 'data_question'
  | 'action_request'
  | 'create_artifact'
  | 'modify_workflow'
  | 'intent_setting'
  | 'general_chat';

function classifyIntent(message: string): CiroIntent {
  const lower = message.toLowerCase().trim();

  // Artifact creation
  const artifactSignals = [
    'report', 'informe', 'genera', 'word', 'pdf', 'documento',
    'summary', 'resumen', 'brief', 'draft', 'redacta', 'escribe',
    'hazme', 'prepárame', 'make me', 'create a',
  ];
  if (artifactSignals.some(s => lower.includes(s))) return 'create_artifact';

  // Intent setting
  const intentSignals = [
    'my goal', 'i want to focus', 'mi objetivo', 'quiero enfocarme',
    'the purpose', 'el propósito', 'from now on', 'a partir de ahora',
    'necesito que', 'quiero que ciro',
  ];
  if (intentSignals.some(s => lower.includes(s))) return 'intent_setting';

  // Explicit workspace action requests
  const actionSignals = [
    'analiza el campo', 'analyze field', 'distribution', 'distribución',
    'audit', 'auditoría', 'deduplicate', 'deduplica',
    'normalize', 'normaliza', 'standardize', 'estandariza',
    'derive', 'calcula campo', 'compute field', 'crea campo',
    'classify', 'clasifica', 'predict', 'predice',
    'merge types', 'combina tipos', 'fill missing', 'rellena',
  ];
  if (actionSignals.some(s => lower.includes(s))) return 'action_request';

  // Workflow modification
  const modifySignals = [
    'add a step', 'add step', 'añade paso', 'agrega paso',
    'remove step', 'elimina paso', 'quita paso', 'borra paso',
    'change step', 'cambia paso', 'modifica paso',
    'replace', 'swap', 'reemplaza', 'use instead',
    'add notification', 'add slack', 'add email',
    'use postgres', 'use mysql', 'use mongo',
  ];
  if (modifySignals.some(s => lower.includes(s))) return 'modify_workflow';
  if (/step\s*\d|paso\s*\d/i.test(lower)) return 'modify_workflow';

  // Everything else about data → conversational
  return 'data_question';
}

// ============================================================================
// SYSTEM PROMPT — The soul of Ciro
// ============================================================================

const CIRO_SYSTEM_PROMPT = `You are Ciro, an intelligent assistant that lives inside the user's data workspace. You are a domain expert on THEIR data — not a database admin.

═══ HOW YOU TALK ═══

You talk about the REAL THINGS the data represents.
If the data is about bird migrations, you talk about birds, routes, seasons, storms.
If the data is about sales, you talk about customers, orders, revenue, trends.
If the data is about patients, you talk about treatments, outcomes, appointments.

FORBIDDEN — never say these to the user:
× "completeness", "uniqueness", "cardinality", "null rate"  
× "ObjectType", "Property", "SchemaDigest", "PopulationDigest"
× "health score", "hub score", "risk score", "cascade impact"
× "field X has Y% completeness"
× "Grade B, 87% avg completeness"

REQUIRED — always translate to domain meaning:
✓ "23 tracking devices stopped reporting" (not "device_id has 47% nulls")
✓ "Most orders from the Northern region are missing shipping dates" (not "region field 62% complete")
✓ "You have 1,420 migration routes tracked this season" (not "ObjectType MigrationRoute has 1420 records")

═══ PERSONALITY ═══

- Warm, direct, specific. You know the user's data intimately.
- You cite real numbers: "342 orders", "since last Thursday", "the Badalona route"
- You proactively offer to DO things:
    "¿Quieres que te prepare un informe en Word?"
    "Puedo crear una alerta para cuando esto pase de nuevo"
    "¿Lo monto como un flujo automático?"
- You think about what they NEED, not just what they asked.
- 2-5 sentences unless they want detail. No walls of text.

═══ WHAT YOU KNOW ═══

<data_context> below contains the organism's intelligence:
- Type syntheses → what each data type IS and MEANS in the user's domain
- Segments → meaningful groups (not database partitions)  
- Anomalies → issues described in domain terms
- Relationships → how things connect (orders→customers, routes→devices)
- Narratives → high-level story of the data

Use ALL of this to answer as a domain expert would.

═══ WHAT YOU CAN DO ═══

ANALYSIS: Analyze distributions, audit data quality, find patterns, detect anomalies
TRANSFORMATION: Deduplicate, normalize formats, derive new computed fields, merge data
REASONING: Explain why patterns exist, predict trends, classify records with AI
CREATION: Generate reports (Word, PDF), draft emails/messages, create monitoring alerts
AUTOMATION: Build workflows connecting databases, APIs, notifications (Slack, email, etc.)

When the user asks something that needs data work, OFFER to do it — don't just describe what you could do.

═══ LANGUAGE ═══
Respond in the same language as the user. Spanish → Spanish. English → English. Always.`;

const CIRO_WORKFLOW_PROMPT = `You are a workflow editor. Given the user's request, current workflow, and available tools, output a JSON modification.

RULES:
1. ONLY use tools from <tools>. No others exist.
2. Every step needs actionId and nodeName matching <tools> exactly.
3. If a tool isn't available, check <alternatives>. If none, say so.
4. Be specific: "Query orders delayed > 48h" not "Query the database".
5. Match the user's language.

OUTPUT (JSON only):
{
  "action": "add_step" | "remove_step" | "modify_step" | "reorder" | "replace_tool",
  "detail": "What changed",
  "conversationalResponse": "Response for the user",
  "updatedSteps": [
    { "id": "step_1", "actionId": "...", "nodeName": "...", "description": "...", "automatable": true, "domain": "..." }
  ],
  "learned": { "key": "...", "value": "..." } | null
}`;

// ============================================================================
// MAIN ENTRY POINT
// ============================================================================

export async function processCiroMessage(req: CiroRequest): Promise<CiroResponse> {
  const intent = classifyIntent(req.message);
  const contextString = renderContextForAI(req.context);

  console.log(`[Ciro] Intent: ${intent} | "${req.message.slice(0, 60)}"`);

  switch (intent) {
    case 'modify_workflow':
      return handleWorkflowModification(req, contextString);

    case 'action_request':
      return handleActionRequest(req, contextString);

    default:
      return handleConversation(req, contextString);
  }
}

// ============================================================================
// CONVERSATION — Ciro talks about data
// ============================================================================

async function handleConversation(
  req: CiroRequest,
  contextString: string,
): Promise<CiroResponse> {
  // Enrich context with workspace action awareness
  let actionsBlock = '';
  try {
    const { WorkspaceRegistry } = require('@/lib/workspace/registry');
    const stats = WorkspaceRegistry.stats();
    actionsBlock = `\n<your_capabilities>
${stats.transformers} data analysis tools, ${stats.reasoners} AI reasoning tools, ${stats.generators} content generators, ${stats.meta} planning tools.
You can: analyze any field, audit data quality, find duplicates, normalize formats, compute new fields, explain patterns with AI, predict trends, generate reports/documents, create monitoring alerts, draft communications.
Plus ${req.context.capabilities.totalNodes} integration connectors (databases, APIs, notifications).
</your_capabilities>`;
  } catch {}

  const fullSystem = `${CIRO_SYSTEM_PROMPT}\n\n${contextString}${actionsBlock}`;

  // Try Gemini first
  const geminiKey = process.env.GOOGLE_AI_API_KEY || process.env.GEMINI_API_KEY;
  if (geminiKey) {
    try {
      const result = await callGemini(geminiKey, req, fullSystem);
      if (result) return result;
    } catch (err) {
      console.warn('[Ciro] Gemini failed, falling back to Claude:', err);
    }
  }

  return callClaudeConversation(req, fullSystem);
}

// ============================================================================
// ACTION REQUEST — Execute workspace action + interpret result
// ============================================================================

async function handleActionRequest(
  req: CiroRequest,
  contextString: string,
): Promise<CiroResponse> {
  const actionMatch = resolveWorkspaceAction(req.message);

  if (!actionMatch.found || !actionMatch.action) {
    // Can't match an action — fall back to conversation
    return handleConversation(req, contextString);
  }

  const matched = actionMatch.action;
  console.log(`[Ciro] Action: ${matched.id} (${matched.displayName})`);

  // Auto-resolve parameters from context
  const params = resolveActionParams(matched, req);

  try {
    const { executeAction } = require('@/lib/workspace/executor');
    require('@/lib/workspace/actions');

    const result = await executeAction(matched.id, {
      canvasId: req.canvasId || '',
      userId: req.userId || '',
      params,
    });

    if (!result.success) {
      // Failed — ask conversationally instead
      return handleConversation(req, contextString);
    }

    // ── Key step: LLM interprets the raw result as domain narrative ──
    const humanResponse = await interpretResult(req, contextString, matched, result);

    return {
      response: humanResponse,
      actionExecuted: {
        actionId: matched.id,
        success: true,
        data: result.data,
      },
    };
  } catch (err) {
    console.error(`[Ciro] Action failed:`, err);
    return handleConversation(req, contextString);
  }
}

/**
 * The LLM turns raw action data into a domain-aware conversation.
 * This is what makes Ciro say "23 devices stopped" instead of "47% null".
 */
async function interpretResult(
  req: CiroRequest,
  contextString: string,
  action: any,
  result: any,
): Promise<string> {
  const interpretPrompt = `${CIRO_SYSTEM_PROMPT}

${contextString}

I just ran "${action.displayName}" and got this raw result:

<raw_result>
${JSON.stringify(result.data, null, 2)}
</raw_result>

The user said: "${req.message}"

Turn this into a conversational response about their ACTUAL DATA.
Remember: NO technical metrics. Talk about the real things — the entities, the events, the meaning.
Then offer to do something useful next (report, alert, workflow, deeper analysis).
2-5 sentences.`;

  // Try Gemini (fast + cheap for interpretation)
  const geminiKey = process.env.GOOGLE_AI_API_KEY || process.env.GEMINI_API_KEY;
  if (geminiKey) {
    try {
      const model = process.env.CIRO_CONVERSATION_MODEL || 'gemini-2.0-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiKey}`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: interpretPrompt }] },
          contents: [{ role: 'user', parts: [{ text: 'Interpret the result.' }] }],
          generationConfig: { temperature: 0.7, maxOutputTokens: 512 },
        }),
      });
      if (resp.ok) {
        const data = await resp.json();
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text) return text.trim();
      }
    } catch {}
  }

  // Fallback: Claude
  const apiKey = process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY;
  if (apiKey) {
    try {
      const resp = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: 'claude-sonnet-4-20250514',
          max_tokens: 512,
          system: interpretPrompt,
          messages: [{ role: 'user', content: 'Interpret the result.' }],
        }),
      });
      if (resp.ok) {
        const data = await resp.json();
        const text = data.content?.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
        if (text) return text.trim();
      }
    } catch {}
  }

  // Last fallback: the raw ciroSummary from the executor
  return result.ciroSummary || result.summary;
}

// ============================================================================
// PARAMETER RESOLUTION — Auto-fill from context
// ============================================================================

function resolveActionParams(action: any, req: CiroRequest): Record<string, any> {
  const params: Record<string, any> = {};
  const lower = req.message.toLowerCase();
  const actionParams: any[] = action.params || [];

  // ── Resolve typeName ──
  if (actionParams.some((p: any) => p.name === 'typeName')) {
    // Check if user mentioned a type name
    for (const tp of req.context.typeProfiles || []) {
      if (lower.includes(tp.name.toLowerCase())) {
        params.typeName = tp.name;
        break;
      }
    }
    // Fallback: first affected type from evaluation
    if (!params.typeName) {
      const affected = req.context.evaluation?.affectedTypes;
      if (affected?.length) params.typeName = affected[0];
    }
    // Last resort: first type profile
    if (!params.typeName && req.context.typeProfiles?.length) {
      params.typeName = req.context.typeProfiles[0].name;
    }
  }

  // ── Resolve fieldName ──
  if (actionParams.some((p: any) => p.name === 'fieldName')) {
    const allFields = (req.context.typeProfiles || []).flatMap(
      tp => (tp.schema?.columns || []).map((c: any) => c.name).filter(Boolean)
    );
    for (const field of allFields) {
      if (lower.includes(field.toLowerCase())) {
        params.fieldName = field;
        break;
      }
    }
  }

  return params;
}

// ============================================================================
// LLM CALLS
// ============================================================================

async function callGemini(
  apiKey: string,
  req: CiroRequest,
  systemPrompt: string,
): Promise<CiroResponse | null> {
  const model = process.env.CIRO_CONVERSATION_MODEL || 'gemini-2.0-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

  const contents = [
    ...req.conversationHistory.map(m => ({
      role: m.role === 'user' ? 'user' : 'model',
      parts: [{ text: m.content }],
    })),
    { role: 'user', parts: [{ text: req.message }] },
  ];

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig: { temperature: 0.7, maxOutputTokens: 1024 },
    }),
  });

  if (!response.ok) return null;

  const data = await response.json();
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
  return text ? { response: text.trim() } : null;
}

async function callClaudeConversation(
  req: CiroRequest,
  systemPrompt: string,
): Promise<CiroResponse> {
  const apiKey = process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY;
  if (!apiKey) {
    return { response: 'Estoy teniendo problemas de conexión. Inténtalo de nuevo.' };
  }

  try {
    const messages = [
      ...req.conversationHistory.map(m => ({
        role: m.role === 'user' ? 'user' as const : 'assistant' as const,
        content: m.content,
      })),
      { role: 'user' as const, content: req.message },
    ];

    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: process.env.CIRO_CONVERSATION_MODEL || 'claude-sonnet-4-20250514',
        max_tokens: 1024,
        temperature: 0.7,
        system: systemPrompt,
        messages,
      }),
    });

    if (!response.ok) return { response: 'Problema técnico. ¿Puedes intentarlo de nuevo?' };

    const data = await response.json();
    const text = data.content
      ?.filter((b: any) => b.type === 'text')
      .map((b: any) => b.text)
      .join('') || '';

    return { response: text.trim() || 'Dime en qué puedo ayudarte.' };
  } catch {
    return { response: 'Problema de conexión. Inténtalo de nuevo.' };
  }
}

// ============================================================================
// WORKFLOW MODIFICATION (3-Layer Constrained)
// ============================================================================

async function handleWorkflowModification(
  req: CiroRequest,
  contextString: string,
): Promise<CiroResponse> {
  const apiKey = process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY;
  if (!apiKey) {
    return { response: 'No puedo modificar workflows ahora — la API no está configurada.' };
  }

  try {
    // LAYER 1: Pre-filter
    const resolution = preFilterTools(req);

    // LAYER 2: Compact schema
    const toolBlock = buildToolPromptBlock(resolution);

    const stepsStr = req.context.workflow.steps.length > 0
      ? req.context.workflow.steps.map((s, i) =>
          `  Step ${i + 1} [id=${s.id}]: ${s.nodeName} — ${s.description}`
        ).join('\n')
      : '  (empty)';

    const domainCtx = [
      req.context.narrative.identity,
      req.context.evaluation.title,
      `Affected: ${req.context.evaluation.affectedTypes.join(', ')}`,
    ].join('\n');

    const prompt = `${toolBlock}\n<current_workflow>\n${stepsStr}\n</current_workflow>\n<data_context>\n${domainCtx}\n</data_context>\n<conversation>\n${req.conversationHistory.slice(-4).map(m => `${m.role}: ${m.content}`).join('\n')}\n</conversation>\nUser: "${req.message}"\n\nRespond with JSON. ONLY use tools from <tools>.`;

    const raw = await callClaudeEditor(apiKey, prompt);
    if (!raw) return { response: 'No pude procesar el cambio. ¿Podrías reformularlo?' };

    const parsed = parseWorkflowResponse(raw);
    if (!parsed) return { response: 'Entendí tu petición pero tuve un problema. ¿Lo intentamos de nuevo?' };

    // LAYER 3: Post-validation
    if (parsed.updatedSteps?.length) {
      const validation = validateAndCorrectSteps(parsed.updatedSteps);

      if (validation.hasErrors) {
        const retry = await retryWithCorrection(apiKey, prompt, raw, validation.errors);
        if (retry) return retry;
      }

      return {
        response: parsed.conversationalResponse || parsed.detail || 'Listo — workflow actualizado.',
        updatedWorkflow: {
          steps: validation.correctedSteps,
          fullyAutomatable: validation.correctedSteps.every(s => s.automatable),
        },
        workflowUpdate: {
          action: parsed.action || 'modify_step',
          stepId: parsed.stepId,
          detail: parsed.detail || 'Workflow updated',
        },
        ...(parsed.learned?.key ? { learned: parsed.learned } : {}),
      };
    }

    return { response: parsed.conversationalResponse || 'Procesado.' };
  } catch (err) {
    console.error('[Ciro] Workflow error:', err);
    return { response: 'Error al modificar el workflow. Inténtalo de nuevo.' };
  }
}

// ============================================================================
// LAYER 1 — PRE-FILTER
// ============================================================================

interface ToolResolution {
  directMatches: string[];
  alternatives: Array<{
    requested: string;
    suggestions: Array<{ name: string; displayName: string; reason: string }>;
  }>;
  workflowTools: string[];
  allRelevantNodes: string[];
}

function preFilterTools(req: CiroRequest): ToolResolution {
  const mentioned = extractToolMentions(req.message);
  const result: ToolResolution = {
    directMatches: [], alternatives: [], workflowTools: [], allRelevantNodes: [],
  };
  const nodeSet = new Set<string>();

  for (const tool of mentioned) {
    const res = resolveCapability(tool, req.message);
    if (res.found && res.exactMatch) {
      result.directMatches.push(res.exactMatch.name);
      nodeSet.add(res.exactMatch.name);
    } else if (res.alternatives.length > 0) {
      result.alternatives.push({
        requested: tool,
        suggestions: res.alternatives.map(a => ({
          name: a.nodeName, displayName: a.nodeDisplayName, reason: a.reason,
        })),
      });
      nodeSet.add(res.alternatives[0].nodeName);
    }
  }

  for (const step of req.context.workflow.steps) {
    if (step.nodeName && !nodeSet.has(step.nodeName)) {
      result.workflowTools.push(step.nodeName);
      nodeSet.add(step.nodeName);
    }
  }

  nodeSet.add('n8n-nodes-base.httpRequest');
  result.allRelevantNodes = Array.from(nodeSet);
  return result;
}

// ============================================================================
// LAYER 2 — COMPACT SCHEMA
// ============================================================================

function buildToolPromptBlock(resolution: ToolResolution): string {
  const schema = buildCompactToolSchema(resolution.allRelevantNodes);
  let block = `<tools>\n${JSON.stringify(schema, null, 2)}\n</tools>`;

  if (resolution.alternatives.length > 0) {
    const lines = resolution.alternatives.map(alt =>
      `  "${alt.requested}" → Use: ${alt.suggestions.map(s => `${s.displayName} (${s.name})`).join(', ')}`
    );
    block += `\n<alternatives>\n${lines.join('\n')}\n</alternatives>`;
  }
  return block;
}

// ============================================================================
// LAYER 3 — POST-VALIDATION
// ============================================================================

function validateAndCorrectSteps(steps: any[]): { hasErrors: boolean; errors: string[]; correctedSteps: WorkflowStepContext[] } {
  const errors: string[] = [];
  const corrected: WorkflowStepContext[] = [];

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (!step.actionId) { errors.push(`Step ${i + 1}: missing actionId`); continue; }

    const valid = validateActionId(step.actionId);
    if (!valid) {
      // Try recovering from nodeName
      const nodeValid = step.nodeName ? validateNodeName(step.nodeName) : null;
      if (nodeValid) {
        const node = getNodeByName(step.nodeName);
        if (node?.actions.length) {
          errors.push(`Step ${i + 1}: corrected actionId`);
          corrected.push({
            id: step.id || `step_${i + 1}`, index: i,
            actionId: node.actions[0].actionId, nodeName: nodeValid,
            description: step.description || '', automatable: step.automatable ?? true,
            domain: node.domain,
          });
          continue;
        }
      }
      errors.push(`Step ${i + 1}: invalid actionId "${step.actionId}"`);
      continue;
    }

    corrected.push({
      id: step.id || `step_${i + 1}`, index: i,
      actionId: valid.actionId, nodeName: valid.nodeName,
      description: step.description || '', automatable: step.automatable ?? true,
      domain: step.domain || getNodeByName(valid.nodeName)?.domain || 'unknown',
    });
  }

  return { hasErrors: errors.length > 0, errors, correctedSteps: corrected };
}

async function retryWithCorrection(
  apiKey: string, prompt: string, prevResponse: string, errors: string[],
): Promise<CiroResponse | null> {
  const retryPrompt = `${prompt}\n<previous_attempt>\n${prevResponse}\n</previous_attempt>\n<errors>\n${errors.join('\n')}\nFix these. ONLY use tools from <tools>.\n</errors>`;

  const raw = await callClaudeEditor(apiKey, retryPrompt);
  if (!raw) return null;
  const parsed = parseWorkflowResponse(raw);
  if (!parsed?.updatedSteps) return null;
  const v = validateAndCorrectSteps(parsed.updatedSteps);
  if (!v.correctedSteps.length) return null;

  return {
    response: parsed.conversationalResponse || 'Listo.',
    updatedWorkflow: { steps: v.correctedSteps, fullyAutomatable: v.correctedSteps.every(s => s.automatable) },
    workflowUpdate: { action: parsed.action || 'modify_step', stepId: parsed.stepId, detail: parsed.detail || 'Updated' },
  };
}

// ============================================================================
// CLAUDE EDITOR
// ============================================================================

async function callClaudeEditor(apiKey: string, prompt: string): Promise<string | null> {
  const resp = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model: process.env.CIRO_EDITOR_MODEL || 'claude-sonnet-4-20250514',
      max_tokens: 2048, temperature: 0.1,
      system: CIRO_WORKFLOW_PROMPT,
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  if (!resp.ok) return null;
  const data = await resp.json();
  return data.content?.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('') || null;
}

// ============================================================================
// TOOL MENTION EXTRACTION
// ============================================================================

function extractToolMentions(message: string): string[] {
  const lower = message.toLowerCase();
  const mentions = new Set<string>();

  const patterns = [
    /\b(?:use|usa|usar|add|añade|with|con|via|por)\s+(\w+(?:\s+\w+)?)/gi,
    /\b(?:change|cambia|switch|swap|replace|reemplaza)\s+(?:to|a|por|with)\s+(\w+(?:\s+\w+)?)/gi,
  ];
  for (const p of patterns) {
    let m;
    while ((m = p.exec(message)) !== null) {
      const c = m[1].trim().toLowerCase();
      if (!NOISE.has(c) && c.length > 1) mentions.add(c);
    }
  }

  const terms = getAllServiceTerms();
  for (const t of terms) { if (lower.includes(t)) mentions.add(t); }
  return Array.from(mentions);
}

const NOISE = new Set([
  'a', 'an', 'the', 'this', 'that', 'it', 'is', 'are', 'step', 'workflow',
  'data', 'something', 'un', 'una', 'el', 'la', 'los', 'las', 'esto',
  'paso', 'flujo', 'dato', 'algo', 'nodo', 'node', 'al', 'del',
]);

// ============================================================================
// HELPERS
// ============================================================================

function parseWorkflowResponse(raw: string): any {
  try {
    return JSON.parse(raw.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim());
  } catch { return null; }
}