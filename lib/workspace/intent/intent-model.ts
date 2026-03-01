// ═══════════════════════════════════════════════════════════════════
// lib/workspace/intent/intent-model.ts
//
// INTENT MODEL — The living understanding of purpose
//
// The intent is not a static document. It's a model that:
//   - Merges new signals (from conversation, actions, data changes)
//   - Refines confidence as evidence accumulates
//   - Decays confidence when the world changes
//   - Identifies gaps in understanding
//   - Proposes questions to fill those gaps
//   - Infers workflows the user hasn't asked for yet
//
// Think of it as Ciro's theory of mind — what does the user WANT?
// ═══════════════════════════════════════════════════════════════════

import type { CanvasIntent } from '../types';
import type { IntentSignal } from './intent-signals';
import { loadIntent, saveIntent, type IntentSource } from './intent-store';

// ============================================================================
// INTENT EVOLUTION — Merge signals into the living model
// ============================================================================

/**
 * Process a new signal and evolve the intent model.
 * This is the core intelligence: how does new information
 * change Ciro's understanding of what the user wants?
 */
export async function evolveIntent(
  userId: string,
  canvasId: string,
  signal: IntentSignal,
): Promise<CanvasIntent> {
  // Load current intent (or create empty one)
  const stored = await loadIntent(userId, canvasId);
  const current = stored?.intent || createEmptyIntent();

  // Apply signal to model
  const evolved = applySignal(current, signal);

  // Recalculate confidence
  evolved.confidenceLevel = calculateConfidence(evolved);

  // Generate new open questions based on gaps
  evolved.openQuestions = identifyGaps(evolved);

  // Infer workflows that should exist
  evolved.inferredWorkflows = inferWorkflows(evolved, signal);

  // Persist
  const source = signalToSource(signal);
  await saveIntent(userId, canvasId, evolved, source);

  return evolved;
}

/**
 * Create an empty intent — the starting point before onboarding.
 */
export function createEmptyIntent(): CanvasIntent {
  return {
    primaryGoal: '',
    secondaryGoals: [],
    constraints: [],
    domainContext: '',
    dataFrequency: '',
    urgencyProfile: '',
    inferredWorkflows: [],
    confidenceLevel: 0,
    openQuestions: [
      'What is the primary purpose of this data workspace?',
      'What decisions will this data inform?',
      'How often does the data change?',
      'Who else needs to see or use this data?',
    ],
    autonomyLevel: 0,
  };
}

// ============================================================================
// SIGNAL APPLICATION — How each signal type changes the intent
// ============================================================================

function applySignal(intent: CanvasIntent, signal: IntentSignal): CanvasIntent {
  const updated = { ...intent };

  switch (signal.type) {
    case 'goal_statement':
      // User explicitly stated a goal
      if (signal.isRevision) {
        updated.primaryGoal = signal.content;
      } else if (!updated.primaryGoal) {
        updated.primaryGoal = signal.content;
      } else {
        // Add as secondary if primary already exists
        if (!updated.secondaryGoals.includes(signal.content)) {
          updated.secondaryGoals.push(signal.content);
        }
      }
      break;

    case 'domain_context':
      // User revealed domain information
      updated.domainContext = mergeContext(updated.domainContext, signal.content);
      break;

    case 'constraint':
      // User specified a constraint
      if (!updated.constraints.includes(signal.content)) {
        updated.constraints.push(signal.content);
      }
      break;

    case 'frequency_hint':
      updated.dataFrequency = signal.content;
      break;

    case 'urgency_hint':
      updated.urgencyProfile = signal.content;
      break;

    case 'action_pattern':
      // Ciro infers from what the user DOES, not what they say
      // If user keeps running completeness_audit → they care about data quality
      // If user keeps asking about specific type → that's their focus
      updated.secondaryGoals = inferGoalsFromAction(
        updated.secondaryGoals,
        signal.actionId || '',
        signal.content,
      );
      break;

    case 'question_answered':
      // User answered one of Ciro's open questions
      updated.openQuestions = updated.openQuestions.filter(
        q => q !== signal.questionId
      );
      // The answer itself may contain goal/domain/constraint signals
      // which are processed separately by intent-signals.ts
      break;

    case 'autonomy_change':
      const level = parseInt(signal.content);
      if (level >= 0 && level <= 2) {
        updated.autonomyLevel = level as 0 | 1 | 2;
      }
      break;

    case 'data_change':
      // The data itself changed — may invalidate or refine understanding
      // Slight confidence decay to trigger re-evaluation
      updated.confidenceLevel = Math.max(0, updated.confidenceLevel - 0.05);
      break;
  }

  return updated;
}

