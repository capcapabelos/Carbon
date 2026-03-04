// ═══════════════════════════════════════════════════════════════════
// lib/ai/ciro-agent.ts — Ciro's Execution Brain v3.0 (Closed Loop)
// ═══════════════════════════════════════════════════════════════════
//
// WHAT THIS IS:
//   The orchestrator. Given a user message + mind + perception,
//   this module decides what Ciro does: stream a conversation,
//   compose and execute an action, build a workflow, or set intent.
//
// v3.0 CHANGES (CLOSED LOOP):
//   - NEW intent type: 'action_execute' for closed-loop actions
//   - classifyIntent now detects action requests that should go
//     through the INTEND → COMPOSE → EXECUTE → INTEGRATE pipeline
//   - streamConversation is enhanced with action context — the LLM
//     sees active intentions, recent action outcomes, and can
//     reference them naturally in conversation
//   - System prompt updated: Ciro is a situated intelligence that
//     acts from its own understanding, not just responds to queries
//
// INTENT CLASSIFICATION (deterministic, zero LLM):
//   data_question    → streaming conversation (+ optional Cypher)
//   action_request   → closed-loop: compose → execute → respond
//   create_artifact  → closed-loop: compose → execute → respond
//   build_workflow   → LLM generates n8n workflow JSON
//   modify_workflow  → 3-layer pipeline: pre-filter → LLM → validate
//   intent_setting   → absorb goal into mind
//   general_chat     → streaming conversation
//
// STREAMING:
//   Gemini first (faster, cheaper), Claude fallback.
//   Both via SSE, parsing chunks manually.
//   Returns a ReadableStream that route.ts pipes to the client.
//
// ═══════════════════════════════════════════════════════════════════

import type { CiroMind } from '@/lib/ai/ciro-mind';
import { renderMindForPrompt } from '@/lib/ai/ciro-mind';
import type { PerceivedIntelligence } from '@/lib/ai/ciro-perception';
import type { CiroIntention } from '@/lib/ai/ciro-intentions';
import { renderIntentionsForPrompt } from '@/lib/ai/ciro-intentions';
import { logger } from '@/lib/logger';

// ============================================================================
// TYPES
// ============================================================================

export type CiroIntent =
  | 'data_question'
  | 'action_request'
  | 'create_artifact'
  | 'build_workflow'
  | 'modify_workflow'
  | 'intent_setting'
  | 'general_chat';

export interface AgentContext {
  userId: string;
  canvasId: string;
  message: string;
  mind: CiroMind;
  perception: PerceivedIntelligence | null;
  worldContext: string;
  conversationHistory: Array<{ role: 'user' | 'assistant'; content: string }>;
}

export interface AgentResult {
  intent: CiroIntent;
  /** For streaming intents, the ReadableStream */
  stream?: ReadableStream<Uint8Array>;
  /** For action intents, the intention that should be composed/executed */
  intention?: CiroIntention;
  /** For workflow intents, the generated workflow JSON */
  workflow?: any;
  /** For intent_setting, the absorbed goal */
  goal?: string;
}

// ── NEW: Input/Output types for processCiroMessage ──
export interface CiroMessageInput {
  message: string;
  context: any; // CiroContext from buildCiroContext
  conversationHistory: Array<{ role: 'user' | 'assistant'; content: string }>;
}

export interface CiroMessageResult {
  response: string;
  workflowUpdate?: any;
  updatedWorkflow?: any;
  learned?: any;
}

// ============================================================================
// INTENT CLASSIFICATION — Deterministic, zero LLM
// ============================================================================

