// ═══════════════════════════════════════════════════════════════════
// lib/workspace/actions/propose-next-action.ts
//
// Workspace Action: propose_next_action
// Category: meta / planning
//
// The action that makes Ciro PROACTIVE rather than reactive.
// Instead of waiting for the user to ask, Ciro examines:
//
//   Intent      → What does the user want to achieve?
//   Data state  → What does the data look like right now?
//   Gaps        → What's missing between intent and reality?
//   History     → What has already been tried?
//   Trust level → What is Ciro allowed to do autonomously?
//
// And proposes the SINGLE BEST next action with clear reasoning.
// ═══════════════════════════════════════════════════════════════════

import { computeAwareness, type AwarenessState } from '../consciousness/ciro-consciousness';
import { shouldAskPermission, createInitialTrust } from '../consciousness/trust-system';
import type { ActionExecutionContext, ActionResult } from '../types';

export async function proposeNextAction(ctx: ActionExecutionContext): Promise<ActionResult> {
  const { canvasId, userId, params } = ctx;
  const focus = params.focus; // Optional: 'quality' | 'insight' | 'automation' | 'monitoring'

  // ── Compute full awareness ──
  const awareness = await computeAwareness(canvasId, userId);

  // ── Priority-rank all possible next actions ──
  const candidates = rankCandidates(awareness, focus);

  if (candidates.length === 0) {
    return {
      success: true,
      data: { proposal: null, reason: 'Everything looks good — no urgent actions needed.' },
      summary: 'No immediate actions needed. Your data is in good shape.',
      ciroSummary: 'Data is stable. No urgent actions to propose.',
    };
  }

  // ── Select the top proposal ──
  const top = candidates[0];
  const alternatives = candidates.slice(1, 4);

  // ── Check trust: can Ciro execute this autonomously? ──
  const trust = createInitialTrust(); // TODO: load from persistence
  const needsPermission = shouldAskPermission(trust, top.effect, top.risk);

  // ── Generate human reasoning via LLM ──
  const reasoning = await generateReasoning(top, awareness, alternatives);

  return {
    success: true,
    data: {
      proposal: {
        actionId: top.actionId,
        params: top.params,
        reasoning: reasoning || top.reasoning,
        priority: top.priority,
        effect: top.effect,
        risk: top.risk,
        needsPermission,
      },
      alternatives: alternatives.map(a => ({
        actionId: a.actionId,
        reasoning: a.reasoning,
        priority: a.priority,
      })),
      awarenessContext: {
        intentClarity: awareness.intentClarity,
        dataHealth: awareness.dataHealth,
        gaps: awareness.gaps.length,
        risks: awareness.risks.length,
        status: awareness.selfAssessment.status,
      },
    },
    summary: reasoning || top.reasoning,
    ciroSummary: reasoning || top.reasoning,
    suggestedFollowUps: alternatives.map(a => a.reasoning),
  };
}

// ============================================================================
// CANDIDATE RANKING — Priority-based action selection
// ============================================================================

interface ActionCandidate {
  actionId: string;
  params: Record<string, any>;
  reasoning: string;
  priority: number;   // Higher = more urgent
  effect: 'read' | 'write' | 'delete';
  risk: 'low' | 'medium' | 'high';
  category: 'urgent' | 'important' | 'helpful' | 'nice-to-have';
}

