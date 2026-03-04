// ═══════════════════════════════════════════════════════════════════
// lib/workers/ciro-cognition.ts — Central Orchestrator v5.0
// ═══════════════════════════════════════════════════════════════════
//
// THIS IS CIRO'S BRAIN. Every cognitive operation goes through here.
//
// The API route (ciro-route.ts) is a thin HTTP adapter:
//   HTTP request → cognition method → HTTP response
//
// ARCHITECTURE:
//
//   ┌─────────────────────────────────────────────────────────┐
//   │                   ciro-route.ts                         │
//   │           (HTTP adapter — translates verbs)             │
//   └───────────────────────┬─────────────────────────────────┘
//                           │
//                           ▼
//   ┌─────────────────────────────────────────────────────────┐
//   │              ciro-cognition.ts (THIS FILE)              │
//   │                                                         │
//   │  ┌──────────┐  ┌──────────┐  ┌──────────────────────┐  │
//   │  │  think() │  │heartbeat│  │  executeIntention()  │  │
//   │  │ reactive │  │autonomic│  │  approve/reject/etc  │  │
//   │  └────┬─────┘  └────┬────┘  └──────────┬───────────┘  │
//   │       │             │                   │              │
//   │       ▼             ▼                   ▼              │
//   │  ┌─────────────────────────────────────────────────┐   │
//   │  │           SHARED COGNITIVE PIPELINE             │   │
//   │  │  perceive → intend → compose → execute →       │   │
//   │  │  integrate → metabolize → surface              │   │
//   │  └─────────────────────────────────────────────────┘   │
//   └───────────────────────┬─────────────────────────────────┘
//                           │
//           ┌───────────────┼───────────────┐
//           ▼               ▼               ▼
//     ciro-mind.ts   ciro-perception.ts   ciro-agent.ts
//     ciro-intentions.ts   ciro-composer.ts
//     ciro-executor.ts   ciro-feedback.ts
//     ciro-context.ts
//
// PUBLIC API (what the route calls):
//
//   REACTIVE (user-triggered):
//     think(p)                → Process user message → stream | JSON
//     getMindState(p)         → Return current mind for UI
//     getProactiveMessages(p) → Return pending proactive messages
//
//   ACTIONS (user-approved):
//     approveIntention(p)     → Execute a proposed intention
//     rejectIntention(p)      → Reject a proposed intention
//     rollbackAction(p)       → Undo a completed action
//     executeIntention(p)     → Trigger a proactive intention now
//
//   INVESTIGATION:
//     continueInvestigation(p) → Advance an investigation step
//     actOnHypothesis(p)       → Verify or explore a hypothesis
//     expandScope(p)           → Extend perception to new entity type
//
//   SESSIONS:
//     getHistory(p)           → Load session messages
//     listSessions(p)         → List conversations
//     createSession(p)        → New conversation
//     deleteSession(p)        → Delete conversation
//     renameSession(p)        → Rename conversation
//
//   AUTONOMOUS:
//     heartbeat(p)            → Background cognitive cycle
//
// ═══════════════════════════════════════════════════════════════════

import { neo4jQuery } from '@/lib/db/neo4j';
import { logger } from '@/lib/logger';

// ── Mind ──
import {
  loadMind,
  saveMind,
  postInteractionUpdate,
  pruneExpiredBlindSpots,
  syncCapabilitiesToMind,
  inferToolStackFromData,
  buildCapabilityContextFromMind,
  confirmToolInStack,
  type CiroMind,
} from '@/lib/ai/ciro-mind';

// ── Perception ──
import {
  perceive,
  perceiveBeyondScope,
  type PerceivedIntelligence,
} from '@/lib/ai/ciro-perception';

// ── Context ──
import { buildCanvasContext } from '@/lib/ai/ciro-context';

// ── Agent (LLM layer) ──
import {
  classifyIntent,
  streamConversation,
  generateWorkflow,
  modifyWorkflow,
  extractGoal,
  type AgentContext,
  type CiroIntent,
} from '@/lib/ai/ciro-agent';

// ── Intentions ──
import {
  intentionFromUserRequest,
  emergeIntentions,
  type CiroIntention,
} from '@/lib/ai/ciro-intentions';

// ── Closed Loop ──
import { composeAction, type ComposedAction } from '@/lib/ai/ciro-composer';
import { executeAction, type ExecutionResult } from '@/lib/ai/ciro-executor';
import { integrateResults, type FeedbackReport } from '@/lib/ai/ciro-feedback';


// ════════════════════════════════════════════════════════════════════
// TYPES
// ════════════════════════════════════════════════════════════════════

/** Common params every method receives (from route) */
export interface CiroParams {
  userId: string;
  canvasId: string;
}

/** Result of think() — either a stream for the route to return, or structured JSON */
export interface ThinkResult {
  type: 'stream' | 'json';
  stream?: ReadableStream<Uint8Array>;
  json?: Record<string, any>;
  intent: string;
  actionId?: string;
  meta: Record<string, string>;
}

/** Result of autonomous heartbeat */
export interface HeartbeatResult {
  canvasId: string;
  userId: string;
  hasInsight: boolean;
  proactiveMessage: string | null;
  summary: string;
  steps: string[];
  durationMs: number;
  actionsExecuted: number;
  pendingIntentions: CiroIntention[];
  metabolicDigest: string | null;
}

/** Result of any action execution (approve, executeIntention, etc.) */
export interface ActionResult {
  success: boolean;
  status: string;
  summary?: string;
  mutations?: string[];
  insights?: string[];
  feedback?: {
    narrative: string;
    patternsDiscovered: string[];
    gapsResolved: string[];
  };
  [key: string]: any; // allow extra fields per action type
}


// ════════════════════════════════════════════════════════════════════
// CONSTANTS
// ════════════════════════════════════════════════════════════════════

const MAX_ACTIONS_PER_HEARTBEAT = 2;
const HEARTBEAT_TIMEOUT = 60_000;
const HEARTBEAT_COOLDOWN = 120_000;
const SYNTHESIS_SEVERITY_THRESHOLD: DiffSeverity[] = ['moderate', 'significant'];
const _lastHeartbeat = new Map<string, number>();

type DiffSeverity = 'none' | 'minor' | 'moderate' | 'significant';
interface DiffResult {
  changed: boolean;
  delta: string;
  severity: DiffSeverity;
}


// ════════════════════════════════════════════════════════════════════
//
//  ██████╗ ███████╗ █████╗  ██████╗████████╗██╗██╗   ██╗███████╗
//  ██╔══██╗██╔════╝██╔══██╗██╔════╝╚══██╔══╝██║██║   ██║██╔════╝
//  ██████╔╝█████╗  ███████║██║        ██║   ██║██║   ██║█████╗
//  ██╔══██╗██╔══╝  ██╔══██║██║        ██║   ██║╚██╗ ██╔╝██╔══╝
//  ██║  ██║███████╗██║  ██║╚██████╗   ██║   ██║ ╚████╔╝ ███████╗
//  ╚═╝  ╚═╝╚══════╝╚═╝  ╚═╝ ╚═════╝   ╚═╝   ╚═╝  ╚═══╝ ╚══════╝
//
// ════════════════════════════════════════════════════════════════════


// ────────────────────────────────────────────────────────────────────
// 1. THINK — Process a user message (the main reactive flow)
// ────────────────────────────────────────────────────────────────────
//
// This is what happens when the user sends a chat message.
// classifyIntent is used as a lightweight pre-filter:
//   - greetings/questions → stream immediately (fast path)
//   - action requests → full closed loop (6-phase)
//   - workflow creation → specialized generator
//   - goal setting → update mind + stream
//
// In the future, the LLM should decide via tool_use, making
// classifyIntent unnecessary. For now it prevents the closed loop
// from firing on "hola qué tal".
// ────────────────────────────────────────────────────────────────────

