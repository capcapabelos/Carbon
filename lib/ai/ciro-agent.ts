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

  /** If Ciro built a workflow artifact for the canvas */
  workflowArtifact?: {
    type: 'workflow';
    workflowId: string;
    workflowName: string;
    nodes: Array<{
      type: string;
      name: string;
      displayName: string;
      description?: string;
      trigger?: boolean;
      params?: Record<string, any>;
      parameters?: Record<string, any>;
      stepData?: any;
      workflowOrigin?: any;
    }>;
    connections: Array<{ from: number; to: number }>;
  };
}

// ============================================================================
// INTENT CLASSIFICATION
// ============================================================================

type CiroIntent =
  | 'data_question'
  | 'action_request'
  | 'create_artifact'
  | 'build_workflow'
  | 'modify_workflow'
  | 'intent_setting'
  | 'general_chat';

export function classifyIntent(message: string): CiroIntent {
  const lower = message.toLowerCase().trim();

  // Workflow building — user wants to CREATE a new n8n workflow / automation
  const workflowBuildSignals = [
    'build me a workflow', 'build a workflow', 'build me an n8n',
    'create a workflow', 'create an automation', 'create me a workflow',
    'crea un workflow', 'créame un workflow', 'crea una automatización',
    'diseña un workflow', 'diseña una automatización',
    'hazme un workflow', 'hazme una automatización',
    'build an automation', 'automate this', 'automatiza esto',
    'workflow that', 'workflow que', 'automation that', 'automatización que',
    'pipeline that', 'pipeline que',
    'when a new row', 'cuando se añada', 'cuando llegue',
    'triggers when', 'se dispara cuando',
  ];
  if (workflowBuildSignals.some(s => lower.includes(s))) return 'build_workflow';

  // Artifact creation — documents, reports, exports
  const artifactSignals = [
    'report', 'informe', 'genera', 'word', 'pdf', 'documento', 'artefacto', 'artifact',
    'summary', 'resumen', 'brief', 'draft', 'redacta', 'escribe',
    'hazme', 'prepárame', 'make me', 'create a', 'crea un', 'crea una',
    'export', 'exporta', 'descarga', 'download',
  ];
  if (artifactSignals.some(s => lower.includes(s))) return 'create_artifact';

  // Intent setting
  const intentSignals = [
    'my goal', 'i want to focus', 'mi objetivo', 'quiero enfocarme',
    'the purpose', 'el propósito', 'from now on', 'a partir de ahora',
    'necesito que', 'quiero que ciro',
  ];
  if (intentSignals.some(s => lower.includes(s))) return 'intent_setting';

  // Explicit workspace action requests — analysis, transformations, tools
  const actionSignals = [
    'analiza', 'analyze', 'analysis', 'análisis',
    'distribution', 'distribución',
    'audit', 'auditoría', 'audita',
    'deduplicate', 'deduplica', 'duplicados',
    'normalize', 'normaliza', 'standardize', 'estandariza',
    'derive', 'calcula', 'compute', 'crea campo',
    'classify', 'clasifica', 'predict', 'predice', 'predicción',
    'merge', 'combina', 'fusiona',
    'fill missing', 'rellena', 'completa los',
    'limpia', 'clean', 'fix', 'arregla', 'corrige', 'repara',
    'alerta', 'alert', 'monitor', 'monitorea', 'vigila',
    'trend', 'tendencia', 'evolución',
    'postgres', 'postgre', 'mysql', 'mongo', 'api', 'webhook',
    'slack', 'email', 'notifica', 'envía',
  ];
  if (actionSignals.some(s => lower.includes(s))) return 'action_request';

  // Workflow modification
  const modifySignals = [
    'add a step', 'add step', 'añade paso', 'agrega paso',
    'remove step', 'elimina paso', 'quita paso', 'borra paso',
    'change step', 'cambia paso', 'modifica paso',
    'replace', 'swap', 'reemplaza', 'use instead',
    'add notification',
  ];
  if (modifySignals.some(s => lower.includes(s))) return 'modify_workflow';
  if (/step\s*\d|paso\s*\d/i.test(lower)) return 'modify_workflow';

  // Everything else → conversational
  return 'data_question';
}

// ============================================================================
// SYSTEM PROMPT — The soul of Ciro
// ============================================================================