function rankCandidates(awareness: AwarenessState, focus?: string): ActionCandidate[] {
  const candidates: ActionCandidate[] = [];

  // ═══ TIER 1: URGENT — Must address now ═══

  // No intent → onboarding is the top priority
  if (!awareness.intent?.primaryGoal) {
    candidates.push({
      actionId: 'workspace.meta.update_intent',
      params: { statement: '' },
      reasoning: 'I need to understand your goals before I can help effectively. Let\'s start with a quick conversation about what you need.',
      priority: 100,
      effect: 'write',
      risk: 'low',
      category: 'urgent',
    });
  }

  // Critical risks
  for (const risk of awareness.risks.filter(r => r.impact === 'high')) {
    candidates.push({
      actionId: 'workspace.reasoner.anomaly_explain',
      params: { anomalyDescription: risk.description },
      reasoning: risk.description,
      priority: 90,
      effect: 'read',
      risk: 'low',
      category: 'urgent',
    });
  }

  // ═══ TIER 2: IMPORTANT — Should do soon ═══

  // Significant gaps
  for (const gap of awareness.gaps.filter(g => g.severity === 'significant')) {
    const actionId = mapGapToAction(gap);
    if (actionId) {
      candidates.push({
        actionId,
        params: {},
        reasoning: gap.description,
        priority: 70,
        effect: actionId.includes('generator') ? 'write' : 'read',
        risk: 'low',
        category: 'important',
      });
    }
  }

  // Low intent clarity → ask questions
  if (awareness.intent && awareness.intentClarity < 0.5) {
    const question = awareness.intent.openQuestions[0];
    if (question) {
      candidates.push({
        actionId: 'workspace.meta.update_intent',
        params: { statement: '' },
        reasoning: `I still have questions about your goals: "${question}"`,
        priority: 65,
        effect: 'write',
        risk: 'low',
        category: 'important',
      });
    }
  }

  // ═══ TIER 3: HELPFUL — Would add value ═══

  // High-value, low-effort opportunities
  for (const opp of awareness.opportunities.filter(o => o.value === 'high' && o.effort !== 'significant')) {
    candidates.push({
      actionId: opp.proposedAction,
      params: {},
      reasoning: opp.description,
      priority: 50,
      effect: 'read',
      risk: 'low',
      category: 'helpful',
    });
  }

  // Data health declining → suggest audit
  if (awareness.dataHealth < 60) {
    candidates.push({
      actionId: 'workspace.meta.evaluate_data_quality',
      params: {},
      reasoning: 'Data health has been declining — a quality evaluation would identify what needs attention.',
      priority: 55,
      effect: 'read',
      risk: 'low',
      category: 'helpful',
    });
  }

  // ═══ TIER 4: NICE TO HAVE ═══

  // Generate report if data is rich
  if (awareness.dataHealth > 70 && !awareness.gaps.length) {
    candidates.push({
      actionId: 'workspace.generator.generate_report',
      params: {},
      reasoning: 'Your data is in good shape — I could generate a comprehensive report to share.',
      priority: 30,
      effect: 'read',
      risk: 'low',
      category: 'nice-to-have',
    });
  }

  // ── Apply focus filter ──
  if (focus) {
    const focusBoost: Record<string, string[]> = {
      quality: ['evaluate_data_quality', 'completeness_audit', 'deduplicate', 'normalize_field'],
      insight: ['explain_pattern', 'find_hidden_segments', 'suggest_schema', 'anomaly_explain'],
      automation: ['create_monitor_rule', 'generate_report', 'draft_communication'],
      monitoring: ['create_monitor_rule', 'anomaly_explain', 'evaluate_data_quality'],
    };
    const boosted = focusBoost[focus] || [];
    for (const c of candidates) {
      if (boosted.some(b => c.actionId.includes(b))) {
        c.priority += 15;
      }
    }
  }

  // Sort by priority descending
  return candidates.sort((a, b) => b.priority - a.priority);
}

function mapGapToAction(gap: any): string | null {
  const desc = (gap.description || '').toLowerCase();
  if (/monitor/.test(desc)) return 'workspace.generator.create_monitor_rule';
  if (/quality|anomal/.test(desc)) return 'workspace.meta.evaluate_data_quality';
  if (/understanding|purpose|goal/.test(desc)) return 'workspace.meta.update_intent';
  return 'workspace.meta.gap_analysis';
}

// ============================================================================
// LLM REASONING — Make the proposal human and domain-aware
// ============================================================================

async function generateReasoning(
  top: ActionCandidate,
  awareness: AwarenessState,
  alternatives: ActionCandidate[],
): Promise<string | null> {
  const prompt = `You are Ciro, a data assistant. Explain to the user why you're proposing this next action.

PROPOSED ACTION: ${top.actionId} — ${top.reasoning}
PRIORITY: ${top.category}
USER'S GOAL: ${awareness.intent?.primaryGoal || 'Not yet defined'}
DATA HEALTH: ${awareness.dataHealth}/100
CURRENT GAPS: ${awareness.gaps.map(g => g.description).join('; ') || 'none'}
ALTERNATIVES CONSIDERED: ${alternatives.map(a => a.reasoning).join('; ') || 'none'}

Write 2-3 sentences explaining WHY this is the right next step.
Talk about the user's ACTUAL DATA and goals — not internal metrics.
Be specific and actionable. End with what Ciro will do.
Respond in the same language as the user's goal (Spanish if Spanish, English if English).
Output ONLY the explanation text.`;

  const key = process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY;
  if (!key) return null;

  try {
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: 'claude-sonnet-4-20250514', max_tokens: 300, temperature: 0.5,
        messages: [{ role: 'user', content: prompt }],
      }),
    });
    if (resp.ok) {
      const d = await resp.json();
      return d.content?.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('') || null;
    }
  } catch {}
  return null;
}