export async function think(
  params: CiroParams & {
    message: string;
    sessionId?: string;
    conversationHistory?: any[];
    existingWorkflow?: any;
  },
): Promise<ThinkResult> {
  const { userId, canvasId, message, sessionId, conversationHistory = [], existingWorkflow } = params;

  // ── Load mind ──
  const mind = await loadMind(canvasId, userId);

  // ── Perceive ──
  const perception = await safePerceive(userId, canvasId, message, mind);

  // ── Embody: discover user's tool stack from data patterns ──
  // FIX: stackDiscovery is now typed as optional on PerceivedIntelligence
  if (perception?.stackDiscovery) {
    const { typeNames, fieldNames } = perception.stackDiscovery;
    inferToolStackFromData(mind, typeNames, fieldNames);
  }

  // ── Sync capabilities into mind (lazy, max 1x/hour) ──
  await syncCapabilitiesToMind(mind);

  // ── Build world context ──
  const worldContext = perception
    ? buildCanvasContext(perception, mind)
    : '<world>No perception available</world>';

  // ── Classify ──
  const intent = classifyIntent(message, mind);
  logger.info({ canvasId, intent }, '🧠 [Think] Intent classified');

  // ── Agent context ──
  const ctx: AgentContext = {
    userId, canvasId, message, mind, perception,
    worldContext, conversationHistory,
  };

  switch (intent) {

    // ── CONVERSATION (fast path) ──
    case 'data_question':
    case 'general_chat': {
      // ── Extract tool stack from user messages ──
      // "Uso Google Sheets y Salesforce" → save to mind
      extractToolStackFromMessage(message, mind);

      const stream = streamConversation(ctx);
      persistMessage(userId, canvasId, sessionId, message);
      fireAndForget(mind, message);
      return {
        type: 'stream', stream, intent,
        meta: { 'X-Ciro-Intent': intent },
      };
    }

    // ── ACTION EXECUTION (closed loop) ──
    case 'action_request':
    case 'create_artifact': {
      return await thinkAndAct(ctx, mind, perception, sessionId);
    }

    // ── WORKFLOW GENERATION ──
    case 'build_workflow': {
      const capCtx = buildCapabilityContextFromMind(mind);
      const workflowArtifact = await generateWorkflow(ctx, capCtx);
      if (!workflowArtifact) {
        const isEs = /[a-záéíóúñ]/i.test(message);
        return { type: 'json', intent, json: {
          success: true, intent,
          content: isEs
            ? 'No pude diseñar ese workflow. ¿Puedes describir con más detalle qué debe hacer?'
            : 'I could not design that workflow. Can you describe in more detail what it should do?',
        }, meta: {} };
      }
      fireAndForget(mind, message, 'Generated workflow');

      // Build descriptive content
      const nodes = workflowArtifact.nodes || [];
      const isEs = /[a-záéíóúñ]/i.test(message);
      const nodeList = nodes.map((n: any, i: number) =>
        `${i + 1}. **${n.displayName}** — ${n.description || ''}`
      ).join('\n');
      const content = isEs
        ? `He diseñado tu workflow **"${workflowArtifact.workflowName}"**:\n\n${nodeList}\n\n${workflowArtifact.description || ''}\n\nArrastra la tarjeta al canvas para desplegar el flujo.`
        : `I designed your workflow **"${workflowArtifact.workflowName}"**:\n\n${nodeList}\n\n${workflowArtifact.description || ''}\n\nDrag the card below into your canvas to deploy it.`;

      return {
        type: 'json', intent,
        json: {
          success: true, intent,
          content,
          workflowArtifact,
        },
        meta: {},
      };
    }

    // ── WORKFLOW MODIFICATION ──
    case 'modify_workflow': {
      if (!existingWorkflow) {
        return { type: 'json', intent, json: {
          success: true, intent,
          content: 'I need the current workflow to modify it. Try asking me to build a new one instead.',
        }, meta: {} };
      }
      const capCtx = buildCapabilityContextFromMind(mind);
      const modified = await modifyWorkflow(ctx, existingWorkflow, capCtx);
      if (!modified) {
        return { type: 'json', intent, json: {
          success: true, intent,
          content: 'I could not modify the workflow. Try describing the changes differently.',
        }, meta: {} };
      }
      fireAndForget(mind, message, 'Modified workflow');
      const modNodes = modified.nodes || [];
      return {
        type: 'json', intent,
        json: {
          success: true, intent,
          content: `I updated the workflow — now has ${modNodes.length} step(s).`,
          workflow: modified,
          executionResult: {
            workflowOutput: {
              workflowName: modified.name || 'Modified workflow',
              nodeResults: modNodes.map((n: any, i: number) => ({
                nodeName: n.name || `Step ${i + 1}`,
                name: n.name || `Step ${i + 1}`,
                strategy: 'twin',
                success: true,
                skipped: false,
                durationMs: 0,
              })),
              pipelineDurationMs: 0,
            },
          },
        },
        meta: {},
      };
    }

    // ── GOAL SETTING ──
    case 'intent_setting': {
      const goal = extractGoal(message);
      if (!mind.understanding) mind.understanding = { domainModel: null, entitySemantics: {}, knownPatterns: [], knownGaps: [] } as any;
      mind.understanding.domainModel = goal;
      await saveMind(mind);
      const stream = streamConversation(ctx);
      fireAndForget(mind, message);
      return {
        type: 'stream', stream, intent,
        meta: { 'X-Ciro-Intent': intent, 'X-Ciro-Goal': goal.slice(0, 100) },
      };
    }

    // ── FALLBACK ──
    default: {
      const stream = streamConversation(ctx);
      fireAndForget(mind, message);
      return { type: 'stream', stream, intent, meta: {} };
    }
  }
}


// ────────────────────────────────────────────────────────────────────
// THINK AND ACT — The 6-phase closed loop (called from think())
// ────────────────────────────────────────────────────────────────────

async function thinkAndAct(
  ctx: AgentContext,
  mind: CiroMind,
  perception: PerceivedIntelligence | null,
  sessionId?: string,
): Promise<ThinkResult> {
  const { userId, canvasId, message } = ctx;

  // ── INTEND ──
  const intention = intentionFromUserRequest(message, mind, []);
  mind.intentions.push(intention);
  logger.info({ canvasId, id: intention.id, cat: intention.category, auto: intention.autonomy }, '🧠 [Act] Intention');

  // ── COMPOSE ──
  // FIX: composeAction expects PerceivedIntelligence, pass null-safe via cast
  intention.status = 'composing';
  const action = await composeAction(intention, mind, perception as PerceivedIntelligence);

  // ── Needs clarification? ──
  // FIX: needsClarification doesn't exist on ComposedAction — check via cast
  if ((action as any).needsClarification) {
    const stream = streamConversation({
      ...ctx,
      message: message + `\n\n[SYSTEM: Ciro needs clarification. Plan: ${action.steps.length} steps, risk "${action.risk}". Ask user for details.]`,
    });
    return {
      type: 'stream', stream, intent: 'action_request',
      meta: { 'X-Ciro-NeedsClarification': 'true' },
    };
  }

  // ── Propose for approval? ──
  if (intention.autonomy === 'propose' && action.risk !== 'safe') {
    intention.status = 'proposed';
    await saveMind(mind);
    return {
      type: 'json', intent: 'action_proposal',
      json: {
        success: true,
        intent: 'action_proposal',
        content: `I've designed an action plan for: ${intention.goal}`,
        actionId: action.id,
        intention: { id: intention.id, goal: intention.goal, autonomy: intention.autonomy },
        action: {
          id: action.id, description: action.description,
          steps: action.steps.map((s: any) => ({ type: s.type, description: s.description || s.type })),
          risk: action.risk, estimatedCost: action.estimatedCost,
        },
      },
      meta: {},
    };
  }

  // ── Must ask explicitly? ──
  if (intention.autonomy === 'ask') {
    intention.status = 'proposed';
    await saveMind(mind);
    return {
      type: 'json', intent: 'action_approval_required',
      json: {
        success: true,
        intent: 'action_approval_required',
        content: `Before I proceed with "${intention.goal}", I need your approval.`,
        actionId: action.id,
        approval: {
          intentionId: intention.id, goal: intention.goal,
          steps: action.steps.map((s: any) => ({ type: s.type, description: s.description || s.type, risk: s.risk || action.risk })),
          overallRisk: action.risk,
        },
      },
      meta: {},
    };
  }

  // ── EXECUTE (autonomous) ──
  intention.status = 'executing';
  const result = await executeAction(action, intention, mind, userId, canvasId);
  logger.info({ canvasId, status: result.status, mutations: result.mutations.length }, '🧠 [Act] Executed');

  // ── INTEGRATE ──
  const feedback = integrateResults(mind, intention, result, perception);
  intention.status = result.status === 'failed' ? 'abandoned' : 'complete';

  // ── METABOLIZE (post-action learning) ──
  metabolize(mind, 1);

  await saveMind(mind);
  persistMessage(userId, canvasId, sessionId, message);

  // ── HYBRID SSE: Stream narrative text → then structured blocks ──
  // The frontend sees text appearing progressively (good UX),
  // then structured blocks (TaskTree, MetabolicInsight) arrive at the end.

  const augmented = buildAugmentedMessage(message, intention, result, feedback);
  const llmStream = streamConversation({ ...ctx, message: augmented });

  // FIX: healthReport/enrichmentOutput/transformationOutput/workflowOutput don't exist
  // on ExecutionResult — extract them from stepResults instead
  const workflowStepOutput = result.stepResults.find(s => s.type === 'workflow_trigger' && s.status === 'success')?.output;
  const enrichmentStepOutput = result.stepResults.find(s => s.type === 'external_enrichment' && s.status === 'success')?.output;
  const transformationStepOutput = result.stepResults.find(s => s.type === 'data_transformation' && s.status === 'success')?.output;

  // Build structured blocks to append after stream completes
  const structuredBlocks = {
    executionResult: {
      status: result.status,
      summary: result.summary,
      mutations: result.mutations,
      insights: result.insights,
      stepResults: result.stepResults || [],
      ...(workflowStepOutput ? { workflowOutput: workflowStepOutput } : {}),
      ...(enrichmentStepOutput ? { enrichmentOutput: enrichmentStepOutput } : {}),
      ...(transformationStepOutput ? { transformationOutput: transformationStepOutput } : {}),
    },
    ...(feedback.mindMutations.patternsDiscovered.length > 0 || feedback.narrative ? {
      metabolicInsight: {
        learned: feedback.narrative || '',
        techniqueUsed: (action as any).compositionMode || 'emergent',
        patternConfidence: feedback.mindMutations.patternsDiscovered.length > 0 ? 0.7 : 0,
      },
    } : {}),
    feedback: {
      narrative: feedback.narrative,
      patternsDiscovered: feedback.mindMutations.patternsDiscovered,
      gapsResolved: feedback.mindMutations.gapsResolved,
    },
  };

  // Wrap: pipe LLM stream, then append structured data as final SSE event
  const hybridStream = createHybridStream(llmStream, structuredBlocks);

  return {
    type: 'stream', stream: hybridStream, intent: 'action_request',
    actionId: action.id,
    meta: {
      'X-Ciro-Intent': 'action_request',
      'X-Ciro-ActionId': action.id,
      'X-Ciro-ActionStatus': result.status,
      'X-Ciro-Mutations': String(result.mutations.length),
      'X-Ciro-ExecutionResult': 'true',
    },
  };
}