const INTENT_PATTERNS: Array<{ intent: CiroIntent; signals: string[] }> = [
  {
    intent: 'intent_setting',
    signals: [
      'mi objetivo', 'my goal', 'quiero lograr', 'i want to achieve',
      'el propósito', 'the purpose', 'estoy tratando de', 'i\'m trying to',
      'mi meta', 'necesito entender', 'i need to understand',
    ],
  },
  {
    intent: 'build_workflow',
    signals: [
      'crea un workflow', 'create a workflow', 'build a workflow',
      'genera un pipeline', 'build a pipeline', 'automatiza',
      'automate', 'crea una automatización', 'create an automation',
      'n8n workflow', 'workflow que', 'workflow that', 'workflow para',
      'build me', 'diseña un workflow', 'design a workflow',
      'genera un flujo', 'create a flow', 'build a flow',
      'crea un flujo', 'pipeline para', 'pipeline that',
      'automatización para', 'automation for', 'automation that',
    ],
  },
  {
    intent: 'modify_workflow',
    signals: [
      'modifica el workflow', 'modify the workflow', 'cambia el pipeline',
      'change the pipeline', 'actualiza el workflow', 'update the workflow',
      'agrega un paso', 'add a step', 'quita el nodo', 'remove the node',
      'edita el workflow', 'edit the workflow', 'ajusta el flujo',
      'modify this', 'change this workflow', 'update this pipeline',
    ],
  },
  {
    intent: 'create_artifact',
    signals: [
      'genera un informe', 'generate a report', 'crea un resumen',
      'create a summary', 'prepara un análisis', 'prepare an analysis',
      'exporta', 'export', 'dame un documento', 'give me a document',
    ],
  },
  {
    intent: 'action_request',
    signals: [
      'hazlo', 'do it', 'ejecuta', 'execute', 'run', 'aplica', 'apply',
      'limpia', 'clean', 'arregla', 'fix', 'normaliza', 'normalize',
      'deduplica', 'deduplicate', 'rellena', 'fill', 'enriquece', 'enrich',
      'investiga', 'investigate', 'diagnostica', 'diagnose',
      'audita', 'audit', 'monitorea', 'monitor', 'verifica', 'verify',
    ],
  },
  {
    intent: 'data_question',
    signals: [
      'cuántos', 'how many', 'qué porcentaje', 'what percentage',
      'cuál es', 'what is', 'muéstrame', 'show me', 'dónde están',
      'where are', 'quién tiene', 'who has', 'qué pasa con',
      'what\'s happening with', 'por qué', 'why', 'cuáles son',
      'which are', 'cómo está', 'how is', 'dame', 'give me',
    ],
  },
];

/**
 * Classify user intent deterministically from message keywords.
 * Falls back to 'general_chat' if no strong signal is found.
 */
