// ═══════════════════════════════════════════════════════════════════
// lib/workspace/actions/update-intent.ts
//
// Workspace Action: update_intent
// Category: meta / intent
//
// The bridge between human conversation and the intent model.
// When the user says "my goal is to monitor bird migrations",
// this action:
//
//   1. Extracts intent signals from the statement
//   2. Evolves the intent model with new signals
//   3. If confidence is low, triggers onboarding dialog
//   4. Returns what Ciro understood + what it still needs
// ═══════════════════════════════════════════════════════════════════

import {
  evolveIntent,
  createEmptyIntent,
} from '../intent/intent-model';
import {
  extractSignalsFromMessage,
  createAnswerSignal,
} from '../intent/intent-signals';
import { loadIntent } from '../intent/intent-store';
import {
  createOnboardingState,
  generateOnboardingMessage,
} from '../consciousness/onboarding';
import { neo4jQuery } from '@/lib/db/neo4j';
import type { ActionExecutionContext, ActionResult } from '../types';
import type { CanvasIntent, CiroProactiveMessage } from '../types';

export async function updateIntent(ctx: ActionExecutionContext): Promise<ActionResult> {
  const { canvasId, userId, params } = ctx;
  const statement = params.statement || '';
  const questionId = params.questionId;   // If answering a specific Ciro question
  const mode = params.mode || 'auto';     // 'auto' | 'onboarding' | 'refine'

  // ── Load current state ──
  const stored = await loadIntent(userId, canvasId);
  const currentIntent = stored?.intent;

  // ── Route based on mode ──
  if (mode === 'onboarding' || !currentIntent?.primaryGoal) {
    return handleOnboarding(canvasId, userId, statement, currentIntent);
  }

  // ── Extract signals from the statement ──
  const signals = extractSignalsFromMessage(statement, currentIntent.primaryGoal);

  // Also handle direct question answers
  if (questionId) {
    signals.push(createAnswerSignal(questionId, statement));
  }

  if (signals.length === 0 && statement) {
    // No structured signals extracted — treat as a general goal refinement
    signals.push({
      type: 'goal_statement',
      content: statement,
      confidence: 0.7,
      source: 'conversation',
      timestamp: new Date().toISOString(),
      isRevision: !!currentIntent.primaryGoal,
    });
  }

  // ── Evolve intent with each signal ──
  let evolved = currentIntent;
  for (const signal of signals) {
    evolved = await evolveIntent(userId, canvasId, signal);
  }

  // ── Build response ──
  const changes = describeChanges(currentIntent, evolved);
  const nextQuestion = evolved.openQuestions[0] || null;

  const proactiveMessage: CiroProactiveMessage | undefined = nextQuestion
    ? {
        id: `msg_intent_${Date.now()}`,
        trigger: 'intent_question',
        priority: 'medium',
        content: nextQuestion,
        createdAt: new Date().toISOString(),
        seen: false,
        actedOn: false,
      }
    : undefined;

  return {
    success: true,
    data: {
      intent: evolved,
      version: (stored?.version || 0) + 1,
      signalsProcessed: signals.length,
      changes,
      nextQuestion,
      confidence: evolved.confidenceLevel,
      inferredWorkflows: evolved.inferredWorkflows,
    },
    summary: changes.length > 0
      ? `Updated understanding: ${changes.join('. ')}`
      : 'Intent confirmed — no changes needed.',
    ciroSummary: [
      `Intent updated (confidence: ${Math.round(evolved.confidenceLevel * 100)}%).`,
      changes.length > 0 ? `Changes: ${changes.join('; ')}` : 'No changes.',
      evolved.openQuestions.length > 0 ? `Still need: ${evolved.openQuestions[0]}` : 'Understanding is solid.',
    ].join(' '),
    suggestedFollowUps: [
      nextQuestion ? `Answer: ${nextQuestion}` : null,
      evolved.inferredWorkflows.length > 0 ? 'Review inferred workflows' : null,
      evolved.confidenceLevel > 0.6 ? 'Run a gap analysis to see what\'s missing' : null,
    ].filter(Boolean) as string[],
  };
}