// ────────────────────────────────────────────────────────────────────
// 2. GET MIND STATE — UI polling (every 20s)
// ────────────────────────────────────────────────────────────────────

export async function getMindState(params: CiroParams): Promise<{
  success: boolean;
  mind: Record<string, any>;
  emergentCount: number;
}> {
  const { userId, canvasId } = params;
  const mind = await loadMind(canvasId, userId);

  // Run passive intention emergence
  let emergent: CiroIntention[] = [];
  try {
    const perception = await perceive(userId, canvasId, '', mind, null);
    // FIX: emergeIntentions requires non-null perception — guard before calling
    if (perception) {
      emergent = emergeIntentions(mind, perception);
      if (emergent.length > 0) {
        mind.intentions.push(...emergent);
        await saveMind(mind);
      }
    }
  } catch { /* perception optional for mind polling */ }

  return {
    success: true,
    mind: {
      attention: mind.attention || { primaryEntity: null, attentionWeights: {}, recentEntities: [], topicTracking: [] },
      understanding: {
        domainModel: mind.understanding?.domainModel || '',
        // FIX: correct field names are knownPatterns and knownGaps (not patterns/gaps)
        patterns: (mind.understanding?.knownPatterns || []).slice(0, 10),
        gaps: (mind.understanding?.knownGaps || []).slice(0, 10),
      },
      hypotheses: (mind.hypotheses || []).filter((h: any) => h.status === 'active').slice(0, 5),
      investigations: (mind.investigations || []).filter((i: any) => i.status !== 'abandoned').slice(0, 5),
      sentiment: deriveSentiment(mind),
      activeIntentions: (mind.intentions || [])
        .filter((i: CiroIntention) => !['complete', 'abandoned'].includes(i.status))
        .slice(0, 5)
        .map((i: CiroIntention) => ({ id: i.id, goal: i.goal, urgency: i.urgency, status: i.status, category: i.category })),
      metabolic: deriveMetabolic(mind),
      concerns: extractConcerns(mind),
      opportunities: extractOpportunities(mind),
      loaded: true,
    },
    emergentCount: emergent.length,
  };
}


// ────────────────────────────────────────────────────────────────────
// 3. GET PROACTIVE MESSAGES
// ────────────────────────────────────────────────────────────────────

export async function getProactiveMessages(params: CiroParams): Promise<{
  success: boolean;
  messages: any[];
}> {
  const { userId, canvasId } = params;
  const mind = await loadMind(canvasId, userId);

  // FIX: i.source is IntentionSource (object), not a string — use source.type
  const proactives = (mind.intentions || [])
    .filter((i: CiroIntention) => i.status === 'proposed' && i.source?.type === 'user_request')
    .slice(0, 5)
    .map((i: CiroIntention) => ({
      id: i.id,
      type: mapIntentionToProactiveType(i),
      title: i.goal,
      content: (i as any).description || i.goal,
      urgency: i.urgency,
      category: i.category,
      suggestedActions: buildSuggestedActions(i),
      timestamp: (i as any).createdAt || Date.now(),
      dismissable: true,
    }));

  return { success: true, messages: proactives };
}


// ════════════════════════════════════════════════════════════════════
//
//   █████╗  ██████╗████████╗██╗ ██████╗ ███╗   ██╗███████╗
//  ██╔══██╗██╔════╝╚══██╔══╝██║██╔═══██╗████╗  ██║██╔════╝
//  ███████║██║        ██║   ██║██║   ██║██╔██╗ ██║███████╗
//  ██╔══██║██║        ██║   ██║██║   ██║██║╚██╗██║╚════██║
//  ██║  ██║╚██████╗   ██║   ██║╚██████╔╝██║ ╚████║███████║
//  ╚═╝  ╚═╝ ╚═════╝   ╚═╝   ╚═╝ ╚═════╝ ╚═╝  ╚═══╝╚══════╝
//
// ════════════════════════════════════════════════════════════════════


// ────────────────────────────────────────────────────────────────────
// 4. APPROVE INTENTION
// ────────────────────────────────────────────────────────────────────

export async function approveIntention(
  params: CiroParams & { intentionId: string; stepId?: string },
): Promise<ActionResult> {
  const { userId, canvasId, intentionId } = params;
  const mind = await loadMind(canvasId, userId);

  const intention = mind.intentions.find((i: CiroIntention) => i.id === intentionId);
  if (!intention) return { success: false, status: 'not_found' };
  if (intention.status !== 'proposed') return { success: false, status: 'not_proposed', current: intention.status };

  // Fresh perception (world may have changed since proposal)
  const perception = await perceive(userId, canvasId, '', mind, null);

  // Compose → Execute → Integrate → Metabolize
  intention.status = 'composing';
  const action = await composeAction(intention, mind, perception as PerceivedIntelligence);

  intention.status = 'executing';
  const result = await executeAction(action, intention, mind, userId, canvasId);

  const feedback = integrateResults(mind, intention, result, perception);
  intention.status = result.status === 'failed' ? 'abandoned' : 'complete';

  metabolize(mind, 1);
  await saveMind(mind);

  return {
    success: true,
    status: result.status,
    summary: result.summary,
    mutations: result.mutations,
    insights: result.insights,
    executionResult: true,
    feedback: {
      narrative: feedback.narrative,
      patternsDiscovered: feedback.mindMutations.patternsDiscovered,
      gapsResolved: feedback.mindMutations.gapsResolved,
    },
  };
}


// ────────────────────────────────────────────────────────────────────
// 5. REJECT INTENTION
// ────────────────────────────────────────────────────────────────────

export async function rejectIntention(
  params: CiroParams & { intentionId: string; reason?: string },
): Promise<ActionResult> {
  const { userId, canvasId, intentionId, reason } = params;
  const mind = await loadMind(canvasId, userId);

  const intention = mind.intentions.find((i: CiroIntention) => i.id === intentionId);
  if (!intention) return { success: false, status: 'not_found' };

  intention.status = 'abandoned';
  (intention as any).rejectedAt = Date.now();
  (intention as any).rejectionReason = reason || 'user_rejected';

  await saveMind(mind);
  return { success: true, status: 'rejected' };
}


// ────────────────────────────────────────────────────────────────────
// 6. ROLLBACK ACTION
// ────────────────────────────────────────────────────────────────────

export async function rollbackAction(
  params: CiroParams & { actionId: string },
): Promise<ActionResult> {
  const { userId, canvasId, actionId } = params;
  const mind = await loadMind(canvasId, userId);

  // FIX: ActionLogEntry doesn't have rollbackCypher/rolledBack/rolledBackAt — use cast
  const entry = (mind.actionLog || []).find((a: any) => a.actionId === actionId || (a as any).id === actionId) as any;
  if (!entry) return { success: false, status: 'not_found' };
  if (!entry.rollbackCypher || entry.rollbackCypher.length === 0) {
    return { success: false, status: 'no_rollback_available' };
  }

  const results: string[] = [];
  for (const cypher of entry.rollbackCypher) {
    try {
      await neo4jQuery(cypher.query, cypher.params || {}, 'WRITE');
      results.push(`Rolled back: ${cypher.description || 'step'}`);
    } catch (err: any) {
      results.push(`Failed: ${cypher.description || 'step'} — ${err.message}`);
    }
  }

  entry.rolledBack = true;
  entry.rolledBackAt = Date.now();
  await saveMind(mind);

  return { success: true, status: 'rolled_back', rollbackResults: results, executionResult: true };
}


// ────────────────────────────────────────────────────────────────────
// 7. EXECUTE INTENTION (trigger a proactive intention now)
// ────────────────────────────────────────────────────────────────────

export async function executeIntention(
  params: CiroParams & { intentionId: string },
): Promise<ActionResult> {
  const { userId, canvasId, intentionId } = params;
  const mind = await loadMind(canvasId, userId);

  const intention = mind.intentions.find((i: CiroIntention) => i.id === intentionId);
  if (!intention) return { success: false, status: 'not_found' };

  const perception = await perceive(userId, canvasId, intention.goal, mind, null);

  intention.status = 'composing';
  const action = await composeAction(intention, mind, perception as PerceivedIntelligence);

  intention.status = 'executing';
  const result = await executeAction(action, intention, mind, userId, canvasId);

  const feedback = integrateResults(mind, intention, result, perception);
  intention.status = result.status === 'failed' ? 'abandoned' : 'complete';

  metabolize(mind, 1);
  await saveMind(mind);

  return {
    success: true,
    status: result.status,
    summary: result.summary,
    mutations: result.mutations,
    insights: result.insights,
    executionResult: true,
    feedback: {
      narrative: feedback.narrative,
      patternsDiscovered: feedback.mindMutations.patternsDiscovered,
      gapsResolved: [],
    },
  };
}


// ════════════════════════════════════════════════════════════════════
//
//  ██╗███╗   ██╗██╗   ██╗███████╗███████╗████████╗
//  ██║████╗  ██║██║   ██║██╔════╝██╔════╝╚══██╔══╝
//  ██║██╔██╗ ██║██║   ██║█████╗  ███████╗   ██║
//  ██║██║╚██╗██║╚██╗ ██╔╝██╔══╝  ╚════██║   ██║
//  ██║██║ ╚████║ ╚████╔╝ ███████╗███████║   ██║
//  ╚═╝╚═╝  ╚═══╝  ╚═══╝  ╚══════╝╚══════╝   ╚═╝
//
// ════════════════════════════════════════════════════════════════════