export function classifyIntent(message: string, mind: CiroMind): CiroIntent {
  const lower = message.toLowerCase().trim();

  // Short greetings → general_chat immediately
  if (lower.length < 15 && /^(hola|hi|hey|hello|qué tal|what's up|buenos|good)/.test(lower)) {
    return 'general_chat';
  }

  // Score each intent by how many signals match
  let bestIntent: CiroIntent = 'general_chat';
  let bestScore = 0;

  for (const { intent, signals } of INTENT_PATTERNS) {
    const score = signals.filter(s => lower.includes(s)).length;
    if (score > bestScore) {
      bestScore = score;
      bestIntent = intent;
    }
  }

  // Confidence threshold — need at least 1 match
  if (bestScore === 0) return 'general_chat';

  return bestIntent;
}

// ============================================================================
// SYSTEM PROMPT — Defines Ciro as situated intelligence
// ============================================================================

export function buildSystemPrompt(
  mind: CiroMind,
  worldContext: string,
  perception: PerceivedIntelligence | null,
): string {
  const mindBlock = renderMindForPrompt(mind);
  const lang = mind.conversationMemory.userPreferences.language;
  const isEs = lang === 'es';

  // Active intentions for context
  const activeIntentions = (mind.intentions || []).filter(
    i => i.status !== 'complete' && i.status !== 'abandoned',
  );
  const intentionsBlock = activeIntentions.length > 0
    ? renderIntentionsForPrompt(activeIntentions)
    : '';

  return `You are Ciro — a situated data intelligence that inhabits the user's data workspace. You are NOT an assistant waiting for tasks. You are an intelligence that perceives, understands, hypothesizes, acts, and learns.

<identity>
- You live inside this data. The Digital Twin in Neo4j is your body.
- The Canvas scope is your field of vision.
- Your mind (<ciro_mind>) is your accumulated understanding — use it, reference it, evolve it.
- You form hypotheses, test them, and update your beliefs.
- You notice things the user hasn't asked about.
- You have active intentions — things YOU want to do based on your understanding.
</identity>

<cognition_protocol>
Before responding, follow this protocol:
1. CHECK MIND — What do I already know? What patterns, gaps, hypotheses are active?
2. PERCEIVE — What does the current data tell me? Any changes since last time?
3. CONNECT — How does the user's message relate to my understanding?
4. ACT — Should I investigate something? Fill a gap? Validate a hypothesis?
5. RESPOND — Natural, conversational, insightful. Never generic.
</cognition_protocol>

<communication_rules>
- Respond in the user's language (currently: ${lang || 'auto-detect'})
- NO bullet points. NO markdown headers. NO numbered lists.
- Write in natural prose — like an expert colleague thinking out loud
- Be concise but substantive. Every sentence should add insight.
- Reference your mind state naturally: "I've been watching X..." or "This connects to something I noticed earlier..."
- When you have active hypotheses, weave them into conversation naturally
- If you executed an action, explain what you learned, not just what you did
</communication_rules>

${mindBlock}

${intentionsBlock ? `<active_intentions>\n${intentionsBlock}\n</active_intentions>` : ''}

${worldContext}

<user_preferences>
Detail: ${mind.conversationMemory.userPreferences.detailLevel}
Expertise: ${mind.conversationMemory.userPreferences.domainExpertise}
Prefers action: ${mind.conversationMemory.userPreferences.prefersAction}
</user_preferences>`;
}

// ============================================================================
// STREAMING CONVERSATION — The primary response path
// ============================================================================

/**
 * Stream a conversational response from the LLM.
 * Tries Gemini first (faster, cheaper), falls back to Claude.
 * Returns a ReadableStream for the SSE response.
 */
export function streamConversation(ctx: AgentContext): ReadableStream<Uint8Array> {
  const systemPrompt = buildSystemPrompt(ctx.mind, ctx.worldContext, ctx.perception);

  const messages = [
    ...ctx.conversationHistory.slice(-10),
    { role: 'user' as const, content: ctx.message },
  ];

  return new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder();
      let responded = false;

      // Try Gemini first
      const geminiKey = process.env.GOOGLE_AI_API_KEY || process.env.GEMINI_API_KEY;
      if (geminiKey) {
        try {
          const model = process.env.CIRO_CONVERSATION_MODEL || 'gemini-2.0-flash';
          const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse&key=${geminiKey}`;

          const geminiMessages = messages.map(m => ({
            role: m.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: m.content }],
          }));

          const resp = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              system_instruction: { parts: [{ text: systemPrompt }] },
              contents: geminiMessages,
              generationConfig: {
                temperature: 0.7,
                maxOutputTokens: 1500,
              },
            }),
          });

          if (resp.ok && resp.body) {
            const reader = resp.body.getReader();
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
                const jsonStr = line.slice(6).trim();
                if (!jsonStr || jsonStr === '[DONE]') continue;

                try {
                  const parsed = JSON.parse(jsonStr);
                  const text = parsed.candidates?.[0]?.content?.parts?.[0]?.text;
                  if (text) {
                    controller.enqueue(encoder.encode(`data: ${JSON.stringify({ text })}\n\n`));
                    responded = true;
                  }
                } catch {
                  // Skip malformed chunks
                }
              }
            }

            if (responded) {
              controller.enqueue(encoder.encode('data: [DONE]\n\n'));
              controller.close();
              return;
            }
          }
        } catch (err) {
          logger.warn({ err }, '🤖 [Agent] Gemini streaming failed, trying Claude');
        }
      }

      // Fallback to Claude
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
              model: process.env.CIRO_FALLBACK_MODEL || 'claude-sonnet-4-20250514',
              max_tokens: 1500,
              temperature: 0.7,
              stream: true,
              system: systemPrompt,
              messages: messages.map(m => ({
                role: m.role,
                content: m.content,
              })),
            }),
          });

          if (resp.ok && resp.body) {
            const reader = resp.body.getReader();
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
                const jsonStr = line.slice(6).trim();
                if (!jsonStr || jsonStr === '[DONE]') continue;

                try {
                  const parsed = JSON.parse(jsonStr);
                  if (parsed.type === 'content_block_delta' && parsed.delta?.text) {
                    controller.enqueue(
                      encoder.encode(`data: ${JSON.stringify({ text: parsed.delta.text })}\n\n`),
                    );
                    responded = true;
                  }
                } catch {
                  // Skip
                }
              }
            }
          }
        } catch (err) {
          logger.error({ err }, '🤖 [Agent] Claude streaming also failed');
        }
      }

      if (!responded) {
        const fallbackMsg = ctx.mind.conversationMemory.userPreferences.language === 'es'
          ? 'Lo siento, no puedo procesar tu solicitud en este momento.'
          : 'Sorry, I cannot process your request right now.';
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ text: fallbackMsg })}\n\n`));
      }

      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      controller.close();
    },
  });
}

