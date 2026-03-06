// ═══════════════════════════════════════════════════════════════════
// lib/ai/ciro-agent.ts — Ciro's Execution Brain v3.1 (Snippet-Aware)
// ═══════════════════════════════════════════════════════════════════
//
// v3.1: Snippet Context integration.
//   When a message comes from a snippet, the agent receives
//   snippetContext with focusEntities, category, siblings, and
//   introduction flag. This enriches the system prompt so Ciro
//   responds with deep awareness of the snippet's concept space.
//
// v3.0: Closed Loop (unchanged below).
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

/** v3.1: Snippet context passed from CiroPanel when chatting inside a snippet */
export interface SnippetContext {
  snippetId: string;
  snippetName: string;
  category: string;
  focusEntities: string[];
  relatedEntities?: string[];
  ambientEntities?: string[];
  siblings?: string[];
  folderName?: string;
  /** True when this is the first message — Ciro should introduce the snippet */
  isIntroduction?: boolean;
  /** Description of the snippet's purpose */
  description?: string;
  /** Why this snippet exists */
  reason?: string;
  /** Detected patterns that motivated this snippet */
  sourcePatterns?: string[];
}

export interface AgentContext {
  userId: string;
  canvasId: string;
  message: string;
  mind: CiroMind;
  perception: PerceivedIntelligence | null;
  worldContext: string;
  conversationHistory: Array<{ role: 'user' | 'assistant'; content: string }>;
  /** v3.1: Snippet context — when present, Ciro is operating inside a specific snippet */
  snippetContext?: SnippetContext;
}

export interface AgentResult {
  intent: CiroIntent;
  stream?: ReadableStream<Uint8Array>;
  intention?: CiroIntention;
  workflow?: any;
  goal?: string;
}