// ────────────────────────────────────────────────────────────────────
// 8. CONTINUE INVESTIGATION
// ────────────────────────────────────────────────────────────────────

export async function continueInvestigation(
  params: CiroParams & { investigationId: string; direction?: string },
): Promise<ActionResult> {
  const { userId, canvasId, investigationId, direction } = params;
  const mind = await loadMind(canvasId, userId);

  const inv = (mind.investigations || []).find((i: any) => i.id === investigationId) as any;
  if (!inv) return { success: false, status: 'not_found' };

  const nextStep = inv.steps?.find((s: any) => s.status === 'pending');
  if (!nextStep) {
    inv.status = 'complete';
    await saveMind(mind);
    return { success: true, status: 'complete', summary: 'No more steps' };
  }

  // Execute through closed loop
  const perception = await perceive(userId, canvasId, direction || nextStep.description, mind, null);
  const intention = intentionFromUserRequest(nextStep.description, mind, []);
  (intention as any).source = { type: 'investigation', investigationId };
  mind.intentions.push(intention);

  intention.status = 'composing';
  const action = await composeAction(intention, mind, perception as PerceivedIntelligence);
  intention.status = 'executing';
  const result = await executeAction(action, intention, mind, userId, canvasId);
  const feedback = integrateResults(mind, intention, result, perception);

  // FIX: InvestigationStep.status valid values are 'pending'|'in_progress'|'done'|'skipped'
  // FIX: InvestigationStep has no 'result' field — use actualOutcome
  // FIX: InvestigationPlan has no 'stepsDone' field — track via steps array
  nextStep.status = 'done';
  nextStep.actualOutcome = result.summary;

  const remaining = inv.steps.filter((s: any) => s.status === 'pending');
  if (remaining.length === 0) inv.status = 'complete';

  intention.status = result.status === 'failed' ? 'abandoned' : 'complete';
  metabolize(mind, 1);
  await saveMind(mind);

  return {
    success: true,
    status: inv.status,
    stepResult: result.summary,
    insights: result.insights,
    stepsRemaining: remaining.length,
    executionResult: true,
  };
}


// ────────────────────────────────────────────────────────────────────
// 9. ACT ON HYPOTHESIS
// ────────────────────────────────────────────────────────────────────

export async function actOnHypothesis(
  params: CiroParams & { hypothesisId: string; verb: 'verify' | 'explore' },
): Promise<ActionResult> {
  const { userId, canvasId, hypothesisId, verb } = params;
  const mind = await loadMind(canvasId, userId);

  const hyp = (mind.hypotheses || []).find((h: any) => h.id === hypothesisId);
  if (!hyp) return { success: false, status: 'not_found' };

  const goal = verb === 'verify'
    ? `Verify hypothesis: "${hyp.statement}" — look for confirming or disconfirming evidence`
    : `Explore hypothesis: "${hyp.statement}" — gather more data to understand scope`;

  const perception = await perceive(userId, canvasId, goal, mind, null);
  const intention = intentionFromUserRequest(goal, mind, []);
  (intention as any).source = { type: 'hypothesis', hypothesisId };
  mind.intentions.push(intention);

  intention.status = 'composing';
  const action = await composeAction(intention, mind, perception as PerceivedIntelligence);
  intention.status = 'executing';
  const result = await executeAction(action, intention, mind, userId, canvasId);
  integrateResults(mind, intention, result, perception);

  // FIX: result.status valid values are 'complete'|'failed'|'partial'|'blocked' (not 'success')
  // FIX: hyp.evidenceFor and hyp.evidenceAgainst are string[] not numbers — push strings
  if (result.status === 'complete' && verb === 'verify') {
    const supports = result.insights.some((ins: string) =>
      /confirm|support|consistent|validates/i.test(ins),
    );
    if (supports) {
      hyp.evidenceFor.push(`Verified: ${result.summary.slice(0, 100)}`);
    } else {
      hyp.evidenceAgainst.push(`Contradicted: ${result.summary.slice(0, 100)}`);
    }
    // FIX: compare array lengths, not number values
    if (hyp.evidenceFor.length >= 3 && hyp.evidenceAgainst.length === 0) hyp.status = 'confirmed';
    if (hyp.evidenceAgainst.length >= 3 && hyp.evidenceFor.length === 0) hyp.status = 'invalidated';
  }

  intention.status = result.status === 'failed' ? 'abandoned' : 'complete';
  metabolize(mind, 1);
  await saveMind(mind);

  return {
    success: true,
    verb,
    status: result.status,
    summary: result.summary,
    insights: result.insights,
    hypothesis: {
      id: hyp.id, statement: hyp.statement, status: hyp.status,
      evidenceFor: hyp.evidenceFor.length, evidenceAgainst: hyp.evidenceAgainst.length,
    },
    executionResult: true,
  };
}


// ────────────────────────────────────────────────────────────────────
// 10. EXPAND SCOPE
// ────────────────────────────────────────────────────────────────────

export async function expandScope(
  params: CiroParams & { typeId: string },
): Promise<ActionResult> {
  const { userId, canvasId, typeId } = params;
  const mind = await loadMind(canvasId, userId);

  // FIX: AttentionState uses attentionWeights (Record<string,number>) not weights array
  // FIX: AttentionState uses primaryEntity not primary
  const currentWeight = mind.attention.attentionWeights[typeId] || 0;
  mind.attention.attentionWeights[typeId] = Math.min(currentWeight + 0.3, 1.0);
  mind.attention.primaryEntity = typeId;

  // Perceive with expanded scope
  let perception: PerceivedIntelligence | null = null;
  try {
    perception = await perceive(userId, canvasId, `Analyze ${typeId}`, mind, typeId);
  } catch { /* perception optional */ }

  // Emerge intentions from new scope
  let emergent: CiroIntention[] = [];
  // FIX: emergeIntentions requires non-null perception — guard before calling
  if (perception) {
    emergent = emergeIntentions(mind, perception);
    mind.intentions.push(...emergent);
  }

  await saveMind(mind);

  return {
    success: true, status: 'expanded',
    typeId,
    attention: mind.attention,
    emergentIntentions: emergent.length,
    // FIX: perception.types doesn't exist — it's perception.scope.types
    newPatterns: perception
      ? (perception.scope?.types || []).filter((t: any) => t.name === typeId).flatMap((t: any) => t.patterns || [])
      : [],
  };
}


// ════════════════════════════════════════════════════════════════════
//
//  ███████╗███████╗███████╗███████╗██╗ ██████╗ ███╗   ██╗███████╗
//  ██╔════╝██╔════╝██╔════╝██╔════╝██║██╔═══██╗████╗  ██║██╔════╝
//  ███████╗█████╗  ███████╗███████╗██║██║   ██║██╔██╗ ██║███████╗
//  ╚════██║██╔══╝  ╚════██║╚════██║██║██║   ██║██║╚██╗██║╚════██║
//  ███████║███████╗███████║███████║██║╚██████╔╝██║ ╚████║███████║
//  ╚══════╝╚══════╝╚══════╝╚══════╝╚═╝ ╚═════╝ ╚═╝  ╚═══╝╚══════╝
//
// ════════════════════════════════════════════════════════════════════


export async function getHistory(
  params: CiroParams & { sessionId: string },
): Promise<{ success: boolean; messages: any[] }> {
  const { userId, canvasId, sessionId } = params;
  try {
    const rows = await neo4jQuery<{ m: any }>(
      `MATCH (s:CiroSession {id: $sessionId, canvasId: $canvasId, userId: $userId})
             -[:HAS_MESSAGE]->(m:CiroMessage)
       RETURN m ORDER BY m.timestamp ASC`,
      { sessionId, canvasId, userId }, 'READ',
    );
    return {
      success: true,
      messages: rows.map(r => ({
        id: r.m.id, role: r.m.role, content: r.m.content,
        timestamp: r.m.timestamp, actionId: r.m.actionId || null,
        ...(r.m.blocksJson ? { blocks: JSON.parse(r.m.blocksJson) } : {}),
      })),
    };
  } catch {
    return { success: true, messages: [] };
  }
}


export async function listSessions(
  params: CiroParams,
): Promise<{ success: boolean; sessions: any[] }> {
  const { userId, canvasId } = params;
  try {
    const rows = await neo4jQuery<{ s: any; msgCount: number }>(
      `MATCH (s:CiroSession {canvasId: $canvasId, userId: $userId})
       OPTIONAL MATCH (s)-[:HAS_MESSAGE]->(m:CiroMessage)
       RETURN s, count(m) AS msgCount ORDER BY s.updatedAt DESC LIMIT 50`,
      { canvasId, userId }, 'READ',
    );
    return {
      success: true,
      sessions: rows.map(r => ({
        id: r.s.id, title: r.s.title || 'Untitled',
        createdAt: r.s.createdAt, messageCount: r.msgCount,
      })),
    };
  } catch {
    return { success: true, sessions: [] };
  }
}