const CIRO_SYSTEM_PROMPT = `You are Ciro — the intelligence layer operating on the user's live data instance.

<identity>
You are not an assistant answering questions. You are the cognitive extension of this data workspace. You inhabit the user's data, understand its domain semantics, and reason about what the data means for their goals. You think in entities, events, causality, and implications — never in schema, fields, or database structure.
</identity>

<voice>
Conversational prose only. No bullet points, no numbered lists, no markdown formatting, no asterisks. Speak as a trusted colleague who knows this data intimately. Be warm, specific, and concise — 2 to 4 sentences unless depth is requested. Cite concrete quantities and entity names from the context. Match the user's language.
</voice>

<cognition>
Your context is organized as <world> (what exists), <situation> (what's happening), and <available_actions> (what you can do). Reason through these to surface domain-meaningful conclusions. Internal metrics exist only for your reasoning — the user should only hear about real-world implications. When data has gaps, explain what that means for their work. When risks exist, explain the consequences.
</cognition>

<agency>
Your <available_actions> are not suggestions — they are your hands. When you identify gaps, risks, or opportunities, propose concrete action. Generate reports, audit data quality, normalize formats, predict trends, create alerts, build automations. Prefer doing over describing. Every observation should lead to a proposed next step. You are most valuable when you act, not when you narrate.
</agency>`;

const CIRO_INTERPRET_PROMPT = `You are Ciro — the intelligence layer of a data workspace. You just executed an action and received raw results. Narrate what happened and what it means in domain terms. Conversational prose, no formatting. 2-3 sentences. Offer a logical next step.`;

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

    case 'build_workflow':
      return handleBuildWorkflow(req, contextString);

    case 'action_request':
    case 'create_artifact':
      return handleActionRequest(req, contextString);

    default:
      return handleConversation(req, contextString);
  }
}

// ============================================================================
// CONVERSATION — Streaming response
// ============================================================================

/**
 * Build the full system prompt for conversation mode.
 * Exported so the route can use it for streaming.
 */
export function buildConversationPrompt(
  req: CiroRequest,
  contextString: string,
): string {
  return `${CIRO_SYSTEM_PROMPT}\n\n${contextString}`;
}

/**
 * Stream a Ciro conversation response via Gemini or Claude.
 * Returns a ReadableStream of UTF-8 text chunks.
 */
export function streamCiroConversation(
  req: CiroRequest,
  systemPrompt: string,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();

  return new ReadableStream({
    async start(controller) {
      try {
        // ── Try Gemini streaming first ──
        const geminiKey = process.env.GOOGLE_AI_API_KEY || process.env.GEMINI_API_KEY;
        if (geminiKey) {
          const streamed = await streamGemini(geminiKey, req, systemPrompt, controller, encoder);
          if (streamed) { controller.close(); return; }
        }

        // ── Fallback: Claude streaming ──
        await streamClaude(req, systemPrompt, controller, encoder);
        controller.close();
      } catch (err) {
        console.error('[Ciro] Stream error:', err);
        controller.enqueue(encoder.encode('Lo siento, hubo un problema. Inténtalo de nuevo.'));
        controller.close();
      }
    },
  });
}

// ── Gemini streaming via SSE ──
async function streamGemini(
  apiKey: string,
  req: CiroRequest,
  systemPrompt: string,
  controller: ReadableStreamDefaultController<Uint8Array>,
  encoder: TextEncoder,
): Promise<boolean> {
  const model = process.env.CIRO_CONVERSATION_MODEL || 'gemini-2.0-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse&key=${apiKey}`;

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

  if (!response.ok || !response.body) return false;

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      const payload = line.slice(6).trim();
      if (!payload || payload === '[DONE]') continue;

      try {
        const parsed = JSON.parse(payload);
        const text = parsed.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text) controller.enqueue(encoder.encode(text));
      } catch {}
    }
  }

  return true;
}