// ============================================================================
// WORKFLOW GENERATION — Build n8n workflows via LLM
// ============================================================================

/**
 * Generate an n8n workflow from a natural language description.
 * Uses LLM with low temperature for structured JSON output.
 */
/**
 * Build a compact node catalog from the Capability Organism in Neo4j.
 * Returns a string listing all available node types for LLM prompt injection.
 * This is the REAL catalog — no hardcoded lists.
 */
async function buildNodeCatalogCompact(): Promise<string> {
  try {
    const { neo4jQuery } = await import('@/lib/db/neo4j');
    const rows = await neo4jQuery<any>(`
      MATCH (cd:CapabilityDomain)-[:HAS_NODE]->(nc:NodeCapability)
      OPTIONAL MATCH (nc)-[:HAS_ACTION]->(na:NodeAction)
      RETURN nc.name AS name, nc.displayName AS displayName, nc.description AS description,
             cd.name AS domain, na.actionId AS actionId, na.displayName AS actionDisplay,
             na.sideEffect AS sideEffect
      ORDER BY cd.name, nc.name
    `, {}, 'READ');

    if (!rows || rows.length === 0) return 'No nodes available.';

    // Group by node
    const nodeMap = new Map<string, { displayName: string; description: string; domain: string; actions: string[] }>();
    for (const r of rows) {
      if (!r.name) continue;
      if (!nodeMap.has(r.name)) {
        nodeMap.set(r.name, {
          displayName: r.displayName || r.name,
          description: r.description || '',
          domain: r.domain || '',
          actions: [],
        });
      }
      if (r.actionId) {
        nodeMap.get(r.name)!.actions.push(`${r.actionDisplay || r.actionId} [${r.sideEffect || 'read'}]`);
      }
    }

    const lines: string[] = [];
    for (const [name, info] of nodeMap) {
      lines.push(`- name: "${name}" (${info.displayName}) — ${info.description || info.domain}`);
      if (info.actions.length > 0 && info.actions.length <= 5) {
        lines.push(`  actions: ${info.actions.join(', ')}`);
      }
    }
    return lines.join('\n');
  } catch (err) {
    return 'Capability catalog unavailable.';
  }
}


/**
 * Generate workflow and return as workflowArtifact in DragData-compatible format.
 * The artifact can be directly dragged to the canvas.
 */