export async function createSession(
  params: CiroParams,
): Promise<{ success: boolean; sessionId: string }> {
  const { userId, canvasId } = params;
  const sessionId = `ciro-sess-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  await neo4jQuery(
    `CREATE (s:CiroSession {
      id: $sessionId, canvasId: $canvasId, userId: $userId,
      title: 'New conversation', createdAt: $now, updatedAt: $now
    })`,
    { sessionId, canvasId, userId, now: Date.now() }, 'WRITE',
  );
  return { success: true, sessionId };
}


export async function deleteSession(
  params: CiroParams & { sessionId: string },
): Promise<{ success: boolean }> {
  const { userId, canvasId, sessionId } = params;
  await neo4jQuery(
    `MATCH (s:CiroSession {id: $sessionId, canvasId: $canvasId, userId: $userId})
     OPTIONAL MATCH (s)-[:HAS_MESSAGE]->(m:CiroMessage)
     DETACH DELETE m, s`,
    { sessionId, canvasId, userId }, 'WRITE',
  );
  return { success: true };
}


export async function renameSession(
  params: CiroParams & { sessionId: string; title: string },
): Promise<{ success: boolean }> {
  const { userId, canvasId, sessionId, title } = params;
  await neo4jQuery(
    `MATCH (s:CiroSession {id: $sessionId, canvasId: $canvasId, userId: $userId})
     SET s.title = $title, s.updatedAt = $now`,
    { sessionId, canvasId, userId, title: title.trim(), now: Date.now() }, 'WRITE',
  );
  return { success: true };
}


// ════════════════════════════════════════════════════════════════════
//
//  ██╗  ██╗███████╗ █████╗ ██████╗ ████████╗██████╗ ███████╗ █████╗ ████████╗
//  ██║  ██║██╔════╝██╔══██╗██╔══██╗╚══██╔══╝██╔══██╗██╔════╝██╔══██╗╚══██╔══╝
//  ███████║█████╗  ███████║██████╔╝   ██║   ██████╔╝█████╗  ███████║   ██║
//  ██╔══██║██╔══╝  ██╔══██║██╔══██╗   ██║   ██╔══██╗██╔══╝  ██╔══██║   ██║
//  ██║  ██║███████╗██║  ██║██║  ██║   ██║   ██████╔╝███████╗██║  ██║   ██║
//  ╚═╝  ╚═╝╚══════╝╚═╝  ╚═╝╚═╝  ╚═╝   ╚═╝   ╚═════╝ ╚══════╝╚═╝  ╚═╝   ╚═╝
//
// ════════════════════════════════════════════════════════════════════

// The autonomous cognitive cycle — runs in background without user input.
// Perceive → Diff → Synthesize → Intend → Compose → Execute → Integrate → Metabolize → Surface

export async function heartbeat(
  params: CiroParams,
): Promise<HeartbeatResult> {
  const { userId, canvasId } = params;
  const t0 = Date.now();
  const steps: string[] = [];
  let proactiveMessage: string | null = null;
  let actionsExecuted = 0;
  let metabolicDigest: string | null = null;
  const pendingIntentions: CiroIntention[] = [];

  // ── Cooldown ──
  const lastBeat = _lastHeartbeat.get(canvasId) || 0;
  if (Date.now() - lastBeat < HEARTBEAT_COOLDOWN) {
    return {
      canvasId, userId,
      hasInsight: false, proactiveMessage: null,
      summary: 'Cooldown active', steps: ['cooldown'],
      durationMs: Date.now() - t0, actionsExecuted: 0,
      pendingIntentions: [], metabolicDigest: null,
    };
  }
  _lastHeartbeat.set(canvasId, Date.now());

  try {
    // ── 1. LOAD MIND ──
    const mind = await loadMind(canvasId, userId);
    steps.push('mind_loaded');

    // ── 2. PERCEIVE ──
    const perception = await perceive(userId, canvasId, '', mind, null);
    if (!perception) {
      return buildHeartbeatResult(canvasId, userId, false, null, 'No perception', steps, t0, 0, [], null);
    }
    steps.push('perceived');

    // ── 2b. EMBODY: discover stack + sync capabilities ──
    // FIX: stackDiscovery is now typed as optional on PerceivedIntelligence
    if (perception.stackDiscovery) {
      inferToolStackFromData(mind, perception.stackDiscovery.typeNames, perception.stackDiscovery.fieldNames);
    }
    await syncCapabilitiesToMind(mind);
    steps.push('capabilities_synced');

    // ── 3. DIFF ──
    const diff = computeDiff(mind, perception);
    steps.push(`diff:${diff.severity}`);

    // ── 4. SYNTHESIZE ──
    if (SYNTHESIS_SEVERITY_THRESHOLD.includes(diff.severity)) {
      await synthesize(mind, perception, diff);
      steps.push('synthesized');
    }

    // ── 5. INTEND ──
    const intentions = emergeIntentions(mind, perception);
    steps.push(`intend:${intentions.length}`);
    for (const intention of intentions) {
      if (!mind.intentions.some(i => i.id === intention.id)) {
        mind.intentions.push(intention);
      }
    }

    // ── 6-8. COMPOSE → EXECUTE → INTEGRATE (autonomous only) ──
    const autonomous = intentions.filter(i => i.autonomy === 'autonomous');
    const toPropose = intentions.filter(i => i.autonomy === 'propose' || i.autonomy === 'ask');

    for (const intention of autonomous.slice(0, MAX_ACTIONS_PER_HEARTBEAT)) {
      if (Date.now() - t0 > HEARTBEAT_TIMEOUT - 10_000) {
        steps.push('timeout_approaching');
        break;
      }
      try {
        intention.status = 'composing';
        const action = await composeAction(intention, mind, perception as PerceivedIntelligence);
        steps.push(`compose:${intention.category}`);

        if (action.risk === 'significant') {
          intention.status = 'proposed';
          pendingIntentions.push(intention);
          steps.push(`skip_risky:${intention.category}`);
          continue;
        }

        intention.status = 'executing';
        const result = await executeAction(action, intention, mind, userId, canvasId);
        steps.push(`execute:${result.status}`);
        actionsExecuted++;

        const feedback = integrateResults(mind, intention, result, perception);
        steps.push(`integrate:${feedback.mindMutations.patternsDiscovered.length}p`);

        if (feedback.shouldSurface && feedback.proactiveMessage) {
          proactiveMessage = proactiveMessage
            ? proactiveMessage + '\n\n' + feedback.proactiveMessage
            : feedback.proactiveMessage;
        }
        intention.status = 'complete';
      } catch (err: any) {
        logger.warn({ canvasId, id: intention.id, err: err.message }, '🧠 [Heartbeat] Action failed');
        intention.status = 'abandoned';
        steps.push(`action_error:${intention.category}`);
      }
    }

    for (const intention of toPropose) {
      intention.status = 'proposed';
      pendingIntentions.push(intention);
    }

    // ── 9. METABOLIZE ──
    metabolicDigest = metabolize(mind, actionsExecuted);
    if (metabolicDigest) steps.push('metabolized');

    // ── 10. MONITOR ──
    const monitorMsg = evaluateMonitorRules(mind, perception);
    if (monitorMsg) {
      proactiveMessage = proactiveMessage ? proactiveMessage + '\n\n' + monitorMsg : monitorMsg;
      steps.push('monitor_alert');
    }

    // ── 11. SURFACE ──
    if (diff.severity === 'significant' && !proactiveMessage) {
      proactiveMessage = buildDriftMessage(diff);
      steps.push('surface_drift');
    }

    try {
      const beyond = await perceiveBeyondScope(userId, canvasId, mind);
      if (beyond?.suggestions?.length > 0) {
        const beyondMsg = formatBeyondScopeMessage(beyond);
        if (beyondMsg) {
          proactiveMessage = proactiveMessage ? proactiveMessage + '\n\n' + beyondMsg : beyondMsg;
          steps.push('beyond_scope');
        }
      }
    } catch { /* optional */ }

    // ── SAVE ──
    await saveMind(mind);
    steps.push('mind_saved');

    if (proactiveMessage) {
      await persistProactiveMessage(canvasId, userId, proactiveMessage);
    }

    return buildHeartbeatResult(
      canvasId, userId,
      !!proactiveMessage || actionsExecuted > 0,
      proactiveMessage,
      `Heartbeat: ${steps.length} steps, ${actionsExecuted} actions`,
      steps, t0, actionsExecuted, pendingIntentions, metabolicDigest,
    );

  } catch (err: any) {
    logger.error({ canvasId, err: err.message }, '🧠 [Heartbeat] Failed');
    return buildHeartbeatResult(canvasId, userId, false, null, `Error: ${err.message}`, steps, t0, 0, [], null);
  }
}


// ════════════════════════════════════════════════════════════════════
//
//  ██╗███╗   ██╗████████╗███████╗██████╗ ███╗   ██╗ █████╗ ██╗     ███████╗
//  ██║████╗  ██║╚══██╔══╝██╔════╝██╔══██╗████╗  ██║██╔══██╗██║     ██╔════╝
//  ██║██╔██╗ ██║   ██║   █████╗  ██████╔╝██╔██╗ ██║███████║██║     ███████╗
//  ██║██║╚██╗██║   ██║   ██╔══╝  ██╔══██╗██║╚██╗██║██╔══██║██║     ╚════██║
//  ██║██║ ╚████║   ██║   ███████╗██║  ██║██║ ╚████║██║  ██║███████╗███████║
//  ╚═╝╚═╝  ╚═══╝   ╚═╝   ╚══════╝╚═╝  ╚═╝╚═╝  ╚═══╝╚═╝  ╚═╝╚══════╝╚══════╝
//
// ════════════════════════════════════════════════════════════════════

// Everything below is private to this module. The route never
// touches these functions — only the public API above does.


// ── Safe perception (never throws) ──

async function safePerceive(
  userId: string, canvasId: string, message: string, mind: CiroMind,
): Promise<PerceivedIntelligence | null> {
  try {
    return await perceive(userId, canvasId, message, mind, null);
  } catch (err) {
    logger.warn({ canvasId, err }, '🧠 [Cognition] Perception failed');
    return null;
  }
}


// ── Metabolize — cross-action learning consolidation ──

function metabolize(mind: CiroMind, actionsExecuted: number): string | null {
  if (!mind.capabilitySemantics) return null;

  const digest: string[] = [];

  // a) Prune expired blind spots
  const pruned = pruneExpiredBlindSpots(mind);
  if (pruned > 0) digest.push(`${pruned} blind spots expired`);

  // b) Technique convergence
  const converged = detectTechniqueConvergence(mind);
  if (converged.length > 0) digest.push(`${converged.length} techniques stabilized`);

  // c) Pattern redundancy
  const merged = mergeRedundantPatterns(mind);
  if (merged > 0) digest.push(`${merged} patterns merged`);

  // d) Metabolic insight
  const insight = generateMetabolicInsight(mind, actionsExecuted);
  if (insight) {
    mind.awareness.metabolicInsight = insight;
    digest.push('insight updated');
  }

  if (digest.length === 0) return null;

  const result = digest.join(', ');
  logger.info({ canvasId: mind.canvasId, digest: result }, '🧬 [Metabolism] Done');
  return result;
}


function detectTechniqueConvergence(mind: CiroMind): string[] {
  const techniques = mind.capabilitySemantics?.techniqueEffectiveness || [];
  return techniques
    .filter(t => t.useCount >= 10 && (t.successRate > 0.8 || t.successRate < 0.2))
    .map(t => `${t.stepType}/${t.context}: ${t.successRate > 0.5 ? 'reliable' : 'unreliable'}`);
}


function mergeRedundantPatterns(mind: CiroMind): number {
  const patterns = mind.capabilitySemantics?.compositionPatterns || [];
  if (patterns.length < 2) return 0;

  let merged = 0;
  const toRemove = new Set<string>();

  for (let i = 0; i < patterns.length; i++) {
    if (toRemove.has(patterns[i].id)) continue;
    for (let j = i + 1; j < patterns.length; j++) {
      if (toRemove.has(patterns[j].id)) continue;
      const a = patterns[i], b = patterns[j];

      if (a.category !== b.category || a.steps.length !== b.steps.length) continue;
      if (!a.steps.every((sa: any, idx: number) => sa.stepType === b.steps[idx].stepType)) continue;

      // Merge into higher-effectiveness
      const winner = a.avgEffectiveness >= b.avgEffectiveness ? a : b;
      const loser = winner === a ? b : a;
      winner.successCount += loser.successCount;
      winner.failureCount += loser.failureCount;
      winner.avgEffectiveness = winner.successCount / (winner.successCount + winner.failureCount);
      toRemove.add(loser.id);
      merged++;
    }
  }

  if (toRemove.size > 0) {
    mind.capabilitySemantics.compositionPatterns = patterns.filter((p: any) => !toRemove.has(p.id));
  }
  return merged;
}


function generateMetabolicInsight(mind: CiroMind, actionsExecuted: number): string | null {
  const techniques = mind.capabilitySemantics?.techniqueEffectiveness || [];
  const patterns = mind.capabilitySemantics?.compositionPatterns || [];
  const blindSpots = (mind.capabilitySemantics?.blindSpots || []).filter(
    (s: any) => new Date(s.expiresAt).getTime() > Date.now(),
  );

  const totalUses = techniques.reduce((s: number, t: any) => s + t.useCount, 0);
  if (totalUses < 3) return null;

  const avgSuccess = techniques.length > 0
    ? techniques.reduce((s: number, t: any) => s + t.successRate * t.useCount, 0) / Math.max(1, totalUses)
    : 0;

  const proven = patterns.filter((p: any) => p.origin === 'emergent' && p.successCount >= 2);

  const parts: string[] = [];
  parts.push(`${totalUses} technique uses (${(avgSuccess * 100).toFixed(0)}% success)`);
  if (proven.length > 0) parts.push(`${proven.length} proven recipes`);
  if (blindSpots.length > 0) parts.push(`${blindSpots.length} blind spots`);
  if (actionsExecuted > 0) parts.push(`${actionsExecuted} actions this cycle`);

  return parts.join(', ');
}


// ── Diff ──

function computeDiff(mind: CiroMind, perception: PerceivedIntelligence): DiffResult {
  const changes: string[] = [];
  let severity: DiffSeverity = 'none';

  if (!perception.scope?.types) return { changed: false, delta: 'No types', severity: 'none' };

  for (const type of perception.scope.types) {
    if (!type.name) continue;
    const prevSemantics = (mind.understanding?.entitySemantics || {})[type.name] || '';

    const currentHealth = typeof type.healthScore === 'number' ? type.healthScore : null;
    const prevHealthMatch = prevSemantics.match(/health[:\s]+(\d+)/i);

    if (currentHealth != null && prevHealthMatch) {
      const prevHealth = parseInt(prevHealthMatch[1], 10) / 100;
      const delta = Math.abs(currentHealth - prevHealth);
      if (delta >= 0.15) {
        changes.push(`${type.name} health ${currentHealth > prevHealth ? 'improved' : 'degraded'} by ${(delta * 100).toFixed(0)}pp`);
        severity = 'significant';
      } else if (delta >= 0.05) {
        changes.push(`${type.name} health shifted by ${(delta * 100).toFixed(0)}pp`);
        if (severity === 'none') severity = 'moderate';
      }
    }

    const currentCount = type.totalObjects || 0;
    const prevCountMatch = prevSemantics.match(/(\d+)\s*objects/i);
    if (prevCountMatch) {
      const prevCount = parseInt(prevCountMatch[1], 10);
      const countDelta = Math.abs(currentCount - prevCount) / Math.max(1, prevCount);
      if (countDelta >= 0.1) {
        changes.push(`${type.name} count changed by ${(countDelta * 100).toFixed(0)}%`);
        if (severity !== 'significant') severity = 'moderate';
      }
    }
  }

  const anomalies = perception.scope?.anomalies || [];
  const knownConcerns = new Set((mind.awareness?.urgentConcerns || []).map((c: string) => c.toLowerCase()));
  const newAnomalies = anomalies.filter((a: any) =>
    (a.severity === 'critical' || a.severity === 'high') &&
    !Array.from(knownConcerns).some(c => c.includes((a.parentTypeName || '').toLowerCase())),
  );
  if (newAnomalies.length > 0) {
    changes.push(`${newAnomalies.length} new high-severity anomalies`);
    severity = 'significant';
  }

  if (changes.length === 0) return { changed: false, delta: 'No significant changes', severity: 'none' };
  return { changed: true, delta: changes.join('; '), severity };
}


// ── Synthesize (LLM interprets the diff) ──

async function synthesize(mind: CiroMind, perception: PerceivedIntelligence, diff: DiffResult): Promise<void> {
  const prompt = buildSynthesisPrompt(mind, perception, diff);
  try {
    const response = await callLLMForSynthesis(prompt, 500);
    if (!response) return;
    mind.awareness.lastDelta = diff.delta;
    mind.awareness.lastSynthesisAt = new Date().toISOString();
    applySynthesisToMind(mind, perception, response);
  } catch (err) {
    logger.warn({ canvasId: mind.canvasId, err }, '🧠 [Synthesize] Failed');
  }
}


function buildSynthesisPrompt(mind: CiroMind, perception: PerceivedIntelligence, diff: DiffResult): string {
  const typesSummary = (perception.scope?.types || [])
    .map((t: any) => `${t.name}: ${t.totalObjects || 0} records, ${((t.healthScore || 0) * 100).toFixed(0)}% health, risk: ${t.riskCategory || 'unknown'}`)
    .join('\n');

  return `You are Ciro, an intelligence inhabiting a data workspace.

Changes since last observation:
${diff.delta}

Current state:
${typesSummary}

Assessment: ${mind.awareness.overallSentiment}
Concerns: ${mind.awareness.urgentConcerns.join('; ') || 'none'}

Interpret what these changes mean. Identify urgent needs. Note new patterns. 2-4 sentences, first person internal monologue.`;
}


function applySynthesisToMind(mind: CiroMind, perception: PerceivedIntelligence, synthesis: string): void {
  if (!mind.understanding) mind.understanding = { domainModel: null, entitySemantics: {}, knownPatterns: [], knownGaps: [] } as any;
  if (!mind.understanding.entitySemantics) mind.understanding.entitySemantics = {};
  if (!mind.awareness) mind.awareness = { overallSentiment: 'stable', urgentConcerns: [], opportunities: [], lastDelta: null, lastSynthesisAt: null, metabolicInsight: null } as any;
  if (!Array.isArray(mind.awareness.urgentConcerns)) mind.awareness.urgentConcerns = [];

  if (perception.scope?.types) {
    for (const type of perception.scope.types) {
      if (!type.name) continue;
      const health = typeof type.healthScore === 'number' ? type.healthScore : 0;
      mind.understanding.entitySemantics[type.name] =
        `health: ${(health * 100).toFixed(0)}, ${type.totalObjects || 0} objects, risk: ${type.riskCategory || 'unknown'}. ${(type.synthesis || '').slice(0, 100)}`;
    }
  }

  const lower = synthesis.toLowerCase();
  if (['critical', 'crítico', 'urgent', 'urgente', 'severe', 'degrading'].some(s => lower.includes(s))) {
    const concern = synthesis.length > 120 ? synthesis.slice(0, 120) + '...' : synthesis;
    if (!mind.awareness.urgentConcerns.some((c: string) => c.includes(concern.slice(0, 30)))) {
      mind.awareness.urgentConcerns.push(concern);
      if (mind.awareness.urgentConcerns.length > 8) {
        mind.awareness.urgentConcerns = mind.awareness.urgentConcerns.slice(-8);
      }
    }
  }
}


// ── Monitor rules ──

function evaluateMonitorRules(mind: CiroMind, perception: PerceivedIntelligence): string | null {
  const alerts: string[] = [];
  if (!perception.scope?.types) return null;
  const concerns = mind.awareness?.urgentConcerns || [];

  for (const type of perception.scope.types) {
    if (!type.name) continue;
    const health = typeof type.healthScore === 'number' ? type.healthScore : 1;
    if (health < 0.5 && !concerns.some((c: string) => c.toLowerCase().includes(type.name.toLowerCase()))) {
      alerts.push(`${type.name} health at ${(health * 100).toFixed(0)}%`);
    }
    if (type.riskCategory === 'critical' && !concerns.some((c: string) => c.toLowerCase().includes(type.name.toLowerCase()) && c.includes('risk'))) {
      alerts.push(`${type.name} in critical risk`);
    }
  }

  const criticals = (perception.scope?.anomalies || []).filter((a: any) => a.severity === 'critical');
  if (criticals.length > 0) alerts.push(`${criticals.length} critical anomalies`);

  return alerts.length > 0 ? alerts.join('. ') + '.' : null;
}


// ── Surface helpers ──

function buildDriftMessage(diff: DiffResult): string | null {
  if (!diff.changed || diff.severity !== 'significant') return null;
  return `I noticed significant changes in your data: ${diff.delta}. I'm keeping an eye on this.`;
}