// ============================================================================
// CONFIDENCE CALCULATION — How well does Ciro understand?
// ============================================================================

/**
 * Confidence is calculated from multiple dimensions.
 * Each dimension contributes to the overall score.
 * Missing critical dimensions cap the maximum confidence.
 */
function calculateConfidence(intent: CanvasIntent): number {
  const dimensions: Array<{ name: string; weight: number; score: number }> = [
    {
      name: 'primary_goal',
      weight: 0.30,
      score: intent.primaryGoal ? goalClarity(intent.primaryGoal) : 0,
    },
    {
      name: 'domain_context',
      weight: 0.20,
      score: intent.domainContext ? Math.min(intent.domainContext.length / 100, 1) : 0,
    },
    {
      name: 'data_frequency',
      weight: 0.10,
      score: intent.dataFrequency ? 1 : 0,
    },
    {
      name: 'urgency_profile',
      weight: 0.10,
      score: intent.urgencyProfile ? 1 : 0,
    },
    {
      name: 'constraints',
      weight: 0.10,
      score: Math.min(intent.constraints.length / 2, 1), // 2+ constraints = max
    },
    {
      name: 'open_questions_resolved',
      weight: 0.10,
      score: 1 - Math.min(intent.openQuestions.length / 5, 1), // Fewer questions = higher
    },
    {
      name: 'inferred_workflows',
      weight: 0.10,
      score: Math.min(intent.inferredWorkflows.length / 3, 1), // 3+ = max
    },
  ];

  let confidence = dimensions.reduce((sum, d) => sum + d.weight * d.score, 0);

  // Cap: without a primary goal, max confidence is 0.3
  if (!intent.primaryGoal) confidence = Math.min(confidence, 0.3);

  // Cap: without domain context, max confidence is 0.5
  if (!intent.domainContext) confidence = Math.min(confidence, 0.5);

  return Math.round(confidence * 100) / 100;
}

/**
 * How clear is a goal statement?
 * Vague: "monitor data" → 0.3
 * Medium: "track bird migrations in real-time" → 0.7
 * Clear: "detect late arrivals on North Atlantic routes within 6h and alert via Slack" → 1.0
 */
function goalClarity(goal: string): number {
  let score = 0.3; // Base: having any goal

  // Contains specific domain terms?
  if (goal.length > 20) score += 0.15;
  if (goal.length > 50) score += 0.15;

  // Contains action verbs?
  const actionVerbs = ['monitor', 'detect', 'alert', 'track', 'analyze', 'report', 'predict', 'notify', 'compare'];
  if (actionVerbs.some(v => goal.toLowerCase().includes(v))) score += 0.1;

  // Contains specificity markers?
  const specificity = ['within', 'every', 'when', 'if', 'more than', 'less than', 'daily', 'weekly', 'real-time'];
  if (specificity.some(s => goal.toLowerCase().includes(s))) score += 0.15;

  // Contains channel/output?
  const channels = ['slack', 'email', 'report', 'dashboard', 'alert', 'notification', 'word', 'pdf'];
  if (channels.some(c => goal.toLowerCase().includes(c))) score += 0.15;

  return Math.min(score, 1);
}

// ============================================================================
// GAP IDENTIFICATION — What doesn't Ciro know yet?
// ============================================================================