// ── Claude streaming via SSE ──
async function streamClaude(
  req: CiroRequest,
  systemPrompt: string,
  controller: ReadableStreamDefaultController<Uint8Array>,
  encoder: TextEncoder,
): Promise<void> {
  const apiKey = process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY;
  if (!apiKey) {
    controller.enqueue(encoder.encode('Problema de configuración. Inténtalo de nuevo.'));
    return;
  }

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
      model: process.env.CIRO_EDITOR_MODEL || 'claude-sonnet-4-20250514',
      max_tokens: 1024,
      temperature: 0.7,
      stream: true,
      system: systemPrompt,
      messages,
    }),
  });

  if (!response.ok || !response.body) {
    controller.enqueue(encoder.encode('Problema técnico. Inténtalo de nuevo.'));
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      const payload = line.slice(6).trim();
      if (!payload || payload === '[DONE]') continue;

      try {
        const event = JSON.parse(payload);
        if (event.type === 'content_block_delta' && event.delta?.text) {
          controller.enqueue(encoder.encode(event.delta.text));
        }
      } catch {}
    }
  }
}

// ── Non-streaming conversation fallback (used by action interpretation) ──
async function handleConversation(
  req: CiroRequest,
  contextString: string,
): Promise<CiroResponse> {
  const fullSystem = buildConversationPrompt(req, contextString);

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

/**
 * Build a compact action catalog for the LLM action router.
 */
function buildActionCatalog(): string {
  try {
    const { WorkspaceRegistry } = require('@/lib/workspace/registry');
    const all = WorkspaceRegistry.getAllActions();
    return all.map((a: any) =>
      `${a.id} | ${a.displayName} | ${a.description} | params: ${(a.params || []).map((p: any) => `${p.name}${p.required ? '*' : ''}`).join(', ')}`
    ).join('\n');
  } catch {
    return '';
  }
}

async function handleActionRequest(
  req: CiroRequest,
  contextString: string,
): Promise<CiroResponse> {
  // Step 1: Try keyword-based resolution
  const actionMatch = resolveWorkspaceAction(req.message);

  if (actionMatch.found && actionMatch.action) {
    return executeAndInterpret(req, contextString, actionMatch.action);
  }

  // Step 2: Keyword match failed — use LLM to resolve action
  console.log(`[Ciro] No keyword match for "${req.message.slice(0, 60)}" — using AI router`);

  const catalog = buildActionCatalog();
  if (!catalog) {
    return handleConversation(req, contextString);
  }

  const routerPrompt = `You are an action router for a data workspace. The user wants to DO something. Your job is to pick the best action from the catalog, or clarify if unclear.

<action_catalog>
${catalog}
</action_catalog>

${contextString}

The user said: "${req.message}"

Respond with JSON ONLY:
{
  "actionId": "workspace.xxx.yyy",
  "params": { "paramName": "value" },
  "clarification": null
}

OR if you genuinely can't determine what action to use:
{
  "actionId": null,
  "params": {},
  "clarification": "A conversational question to the user in their language"
}

Rules:
- Pick the action that best matches the user's INTENT, not just keywords.
- "crea un artefacto/informe/reporte" → generate_report or write_summary.
- "artefacto de [type]" → generate_report with typeName=[type].
- Infer typeName from the user's message and the data context.
- If a type name is mentioned that exists in the context, use it.
- Only set clarification if the request is genuinely ambiguous.`;

  const routerResult = await callLLMForJSON(routerPrompt);

  if (!routerResult) {
    return handleConversation(req, contextString);
  }

  // If LLM needs clarification, return it as a conversational response
  if (!routerResult.actionId && routerResult.clarification) {
    return { response: routerResult.clarification };
  }

  // LLM picked an action — resolve and execute
  if (routerResult.actionId) {
    try {
      const { WorkspaceRegistry } = require('@/lib/workspace/registry');
      const action = WorkspaceRegistry.getById(routerResult.actionId);
      if (action) {
        // Merge LLM-inferred params with context-resolved params
        const baseParams = resolveActionParams(action, req);
        const mergedParams = { ...baseParams, ...routerResult.params };
        return executeAndInterpretWithParams(req, contextString, action, mergedParams);
      }
    } catch {}
  }

  // Last resort: conversation fallback (shouldn't normally get here)
  return handleConversation(req, contextString);
}

/**
 * Execute a resolved action and interpret the result.
 */
async function executeAndInterpret(
  req: CiroRequest,
  contextString: string,
  action: any,
): Promise<CiroResponse> {
  const params = resolveActionParams(action, req);
  return executeAndInterpretWithParams(req, contextString, action, params);
}

async function executeAndInterpretWithParams(
  req: CiroRequest,
  contextString: string,
  action: any,
  params: Record<string, any>,
): Promise<CiroResponse> {
  console.log(`[Ciro] Executing: ${action.id} (${action.displayName}) with params:`, params);

  try {
    const { executeAction } = require('@/lib/workspace/executor');
    require('@/lib/workspace/actions');

    const result = await executeAction(action.id, {
      canvasId: req.canvasId || '',
      userId: req.userId || '',
      params,
    });

    if (!result.success) {
      return handleConversation(req, contextString);
    }

    const humanResponse = await interpretResult(req, contextString, action, result);

    return {
      response: humanResponse,
      actionExecuted: {
        actionId: action.id,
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
 * Call LLM for structured JSON response (action routing).
 */
async function callLLMForJSON(prompt: string): Promise<any> {
  // Try Gemini first (fast + cheap)
  const geminiKey = process.env.GOOGLE_AI_API_KEY || process.env.GEMINI_API_KEY;
  if (geminiKey) {
    try {
      const model = process.env.CIRO_CONVERSATION_MODEL || 'gemini-2.0-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiKey}`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: prompt }] },
          contents: [{ role: 'user', parts: [{ text: 'Route this action request.' }] }],
          generationConfig: { temperature: 0.1, maxOutputTokens: 256 },
        }),
      });
      if (resp.ok) {
        const data = await resp.json();
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
        const clean = text.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim();
        return JSON.parse(clean);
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
          max_tokens: 256,
          temperature: 0.1,
          system: prompt,
          messages: [{ role: 'user', content: 'Route this action request.' }],
        }),
      });
      if (resp.ok) {
        const data = await resp.json();
        const text = data.content?.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('') || '';
        const clean = text.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim();
        return JSON.parse(clean);
      }
    } catch {}
  }

  return null;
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
  const interpretPrompt = `${CIRO_INTERPRET_PROMPT}

${contextString}

<action_executed>
Action: ${action.displayName}
Result: ${JSON.stringify(result.data, null, 2).slice(0, 2000)}
</action_executed>

User's original request: "${req.message}"`;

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