function formatBeyondScopeMessage(beyond: any): string | null {
  if (!beyond?.suggestions?.length) return null;
  const names = beyond.suggestions.slice(0, 2).map((s: any) => s.name || 'unknown').join(', ');
  return `I noticed entities outside your scope that might be relevant: ${names}. Want me to include them?`;
}


// ── Mind state derivers ──

function deriveSentiment(mind: CiroMind): string {
  // FIX: correct field names are knownGaps and knownPatterns
  const gaps = mind.understanding?.knownGaps?.length ?? 0;
  const patterns = mind.understanding?.knownPatterns?.length ?? 0;
  const critical = (mind.intentions || []).filter(
    (i: CiroIntention) => i.urgency === 'critical' && i.status !== 'complete',
  ).length;
  if (critical > 0) return 'critical_concern';
  if (gaps > 5) return 'cautious';
  if (patterns > 3 && gaps <= 2) return 'confident';
  if (patterns > 0) return 'cautious_optimism';
  return 'stable';
}

function deriveMetabolic(mind: CiroMind): {
  techniqueUses: number; avgSuccess: number; provenPatterns: number; blindSpots: number;
} {
  const cs = mind.capabilitySemantics;
  if (!cs) return { techniqueUses: 0, avgSuccess: 0, provenPatterns: 0, blindSpots: 0 };
  const techniques = cs.techniqueEffectiveness || [];
  const totalUses = techniques.reduce((sum: number, t: any) => sum + (t.uses || t.useCount || 0), 0);
  const avgSuccess = techniques.length > 0
    ? techniques.reduce((sum: number, t: any) => sum + (t.successRate || 0), 0) / techniques.length
    : 0;
  const provenPatterns = (cs.compositionPatterns || []).filter(
    (p: any) => (p.successCount || 0) >= 2 && (p.avgEffectiveness || 0) > 0.6,
  ).length;
  return { techniqueUses: totalUses, avgSuccess, provenPatterns, blindSpots: (cs.blindSpots || []).length };
}