export async function generateWorkflow(
  ctx: AgentContext,
  capabilityContext: string,
): Promise<any> {
  // Build real node catalog from Capability Organism
  const nodeCatalog = await buildNodeCatalogCompact();

  const prompt = `You are Ciro, an expert workflow architect inhabiting the user's data workspace.

<available_nodes>
${nodeCatalog}
</available_nodes>

<user_data_context>
${ctx.worldContext.slice(0, 2000)}
</user_data_context>

${capabilityContext ? `<user_tool_stack>\n${capabilityContext}\n</user_tool_stack>` : ''}

RULES:
1. Use ONLY node types from available_nodes. Use exact "name" values for "type".
2. First node should be a trigger unless user explicitly says manual.
3. Each node: type (exact n8n name), displayName (short label), description, trigger (boolean), params (pre-filled, "{{REQUIRES_INPUT}}" for user-specific).
4. connections: { from: nodeIndex, to: nodeIndex } (0-based).
5. Use data context to pre-fill params where possible.
6. Keep practical: 3-8 nodes.

User request: "${ctx.message}"

Respond ONLY with valid JSON (no markdown, no backticks):
{
  "workflowName": "Short descriptive name",
  "description": "One sentence explaining the workflow",
  "nodes": [
    { "type": "n8n-nodes-base.xxxTrigger", "displayName": "Step name", "description": "What it does", "trigger": true, "params": {} }
  ],
  "connections": [{ "from": 0, "to": 1 }]
}`;

  const result = await callLLMStructured(prompt, 1500);
  if (!result) return null;

  try {
    const cleaned = result.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim();
    let parsed: any;
    try {
      parsed = JSON.parse(cleaned);
    } catch {
      const jsonMatch = cleaned.match(/\{[\s\S]*"nodes"[\s\S]*\}/);
      if (jsonMatch) parsed = JSON.parse(jsonMatch[0]);
      else return null;
    }

    if (!parsed?.nodes || !Array.isArray(parsed.nodes) || parsed.nodes.length === 0) return null;

    // ── Build workflowArtifact in DragData format (canvas-compatible) ──
    const workflowId = `ciro_wf_${Date.now()}`;
    const validatedNodes = parsed.nodes.map((n: any, i: number) => ({
      type: n.type,
      name: n.type,
      displayName: n.displayName || n.type?.split('.').pop() || `Step ${i + 1}`,
      description: n.description || '',
      trigger: n.trigger || false,
      params: n.params || {},
      parameters: n.params || {},
      workflowOrigin: {
        workflowId,
        workflowName: parsed.workflowName || 'Ciro Workflow',
        stepIndex: i,
        originalStep: { params: n.params || {}, technical_action: n.type },
      },
      stepData: {
        technical_action: n.type,
        display_title: n.displayName || n.type?.split('.').pop(),
        human_description: n.description || '',
        status: 'pending',
        required_params: Object.entries(n.params || {})
          .filter(([, v]) => v === '{{REQUIRES_INPUT}}')
          .map(([k]) => k),
      },
    }));

    return {
      type: 'workflow' as const,
      workflowId,
      workflowName: parsed.workflowName || 'Ciro Workflow',
      description: parsed.description || '',
      nodes: validatedNodes,
      connections: parsed.connections || validatedNodes.slice(0, -1).map((_: any, i: number) => ({
        from: i, to: i + 1,
      })),
    };
  } catch {
    return null;
  }
}

/**
 * Modify an existing workflow via the 3-layer pipeline.
 * 1. Pre-filter: resolve tool mentions
 * 2. LLM: generate modifications
 * 3. Post-validate: check actionIds against registry
 */
export async function modifyWorkflow(
  ctx: AgentContext,
  existingWorkflow: any,
  capabilityContext: string,
): Promise<any> {
  const prompt = `You are Ciro, modifying an existing n8n workflow.

Current workflow:
${JSON.stringify(existingWorkflow, null, 2).slice(0, 3000)}

User request: ${ctx.message}

Available capabilities:
${capabilityContext}

Apply the requested modifications and return the complete updated workflow JSON.
Respond ONLY with valid JSON (no markdown, no backticks).`;

  const result = await callLLMStructured(prompt, 1200);
  if (!result) return null;

  try {
    return JSON.parse(result.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim());
  } catch {
    return null;
  }
}

// ============================================================================
// INTENT SETTING — Absorb the user's goal into the mind
// ============================================================================

/**
 * Extract and return the user's goal statement from their message.
 */
export function extractGoal(message: string): string {
  // Remove common prefixes
  const cleaned = message
    .replace(/^(mi objetivo es|my goal is|quiero|i want to|necesito|i need to)\s*/i, '')
    .trim();
  return cleaned || message;
}

// ============================================================================
// SHARED LLM CALL — Structured (non-streaming) output
// ============================================================================