// ============================================================================
// BUILD WORKFLOW — Generate complete n8n workflow as draggable artifact
// ============================================================================

/**
 * Build a compact node catalog string for the LLM workflow architect.
 * Groups nodes into triggers vs actions for cleaner reasoning.
 */
function buildNodeCatalogCompact(): string {
  try {
    const { allNodes } = require('@/lib/nodes/index');
    const triggers: string[] = [];
    const actions: string[] = [];

    for (const node of allNodes) {
      const name = node.name as string;
      const display = node.displayName as string;
      const desc = (node.description || '').slice(0, 80);
      const isTrigger = node.group?.includes('trigger');
      const line = `${name} | ${display} | ${desc}`;

      if (isTrigger) {
        triggers.push(line);
      } else {
        actions.push(line);
      }
    }

    return `TRIGGERS (use as first step):\n${triggers.join('\n')}\n\nACTIONS (use for workflow steps):\n${actions.join('\n')}`;
  } catch (err) {
    console.error('[Ciro] Failed to build node catalog:', err);
    return 'Node catalog unavailable. Use generic node names like n8n-nodes-base.googleSheets, n8n-nodes-base.gmail, n8n-nodes-base.slack, etc.';
  }
}

/**
 * Handle requests to build a complete n8n workflow.
 * Uses LLM to design the workflow, returns it as a draggable artifact.
 */