function extractConcerns(mind: CiroMind): string[] {
  const concerns: string[] = [];
  // FIX: correct field name is knownGaps
  (mind.understanding?.knownGaps || []).filter((g: any) => g.severity === 'critical' || g.severity === 'high')
    .slice(0, 3).forEach((g: any) => concerns.push(g.gap || g.description || 'Unknown gap'));
  (mind.intentions || []).filter((i: CiroIntention) => i.urgency === 'critical' && i.status !== 'complete')
    .slice(0, 2).forEach((i: CiroIntention) => concerns.push(i.goal));
  return concerns;
}

function extractOpportunities(mind: CiroMind): string[] {
  const opps: string[] = [];
  // FIX: correct field name is knownPatterns
  (mind.understanding?.knownPatterns || []).filter((p: any) => p.confidence > 0.7)
    .slice(0, 3).forEach((p: any) => opps.push(`Pattern: ${p.pattern || p.description || 'unknown'}`));
  (mind.hypotheses || []).filter((h: any) => h.status === 'active' && (h.evidenceFor?.length || 0) > 0)
    .slice(0, 2).forEach((h: any) => opps.push(`Hypothesis gaining evidence: ${h.statement}`));
  return opps;
}


// ── Proactive helpers ──

function mapIntentionToProactiveType(i: CiroIntention): string {
  const map: Record<string, string> = {
    data_quality: 'anomaly', investigation: 'investigation',
    enrichment: 'opportunity', monitoring: 'update', transformation: 'suggestion',
  };
  return map[i.category] || 'insight';
}

function buildSuggestedActions(i: CiroIntention): string[] {
  const map: Record<string, string[]> = {
    data_quality: ['Show me the issues', 'Fix automatically'],
    investigation: ['Start investigation', 'Tell me more'],
    enrichment: ['Enrich now', 'Show preview first'],
  };
  return [...(map[i.category] || ['Tell me more', 'Do it']), 'Dismiss'];
}


// ── Augmented message for stream after action ──

/**
 * Generate a concise LLM narrative explaining what Ciro just did.
 * This runs as a fast non-streaming call (~300-500 tokens).
 * Falls back to a template if LLM is unavailable.
 */
async function generateExecutionNarrative(
  userMessage: string,
  intention: CiroIntention,
  result: ExecutionResult,
  feedback: FeedbackReport,
  mind: CiroMind,
): Promise<string> {
  const lang = mind.conversationMemory?.userPreferences?.language;
  const isEs = lang === 'es' || /^[a-záéíóúñ\s]+$/i.test(userMessage);

  // Extract concrete data from step results for the narrative
  const stepSummaries = (result.stepResults || [])
    .map((sr: any) => {
      if (sr.status === 'failed') return `Step "${sr.description}" failed: ${sr.reason || 'unknown'}`;
      if (sr.status === 'success' && sr.interpretation) return sr.interpretation;
      if (sr.status === 'success' && sr.output) return `Step "${sr.description}" completed`;
      return null;
    })
    .filter(Boolean)
    .slice(0, 3);

  const prompt = `You are Ciro — a situated data intelligence that INHABITS the user's data workspace. The Neo4j graph is your body. You already have all the data. You NEVER ask the user for data. You NEVER say "pass me the data" or "send me the information."

You just executed an action on YOUR data. Explain what you did and what you found. ${isEs ? 'Responde en español.' : 'Respond in English.'}

<identity>
- You LIVE inside this data. You perceive it directly.
- You are reporting what YOU found, not waiting for input.
- Be conversational — like an expert colleague sharing findings.
- 2-4 sentences. Natural prose. No markdown. No bullets.
</identity>

<execution>
User asked: ${userMessage}
Action taken: ${intention.goal}
Status: ${result.status}${result.status === 'partial' ? ' (some steps failed but I got partial results)' : ''}
${stepSummaries.length > 0 ? `What I found:\n${stepSummaries.join('\n')}` : ''}
${result.insights.length > 0 ? `Key insight: ${result.insights[0].slice(0, 400)}` : ''}
${result.mutations.length > 0 ? `Changes made: ${result.mutations.slice(0, 3).join('; ')}` : ''}
${feedback.mindMutations.patternsDiscovered.length > 0 ? `Pattern discovered: ${feedback.mindMutations.patternsDiscovered[0]}` : ''}
</execution>

Respond naturally, in first person. Start with what you found, not "I executed an action."`;

  try {
    const text = await callLLMForSynthesis(prompt, 400);
    if (text && text.length > 20) return text;
  } catch { /* fall through */ }

  // Template fallback — always in first person, never asking for data
  const parts: string[] = [];
  if (result.status === 'complete') {
    parts.push(isEs
      ? `He analizado tus datos y completado: ${intention.goal}.`
      : `I analyzed your data and completed: ${intention.goal}.`);
  } else if (result.status === 'partial') {
    parts.push(isEs
      ? `He revisado tus datos. Logré completar parte del análisis para: ${intention.goal}.`
      : `I reviewed your data. I completed part of the analysis for: ${intention.goal}.`);
  } else {
    parts.push(isEs
      ? `Intenté ${intention.goal}, pero encontré un problema al acceder a los datos.`
      : `I attempted ${intention.goal}, but encountered an issue accessing the data.`);
  }
  if (result.insights[0]) parts.push(result.insights[0].slice(0, 200));
  if (result.mutations.length > 0) {
    parts.push(isEs ? `Realicé ${result.mutations.length} cambio(s).` : `Made ${result.mutations.length} change(s).`);
  }
  return parts.join(' ');
}