// ============================================================================
// ONBOARDING FLOW
// ============================================================================

async function handleOnboarding(
  canvasId: string,
  userId: string,
  userResponse: string,
  currentIntent: CanvasIntent | undefined,
): Promise<ActionResult> {
  // Gather data context for intelligent onboarding
  const types = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId, userId: $userId})-[:CANVAS_SCOPE]->(ot:ObjectType)
     RETURN ot.name AS name, ot.totalObjects AS total, ot.synthesis AS synthesis`,
    { canvasId, userId }, 'READ',
  );

  const anomalyCount = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE {role: 'anomaly'}]->(a:Anomaly)
     RETURN count(a) AS count`,
    { canvasId }, 'READ',
  );

  const state = createOnboardingState(
    types.map((t: any) => ({ name: t.name, total: toNum(t.total), synthesis: t.synthesis || '' })),
    toNum(anomalyCount[0]?.count),
  );

  const output = generateOnboardingMessage(state, userResponse || undefined);

  // If onboarding is complete, save the intent
  if (output.complete && output.finalIntent) {
    const { saveIntent } = await import('../intent/intent-store');
    await saveIntent(userId, canvasId, output.finalIntent, 'onboarding');
  }

  return {
    success: true,
    data: {
      stage: output.nextState.stage,
      complete: output.complete,
      message: output.message,
      intent: output.finalIntent || currentIntent || null,
    },
    summary: output.message?.content || 'Onboarding in progress.',
    ciroSummary: `Onboarding stage: ${output.nextState.stage}. ${output.complete ? 'Complete.' : 'Continuing.'}`,
  };
}

// ============================================================================
// CHANGE DESCRIPTION
// ============================================================================

function describeChanges(before: CanvasIntent, after: CanvasIntent): string[] {
  const changes: string[] = [];

  if (before.primaryGoal !== after.primaryGoal) {
    changes.push(after.primaryGoal
      ? `Primary goal set to: "${after.primaryGoal}"`
      : 'Primary goal cleared'
    );
  }

  const newSecondary = after.secondaryGoals.filter(g => !before.secondaryGoals.includes(g));
  if (newSecondary.length > 0) {
    changes.push(`Added secondary goals: ${newSecondary.join(', ')}`);
  }

  const newConstraints = after.constraints.filter(c => !before.constraints.includes(c));
  if (newConstraints.length > 0) {
    changes.push(`Added constraints: ${newConstraints.join(', ')}`);
  }

  if (before.dataFrequency !== after.dataFrequency && after.dataFrequency) {
    changes.push(`Data frequency: ${after.dataFrequency}`);
  }

  if (before.urgencyProfile !== after.urgencyProfile && after.urgencyProfile) {
    changes.push(`Urgency profile: ${after.urgencyProfile}`);
  }

  if (before.autonomyLevel !== after.autonomyLevel) {
    changes.push(`Autonomy level changed to ${after.autonomyLevel}`);
  }

  const confidenceChange = after.confidenceLevel - before.confidenceLevel;
  if (Math.abs(confidenceChange) > 0.05) {
    changes.push(`Understanding ${confidenceChange > 0 ? 'improved' : 'decreased'} (${Math.round(after.confidenceLevel * 100)}%)`);
  }

  const newWorkflows = after.inferredWorkflows.filter(w => !before.inferredWorkflows.includes(w));
  if (newWorkflows.length > 0) {
    changes.push(`Inferred new workflows: ${newWorkflows.join('; ')}`);
  }

  return changes;
}

function toNum(v: any): number {
  if (typeof v === 'number') return v;
  if (v?.low !== undefined) return Number(v.low ?? v);
  return Number(v) || 0;
}