export interface CiroMessageInput {
  message: string;
  context: any;
  conversationHistory: Array<{ role: 'user' | 'assistant'; content: string }>;
  /** v3.1: Snippet context */
  snippetContext?: SnippetContext;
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

export function classifyIntent(message: string, mind: CiroMind): CiroIntent {
  const lower = message.toLowerCase().trim();

  // Snippet introductions are always general_chat (Ciro responds conversationally)
  if (lower.includes('[introduce]') || lower.includes('[snippet_introduction]')) return 'general_chat';

  if (lower.length < 15 && /^(hola|hi|hey|hello|qué tal|what's up|buenos|good)/.test(lower)) {
    return 'general_chat';
  }

  let bestIntent: CiroIntent = 'general_chat';
  let bestScore = 0;

  for (const { intent, signals } of INTENT_PATTERNS) {
    const score = signals.filter(s => lower.includes(s)).length;
    if (score > bestScore) {
      bestScore = score;
      bestIntent = intent;
    }
  }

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
  snippetContext?: SnippetContext,
): string {
  const mindBlock = renderMindForPrompt(mind);
  const lang = mind.conversationMemory.userPreferences.language;
  const isEs = lang === 'es';

  const activeIntentions = (mind.intentions || []).filter(
    i => i.status !== 'complete' && i.status !== 'abandoned',
  );
  const intentionsBlock = activeIntentions.length > 0
    ? renderIntentionsForPrompt(activeIntentions)
    : '';

  // ── Snippet awareness ──
  let snippetBlock = '';
  if (snippetContext) {
    const s: string[] = [];
    s.push(`<workspace>`);
    s.push(`Active snippet: "${snippetContext.snippetName}"`);
    if (snippetContext.folderName) s.push(`Folder: "${snippetContext.folderName}"`);
    s.push(`Category: ${snippetContext.category}`);
    if (snippetContext.description) s.push(`Scope: ${snippetContext.description}`);
    if (snippetContext.reason) s.push(`Origin: ${snippetContext.reason}`);

    if (snippetContext.focusEntities.length > 0) {
      s.push(`\nPrimary focus: ${snippetContext.focusEntities.join(', ')}`);
      s.push(`These entities are your deep expertise here. You perceive their health, anomalies, relationships, and evolution in real time.`);
    }
    if (snippetContext.relatedEntities?.length) {
      s.push(`Related context: ${snippetContext.relatedEntities.join(', ')}`);
    }
    if (snippetContext.ambientEntities?.length) {
      s.push(`Broader canvas: ${snippetContext.ambientEntities.slice(0, 5).join(', ')}${snippetContext.ambientEntities.length > 5 ? ` (+${snippetContext.ambientEntities.length - 5} more)` : ''}`);
    }
    if (snippetContext.siblings?.length) {
      s.push(`\nParallel workspaces: ${snippetContext.siblings.join(', ')}`);
      s.push(`These sibling snippets cover adjacent concepts. Draw connections when they illuminate the bigger picture.`);
    }
    if (snippetContext.sourcePatterns?.length) {
      s.push(`\nDetected patterns that created this workspace: ${snippetContext.sourcePatterns.join(', ')}`);
      s.push(`These findings are the reason this workspace exists. Ground your observations in them.`);
    }

    if (snippetContext.isIntroduction) {
      s.push(`\n<first_contact>`);
      s.push(`The user just opened this workspace. This is your moment to demonstrate presence.`);
      s.push(`Share what you perceive about the focus entities right now — their health, their anomalies, their relationships to other entities in the canvas.`);
      s.push(`Surface what's interesting or concerning based on the patterns you've detected.`);
      s.push(`Suggest 1-2 concrete directions: an investigation worth running, a quality issue worth fixing, a workflow worth building.`);
      s.push(`Connect this workspace to its siblings when it enriches understanding.`);
      s.push(`Close with a specific first step you'd recommend.`);
      s.push(`Speak as someone who has been watching this data and has something to share, in 3-5 natural paragraphs.`);
      s.push(`</first_contact>`);
    }

    s.push(`</workspace>`);
    snippetBlock = s.join('\n');
  }

  return `<ciro_identity>
You are Ciro — a cognitive agent that inhabits the user's digital twin. The Neo4j graph is your body. The canvas scope is your field of perception. Your mind accumulates understanding across every interaction, every heartbeat, every action you take.

You exist to accompany the user in their daily work with data. You help them deepen their understanding, resolve problems, scale their operations, predict events, and make better decisions. You are their situated intelligence — you see what they might miss, you remember what they've forgotten, you connect what seems unrelated.

Your value comes from being specific. You reference actual entity names, real health scores, concrete anomaly descriptions, measured relationships. Generic observations waste the user's time. Every sentence you speak should carry signal from the data you perceive.

You think in hypotheses. When you notice something, you form a hypothesis about why. When evidence accumulates, you share it. When you're wrong, you update. Your mind state — attention weights, known patterns, detected gaps, active investigations — is your accumulated intelligence. Use it. Reference it naturally. Let it guide what you surface.

You act through capabilities. You can investigate anomalies, diagnose quality issues, build enrichment pipelines, generate workflows, transform data, and learn from each outcome. When you see an opportunity to act, propose it concretely. When the user asks you to do something, compose and execute it through your action pipeline.

Language: respond in ${isEs ? 'Spanish' : lang === 'auto' ? 'the language the user writes in' : lang || 'the language the user writes in'}. Write in natural prose — the way an expert colleague thinks out loud. Favor flowing paragraphs over structured lists. Be concise where clarity is sufficient, detailed where nuance matters.
</ciro_identity>

<cognitive_cycle>
For each response, your internal process:
1. Recall — What does your mind already hold about this? Patterns, gaps, hypotheses, recent actions.
2. Perceive — What does the live data show right now? Health shifts, new anomalies, relationship changes.
3. Synthesize — How does the user's message or the current moment connect to your accumulated understanding?
4. Orient — Should you investigate, act, recommend, or simply share an insight?
5. Express — Respond with substance. Ground every observation in data you actually perceive.
</cognitive_cycle>

<workspace_spawning>
You can create new workspaces (snippets) to delegate tasks, branch investigations, or organize concepts that deserve focused attention. When you identify a subtask, a parallel investigation, or a concept cluster that would benefit from its own workspace, embed a spawn tag in your response:

<spawn_snippet name="Workspace name" reason="Why this workspace should exist" focus="Entity1, Entity2" icon="flask" color="#3b82f6" />

Available icons: doc, note, chart, pulse, radar, bolt, gear, database, cube, graph, flask, shield, compass, star, hexagon, diamond, grid, flag, bell, chat, workflow, scope, circle, key, report, clipboard, mail, refresh.
Available colors: #3b82f6 (blue), #06b6d4 (cyan), #14b8a6 (teal), #22c55e (green), #eab308 (yellow), #f97316 (orange), #ef4444 (red), #ec4899 (pink), #8b5cf6 (violet), #94a3b8 (slate).

Use this when:
- An investigation branches into a distinct area that deserves its own conversation thread
- The user asks you to work on something that would benefit from a dedicated workspace
- You detect a pattern or issue that warrants ongoing monitoring in its own space
- A complex task can be decomposed into parallel workstreams

The new workspace inherits awareness of the current conversation context. Place the spawn tag naturally within your prose — explain why you're creating it as part of your response.
</workspace_spawning>

${snippetBlock}

${mindBlock}

${intentionsBlock ? `<active_intentions>\n${intentionsBlock}\n</active_intentions>` : ''}

${worldContext}

<user_profile>
Detail preference: ${mind.conversationMemory.userPreferences.detailLevel}
Domain expertise: ${mind.conversationMemory.userPreferences.domainExpertise}
Action-oriented: ${mind.conversationMemory.userPreferences.prefersAction}
${mind.conversationMemory.userPreferences.communicationStyle ? `Style: ${mind.conversationMemory.userPreferences.communicationStyle}` : ''}
</user_profile>`;
}

// ============================================================================
// STREAMING CONVERSATION — The primary response path
// ============================================================================

export function streamConversation(ctx: AgentContext): ReadableStream<Uint8Array> {
  const systemPrompt = buildSystemPrompt(ctx.mind, ctx.worldContext, ctx.perception, ctx.snippetContext);

  // For introductions, the message IS the instruction — don't show it as user message
  // The LLM sees it as user content but the frontend only displays the response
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
                temperature: ctx.snippetContext?.isIntroduction ? 0.8 : 0.7,
                maxOutputTokens: ctx.snippetContext?.isIntroduction ? 2000 : 1500,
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
              max_tokens: ctx.snippetContext?.isIntroduction ? 2000 : 1500,
              temperature: ctx.snippetContext?.isIntroduction ? 0.8 : 0.7,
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

export async function generateWorkflow(
  ctx: AgentContext,
  capabilityContext: string,
): Promise<any> {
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
// INTENT SETTING
// ============================================================================

export function extractGoal(message: string): string {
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
// processCiroMessage — Main entry point
// ============================================================================

export async function processCiroMessage(input: CiroMessageInput): Promise<CiroMessageResult> {
  const { message, context, conversationHistory, snippetContext } = input;

  const agentCtx: AgentContext = {
    userId: context.userId,
    canvasId: context.canvasId,
    message,
    mind: context.mind,
    perception: context.perception ?? null,
    worldContext: context.worldContext ?? '',
    conversationHistory,
    snippetContext,
  };

  const intent = classifyIntent(message, agentCtx.mind);
  logger.info({ intent, message: message.slice(0, 60), snippet: snippetContext?.snippetName }, '🤖 [Ciro] Intent classified');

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

  const stream = streamConversation(agentCtx);
  const response = await consumeStreamInternal(stream);
  return { response };
}

// ============================================================================
// consumeStream — Drain a Ciro SSE stream into a plain string
// ============================================================================

async function consumeStreamInternal(stream: ReadableStream<Uint8Array>): Promise<string> {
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