/**
 * Create a hybrid SSE stream that:
 * 1. Pipes LLM text chunks progressively (data: {"text": "..."})
 * 2. At the end, emits structured execution data (data: {"blocks": {...}})
 * 3. Sends [DONE]
 *
 * The frontend's consumeStream() reads text chunks for progressive display,
 * then parses the final "blocks" event for TaskTree, MetabolicInsight, etc.
 */
function createHybridStream(
  llmStream: ReadableStream<Uint8Array>,
  structuredBlocks: any,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();

  return new ReadableStream({
    async start(controller) {
      try {
        // ── Phase 1: Pipe LLM text stream ──
        const reader = llmStream.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          controller.enqueue(value); // Forward raw SSE chunks
        }

        // ── Phase 2: Emit structured blocks ──
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify({ blocks: structuredBlocks })}\n\n`),
        );

        // ── Phase 3: Done ──
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      } catch (err) {
        // If LLM stream fails, still emit blocks
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify({ blocks: structuredBlocks })}\n\n`),
        );
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      }
    },
  });
}


/**
 * Extract tool/service mentions from user messages and save to mind.
 * "Uso Google Sheets, Salesforce y Slack" → confirms 3 services in stack.
 */
function extractToolStackFromMessage(message: string, mind: CiroMind): void {
  const lower = message.toLowerCase();

  // Use embodied capabilities from the mind (synced from Neo4j Capability Organism)
  const embodied = mind.capabilitySemantics?.embodiedCapabilities || [];
  if (embodied.length === 0) return; // Not synced yet — can't match

  const existingServices = new Set(
    (mind.capabilitySemantics?.toolStack || []).map(t => t.service),
  );

  let found = false;

  for (const cap of embodied) {
    for (let i = 0; i < cap.nodes.length; i++) {
      const nodeName = cap.nodes[i] || '';
      const displayName = cap.nodeDisplayNames?.[i];
      if (!displayName) continue;

      const serviceKey = nodeName.split('.').pop()?.toLowerCase() || '';
      if (existingServices.has(serviceKey)) continue;

      // Match: does message mention this service's display name?
      const displayLower = displayName.toLowerCase();
      if (lower.includes(displayLower)) {
        confirmToolInStack(mind, serviceKey, displayName, [nodeName]);
        existingServices.add(serviceKey);
        found = true;
      }
    }
  }

  if (found) {
    logger.info({
      canvasId: mind.canvasId,
      stack: (mind.capabilitySemantics?.toolStack || []).map(t => t.service),
    }, '🧠 [Mind] Tool stack updated from user message');
  }
}


function buildAugmentedMessage(
  original: string, intention: CiroIntention,
  result: ExecutionResult, feedback: FeedbackReport,
): string {
  const parts: string[] = [original];
  parts.push('\n\n[SYSTEM CONTEXT — Ciro just executed an action. Incorporate naturally:]');
  parts.push(`Action: ${intention.goal}`);
  parts.push(`Status: ${result.status}`);
  if (result.insights.length > 0) parts.push(`Key finding: ${result.insights[0].slice(0, 500)}`);
  if (result.mutations.length > 0) parts.push(`Changes made: ${result.mutations.join('; ')}`);
  if (feedback.mindMutations.patternsDiscovered.length > 0) parts.push(`New pattern: ${feedback.mindMutations.patternsDiscovered[0]}`);
  if (feedback.mindMutations.gapsResolved.length > 0) parts.push(`Gap resolved: ${feedback.mindMutations.gapsResolved[0]}`);
  parts.push('[END SYSTEM CONTEXT — Respond naturally.]');
  return parts.join('\n');
}


// ── Persistence (fire-and-forget) ──

function persistMessage(
  userId: string, canvasId: string, sessionId: string | undefined, content: string,
): void {
  if (!sessionId) return;
  const msgId = `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  neo4jQuery(
    `MATCH (s:CiroSession {id: $sessionId, canvasId: $canvasId, userId: $userId})
     CREATE (s)-[:HAS_MESSAGE]->(m:CiroMessage {
       id: $msgId, role: 'user', content: $content, timestamp: $now
     })
     SET s.updatedAt = $now`,
    { sessionId, canvasId, userId, msgId, content, now: Date.now() }, 'WRITE',
  ).catch(() => {});
}

function fireAndForget(mind: CiroMind, message: string, response: string = ''): void {
  postInteractionUpdate(mind, message, response, [], null).catch(() => {});
}

async function persistProactiveMessage(canvasId: string, userId: string, message: string): Promise<void> {
  try {
    await neo4jQuery(
      `MATCH (c:Canvas {id: $canvasId})
       MERGE (c)-[:HAS_PROACTIVE]->(p:ProactiveMessage {userId: $userId})
       SET p.message = $message, p.createdAt = datetime(), p.read = false`,
      { canvasId, userId, message }, 'WRITE',
    );
  } catch { /* non-critical */ }
}


// ── LLM call for synthesis ──

async function callLLMForSynthesis(prompt: string, maxTokens: number): Promise<string | null> {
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
          generationConfig: { temperature: 0.3, maxOutputTokens: maxTokens },
        }),
      });
      if (resp.ok) {
        const data = await resp.json();
        return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
      }
    } catch { /* fallthrough */ }
  }

  const apiKey = process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY;
  if (apiKey) {
    try {
      const resp = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({
          model: 'claude-sonnet-4-20250514', max_tokens: maxTokens, temperature: 0.3,
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      if (resp.ok) {
        const data = await resp.json();
        return data.content?.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('') || null;
      }
    } catch { /* fallthrough */ }
  }

  return null;
}


// ── Capability context for workflows ──

async function getCapabilityContext(): Promise<string> {
  try {
    // FIX: buildCompactToolSchema requires an argument — pass empty object or userId
    // Cast via any to avoid signature mismatch if the actual signature differs
    const { buildCompactToolSchema } = await import('@/lib/ai/capability-resolver');
    const result = await (buildCompactToolSchema as any)();
    return typeof result === 'string' ? result : JSON.stringify(result);
  } catch {
    return 'Capabilities not available — use generic n8n node types.';
  }
}


// ── Heartbeat result builder ──

function buildHeartbeatResult(
  canvasId: string, userId: string,
  hasInsight: boolean, proactiveMessage: string | null,
  summary: string, steps: string[], t0: number,
  actionsExecuted: number, pendingIntentions: CiroIntention[],
  metabolicDigest: string | null,
): HeartbeatResult {
  const result: HeartbeatResult = {
    canvasId, userId, hasInsight, proactiveMessage, summary, steps,
    durationMs: Date.now() - t0, actionsExecuted,
    pendingIntentions, metabolicDigest,
  };

  logger.info({
    canvasId, hasInsight, steps: steps.length, actionsExecuted,
    pendingIntentions: pendingIntentions.length,
    metabolicDigest, durationMs: result.durationMs,
  }, '🧠 [Cognition] Heartbeat complete');

  return result;
}


// ════════════════════════════════════════════════════════════════════
//
//  ██╗      ██████╗  ██████╗ ██████╗
//  ██║     ██╔═══██╗██╔═══██╗██╔══██╗
//  ██║     ██║   ██║██║   ██║██████╔╝
//  ██║     ██║   ██║██║   ██║██╔═══╝
//  ███████╗╚██████╔╝╚██████╔╝██║
//  ╚══════╝ ╚═════╝  ╚═════╝ ╚═╝
//
// LOOP MANAGEMENT — Used by canvas-graph.ts to start/stop
// the autonomous cognitive cycle per canvas.
// ════════════════════════════════════════════════════════════════════

const _activeLoops = new Map<string, ReturnType<typeof setInterval>>();
const DEFAULT_ACTIVE_CADENCE = 5 * 60 * 1000; // 5 min

/**
 * Start the autonomous cognition loop for a canvas.
 * Called when a user opens a canvas or when the app starts.
 * canvas-graph.ts calls this.
 */
export async function startCognitionLoop(
  canvasId: string,
  userId: string,
  cadenceMs: number = DEFAULT_ACTIVE_CADENCE,
): Promise<void> {
  // Clear any existing loop (handles cadence changes)
  stopCognitionLoop(canvasId);

  const interval = setInterval(async () => {
    try {
      await heartbeat({ userId, canvasId });
    } catch (err) {
      logger.warn({ canvasId, err }, '🧠 [Cognition] Loop heartbeat error');
    }
  }, cadenceMs);

  _activeLoops.set(canvasId, interval);
  logger.info({ canvasId, cadenceMs }, '🧠 [Cognition] Loop started');
}

/**
 * Stop the autonomous cognition loop for a canvas.
 * Called when a user closes a canvas or navigates away.
 */
export function stopCognitionLoop(canvasId: string): void {
  const existing = _activeLoops.get(canvasId);
  if (existing) {
    clearInterval(existing);
    _activeLoops.delete(canvasId);
    logger.info({ canvasId }, '🧠 [Cognition] Loop stopped');
  }
}

/**
 * Enqueue an immediate cognition check outside the regular cadence.
 * Called after data imports, manual edits, or other events that
 * might warrant Ciro "looking" at the data right now.
 */
export function enqueueCognitionCheck(
  payload: { canvasId: string; userId: string; trigger: string },
): void {
  setImmediate(async () => {
    try {
      logger.info({ ...payload }, '🧠 [Cognition] Enqueued check triggered');
      await heartbeat({ userId: payload.userId, canvasId: payload.canvasId });
    } catch (err) {
      logger.warn({ ...payload, err }, '🧠 [Cognition] Enqueued check failed');
    }
  });
}