function identifyGaps(intent: CanvasIntent): string[] {
  const gaps: string[] = [];

  if (!intent.primaryGoal) {
    gaps.push('What is the main purpose of this data workspace?');
  } else if (goalClarity(intent.primaryGoal) < 0.5) {
    gaps.push('Can you be more specific about your main goal? What decisions should this data support?');
  }

  if (!intent.domainContext) {
    gaps.push('What domain is this data from? (e.g., ornithology, e-commerce, healthcare)');
  }

  if (!intent.dataFrequency) {
    gaps.push('How often does your data change — real-time, daily, weekly?');
  }

  if (!intent.urgencyProfile) {
    gaps.push('When issues arise, how quickly do you need to know? Immediately, same day, weekly digest?');
  }

  if (intent.constraints.length === 0 && intent.confidenceLevel > 0.3) {
    gaps.push('Are there any constraints I should know about? (data residency, specific notification channels, team structure)');
  }

  if (intent.secondaryGoals.length === 0 && intent.primaryGoal) {
    gaps.push('Beyond the main goal, what other insights would be valuable from this data?');
  }

  // Keep only top 3 most important gaps
  return gaps.slice(0, 3);
}

// ============================================================================
// WORKFLOW INFERENCE — What should exist but doesn't?
// ============================================================================

function inferWorkflows(intent: CanvasIntent, _signal: IntentSignal): string[] {
  const workflows = new Set(intent.inferredWorkflows);
  const goal = (intent.primaryGoal + ' ' + intent.secondaryGoals.join(' ')).toLowerCase();

  // Pattern: monitoring language → monitoring workflow
  if (/monitor|alert|watch|notify|detect/.test(goal)) {
    workflows.add('Monitoring pipeline: check conditions → alert when threshold met');
  }

  // Pattern: reporting language → report workflow
  if (/report|summary|digest|weekly|monthly/.test(goal)) {
    workflows.add('Scheduled reporting: gather data → generate report → deliver');
  }

  // Pattern: real-time language → streaming workflow
  if (/real.?time|immediate|instant|live/.test(goal)) {
    workflows.add('Real-time pipeline: watch for changes → process → notify immediately');
  }

  // Pattern: quality language → quality workflow
  if (/quality|clean|accurate|complete|deduplicate/.test(goal)) {
    workflows.add('Data quality pipeline: audit → identify issues → fix → validate');
  }

  // Pattern: analysis language → analysis workflow
  if (/analyz|trend|predict|segment|cluster/.test(goal)) {
    workflows.add('Analysis pipeline: extract patterns → generate insights → report');
  }

  return Array.from(workflows);
}

// ============================================================================
// HELPERS
// ============================================================================

function mergeContext(existing: string, newContext: string): string {
  if (!existing) return newContext;
  if (existing.includes(newContext)) return existing;
  return `${existing}. ${newContext}`;
}

function inferGoalsFromAction(
  currentGoals: string[],
  actionId: string,
  description: string,
): string[] {
  const goals = [...currentGoals];

  // Map action patterns to inferred goals
  const actionGoalMap: Record<string, string> = {
    'field_distribution': 'Understand data distributions and patterns',
    'completeness_audit': 'Maintain high data quality',
    'deduplicate': 'Keep data clean and free of duplicates',
    'normalize_field': 'Standardize data formats for consistency',
    'explain_pattern': 'Understand root causes of data patterns',
    'generate_report': 'Regular reporting on data state',
    'create_monitor_rule': 'Proactive monitoring of data conditions',
  };

  const shortAction = actionId.split('.').pop() || '';
  const inferredGoal = actionGoalMap[shortAction];
  if (inferredGoal && !goals.includes(inferredGoal)) {
    goals.push(inferredGoal);
  }

  return goals;
}

function signalToSource(signal: IntentSignal): IntentSource {
  switch (signal.type) {
    case 'goal_statement':
    case 'constraint':
      return 'user_statement';
    case 'question_answered':
      return 'ciro_refinement';
    case 'action_pattern':
      return 'action_pattern';
    case 'data_change':
      return 'system';
    default:
      return 'conversation';
  }
}

// Re-export for convenience
export type { IntentSource };