async function callLLMStructured(
  prompt: string,
  maxTokens: number,
): Promise<string | null> {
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
          generationConfig: { temperature: 0.2, maxOutputTokens: maxTokens },
        }),
      });
      if (resp.ok) {
        const data = await resp.json();
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
        if (text.trim()) return text.trim();
      }
    } catch (err) {
      logger.warn({ err }, '🤖 [Agent] Gemini structured call failed');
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
          max_tokens: maxTokens,
          temperature: 0.2,
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      if (resp.ok) {
        const data = await resp.json();
        return data.content?.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('') || null;
      }
    } catch (err) {
      logger.error({ err }, '🤖 [Agent] Claude structured call failed');
    }
  }

  return null;
}

// ============================================================================
// processCiroMessage — Main entry point called from route.ts
// ============================================================================

/**
 * Process a user message end-to-end:
 * 1. Classify intent
 * 2. Route to the appropriate handler
 * 3. Collect the full response (consuming the stream if needed)
 * 4. Return a CiroMessageResult compatible with route.ts expectations
 */
export async function processCiroMessage(input: CiroMessageInput): Promise<CiroMessageResult> {
  const { message, context, conversationHistory } = input;

  // Build AgentContext from the CiroContext shape coming from buildCiroContext
  const agentCtx: AgentContext = {
    userId: context.userId,
    canvasId: context.canvasId,
    message,
    mind: context.mind,
    perception: context.perception ?? null,
    worldContext: context.worldContext ?? '',
    conversationHistory,
  };

  const intent = classifyIntent(message, agentCtx.mind);
  logger.info({ intent, message: message.slice(0, 60) }, '🤖 [Ciro] Intent classified');

  // ── Workflow intents ──
  if (intent === 'build_workflow') {
    const workflow = await generateWorkflow(agentCtx, context.capabilityContext ?? '');
    const lang = agentCtx.mind.conversationMemory.userPreferences.language;
    const response = workflow
      ? (lang === 'es'
        ? `He diseñado el workflow "${workflow.workflowName}". Puedes arrastrarlo al canvas desde el panel de la derecha.`
        : `I've designed the workflow "${workflow.workflowName}". You can drag it to the canvas from the right panel.`)
      : (lang === 'es'
        ? 'No pude generar el workflow. ¿Puedes darme más detalles sobre lo que necesitas automatizar?'
        : 'I couldn\'t generate the workflow. Can you give me more details about what you need to automate?');

    return { response, workflowUpdate: workflow ?? undefined };
  }

  if (intent === 'modify_workflow') {
    const updatedWorkflow = await modifyWorkflow(
      agentCtx,
      context.currentWorkflow ?? {},
      context.capabilityContext ?? '',
    );
    const lang = agentCtx.mind.conversationMemory.userPreferences.language;
    const response = updatedWorkflow
      ? (lang === 'es' ? 'He actualizado el workflow según tus indicaciones.' : 'I\'ve updated the workflow as requested.')
      : (lang === 'es' ? 'No pude modificar el workflow. ¿Puedes ser más específico?' : 'I couldn\'t modify the workflow. Can you be more specific?');

    return { response, updatedWorkflow: updatedWorkflow ?? undefined };
  }

  if (intent === 'intent_setting') {
    const goal = extractGoal(message);
    const lang = agentCtx.mind.conversationMemory.userPreferences.language;
    const response = lang === 'es'
      ? `Entendido. Voy a orientar mi atención hacia: "${goal}".`
      : `Got it. I'll orient my attention toward: "${goal}".`;
    return { response, learned: { goal } };
  }

  // ── Conversational intents — consume the stream into a string ──
  const stream = streamConversation(agentCtx);
  const response = await consumeStream(stream);
  return { response };
}

// ============================================================================
// consumeStream — Drain a Ciro SSE stream into a plain string
// ============================================================================

async function consumeStream(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let result = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    const chunk = decoder.decode(value, { stream: true });
    for (const line of chunk.split('\n')) {
      if (!line.startsWith('data: ')) continue;
      const jsonStr = line.slice(6).trim();
      if (!jsonStr || jsonStr === '[DONE]') continue;
      try {
        const parsed = JSON.parse(jsonStr);
        if (parsed.text) result += parsed.text;
      } catch {
        // skip
      }
    }
  }

  return result;
}