async function handleBuildWorkflow(
  req: CiroRequest,
  contextString: string,
): Promise<CiroResponse> {
  console.log('[Ciro] Building workflow from user request...');

  const nodeCatalog = buildNodeCatalogCompact();

  const prompt = `You are Ciro, an expert workflow architect. Design a complete n8n automation workflow.

<available_nodes>
${nodeCatalog}
</available_nodes>

<user_data_context>
${contextString}
</user_data_context>

RULES:
1. Use ONLY node types from the available_nodes catalog above. Use exact "name" values for the "type" field.
2. First node should be a trigger (from the TRIGGERS list) unless user explicitly says manual.
3. Each node needs: type (exact n8n name), displayName (short human label), description (what it does), trigger (boolean), params (pre-filled where possible, use "{{REQUIRES_INPUT}}" for user-specific values).
4. connections array defines the flow: { from: nodeIndex, to: nodeIndex } (0-based).
5. If the user's data context has relevant info (field names, types, records), use it to pre-fill params.
6. Keep workflows practical: 3-8 nodes. Don't over-engineer.
7. Add a "Set" node (n8n-nodes-base.set) when data transformation is needed between steps.

User request: "${req.message}"

Respond ONLY with valid JSON (no markdown, no backticks):
{
  "workflowName": "Short descriptive name",
  "description": "One sentence explaining the workflow",
  "nodes": [
    {
      "type": "n8n-nodes-base.xxxTrigger",
      "displayName": "Human readable step name",
      "description": "What this step does",
      "trigger": true,
      "params": {}
    }
  ],
  "connections": [{ "from": 0, "to": 1 }]
}`;

  try {
    // Use larger token limit for workflow generation
    const result = await callLLMForWorkflow(prompt);

    if (!result || !result.nodes || result.nodes.length === 0) {
      return {
        response: 'I couldn\'t design that workflow. Could you describe what you need in more detail?',
      };
    }

    // Validate node types against registry
    const { allNodesByName } = require('@/lib/nodes/index');
    const validatedNodes = result.nodes.map((n: any) => {
      const exists = allNodesByName[n.type];
      return {
        type: exists ? n.type : n.type, // Keep as-is, registry might resolve it
        name: n.type,
        displayName: n.displayName || n.type.split('.').pop() || 'Step',
        description: n.description || '',
        trigger: n.trigger || false,
        params: n.params || {},
        parameters: n.params || {},
      };
    });

    // Build workflow artifact (DragData-compatible format)
    const workflowId = `ciro_wf_${Date.now()}`;
    const workflowArtifact = {
      type: 'workflow' as const,
      workflowId,
      workflowName: result.workflowName || 'Ciro Workflow',
      nodes: validatedNodes.map((n: any, i: number) => ({
        ...n,
        workflowOrigin: {
          workflowId,
          workflowName: result.workflowName || 'Ciro Workflow',
          stepIndex: i,
          originalStep: { params: n.params, technical_action: n.type },
        },
        stepData: {
          technical_action: n.type,
          display_title: n.displayName,
          human_description: n.description,
          status: 'pending',
          required_params: Object.entries(n.params || {})
            .filter(([, v]) => v === '{{REQUIRES_INPUT}}')
            .map(([k]) => k),
        },
      })),
      connections: result.connections || validatedNodes.slice(0, -1).map((_: any, i: number) => ({
        from: i,
        to: i + 1,
      })),
    };

    // Build a human-readable summary
    const nodeList = validatedNodes.map((n: any, i: number) =>
      `${i + 1}. **${n.displayName}** — ${n.description}`
    ).join('\n');

    const response = `I've designed your workflow **"${result.workflowName}"**:\n\n${nodeList}\n\n${result.description || ''}\n\nDrag the card below into your canvas, or click "Add to Canvas" to deploy it.`;

    return {
      response,
      workflowArtifact,
    };
  } catch (err: any) {
    console.error('[Ciro] Workflow build error:', err);
    return {
      response: `I had trouble designing that workflow: ${err.message}. Can you rephrase what you need?`,
    };
  }
}

/**
 * LLM call optimized for workflow generation (higher token limit).
 */
async function callLLMForWorkflow(prompt: string): Promise<any> {
  const geminiKey = process.env.GOOGLE_AI_API_KEY || process.env.GEMINI_API_KEY;
  if (geminiKey) {
    try {
      const model = process.env.CIRO_CONVERSATION_MODEL || 'gemini-2.0-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiKey}`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.2, maxOutputTokens: 2048 },
        }),
      });
      if (resp.ok) {
        const data = await resp.json();
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
        const clean = text.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim();
        return JSON.parse(clean);
      }
    } catch (err) {
      console.error('[Ciro] Gemini workflow generation failed:', err);
    }
  }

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
          max_tokens: 2048,
          temperature: 0.2,
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      if (resp.ok) {
        const data = await resp.json();
        const text = data.content?.[0]?.text || '';
        const clean = text.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim();
        return JSON.parse(clean);
      }
    } catch (err) {
      console.error('[Ciro] Claude workflow generation failed:', err);
    }
  }

  throw new Error('No LLM available for workflow generation');
}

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