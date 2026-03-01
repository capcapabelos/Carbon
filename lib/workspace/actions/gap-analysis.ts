// ═══════════════════════════════════════════════════════════════════
// lib/workspace/actions/gap-analysis.ts
//
// Workspace Action: gap_analysis
// Category: meta / planning
//
// The mirror. Shows the distance between:
//   - What the user WANTS (intent)
//   - What the data CAN DO (organism state)
//   - What's BEEN BUILT (workflows, monitor rules)
//   - What's STILL MISSING (the gaps)
//
// Each gap comes with a concrete resolution path.
// ═══════════════════════════════════════════════════════════════════

import { computeAwareness } from '../consciousness/ciro-consciousness';
import { loadIntentFromGraph } from '../intent/intent-store';
import { neo4jQuery } from '@/lib/db/neo4j';
import type { ActionExecutionContext, ActionResult } from '../types';

export async function gapAnalysis(ctx: ActionExecutionContext): Promise<ActionResult> {
  const { canvasId, userId } = ctx;

  // ── Full awareness ──
  const awareness = await computeAwareness(canvasId, userId);

  if (!awareness.intent?.primaryGoal) {
    return {
      success: true,
      data: {
        status: 'no_intent',
        message: 'Cannot perform gap analysis without understanding your goals first.',
      },
      summary: 'I need to understand your goals before I can identify gaps. Let\'s start there.',
      ciroSummary: 'No intent defined. Onboarding needed before gap analysis.',
      suggestedFollowUps: ['Tell me about your goals for this data workspace'],
    };
  }

  // ── Gather what's been built ──
  const monitors = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId})-[:HAS_MONITOR]->(mr:MonitorRule)
     RETURN mr.name AS name, mr.enabled AS enabled, mr.description AS description`,
    { canvasId }, 'READ',
  );

  // ── Build the gap map ──
  const gapMap = buildGapMap(awareness, monitors);

  // ── LLM synthesis ──
  const synthesis = await synthesizeGaps(gapMap, awareness);

  return {
    success: true,
    data: {
      intent: {
        primaryGoal: awareness.intent.primaryGoal,
        confidence: awareness.intentClarity,
      },
      coverage: {
        overall: awareness.intentCoverage,
        dimensions: gapMap.dimensions,
      },
      gaps: gapMap.gaps,
      achievements: gapMap.achievements,
      roadmap: synthesis?.roadmap || gapMap.gaps.map(g => g.resolution),
    },
    summary: synthesis?.narrative || `Found ${gapMap.gaps.length} gaps between your goals and current state.`,
    ciroSummary: synthesis?.narrative || `Gap analysis: ${gapMap.gaps.length} gaps identified, ${gapMap.achievements.length} things working well.`,
    suggestedFollowUps: (synthesis?.roadmap || gapMap.gaps.map(g => g.resolution)).slice(0, 5),
  };
}

// ============================================================================
// GAP MAP
// ============================================================================

interface GapMap {
  dimensions: Array<{
    name: string;
    status: 'complete' | 'partial' | 'missing';
    detail: string;
  }>;
  gaps: Array<{
    description: string;
    severity: 'critical' | 'significant' | 'minor';
    intentDimension: string;
    resolution: string;
    actionId: string;
    effort: 'quick' | 'moderate' | 'significant';
  }>;
  achievements: string[];
}

function buildGapMap(awareness: any, monitors: any[]): GapMap {
  const intent = awareness.intent!;
  const goal = intent.primaryGoal.toLowerCase();
  const dimensions: GapMap['dimensions'] = [];
  const gaps: GapMap['gaps'] = [];
  const achievements: string[] = [];

  // ── Dimension 1: Data exists and is understood ──
  const hasData = awareness.dataHealth > 0;
  dimensions.push({
    name: 'data_presence',
    status: hasData ? 'complete' : 'missing',
    detail: hasData ? 'Data is loaded and analyzed' : 'No data available',
  });
  if (hasData) achievements.push('Data is loaded and the organism understands its structure');
  if (!hasData) gaps.push({
    description: 'No data has been loaded into the workspace',
    severity: 'critical',
    intentDimension: 'data_presence',
    resolution: 'Connect a data source or upload data',
    actionId: 'workspace.meta.update_intent',
    effort: 'moderate',
  });

  // ── Dimension 2: Data quality sufficient for intent ──
  const qualitySufficient = awareness.dataHealth > 60;
  dimensions.push({
    name: 'data_quality',
    status: qualitySufficient ? 'complete' : awareness.dataHealth > 30 ? 'partial' : 'missing',
    detail: `Data health: ${awareness.dataHealth}/100`,
  });
  if (qualitySufficient) achievements.push('Data quality is sufficient for your goals');
  if (!qualitySufficient) {
    const criticalAnomalies = awareness.observations.filter(
      (o: any) => o.type === 'anomaly' && o.significance === 'high',
    );
    gaps.push({
      description: criticalAnomalies.length > 0
        ? `${criticalAnomalies.length} critical data issues need resolution before the data is reliable`
        : 'Overall data quality needs improvement',
      severity: criticalAnomalies.length > 0 ? 'critical' : 'significant',
      intentDimension: 'data_quality',
      resolution: 'Run a data quality evaluation and address top issues',
      actionId: 'workspace.meta.evaluate_data_quality',
      effort: 'moderate',
    });
  }

  // ── Dimension 3: Monitoring (if intent requires it) ──
  const needsMonitoring = /monitor|alert|watch|notify|detect|aviso|vigil/.test(goal);
  if (needsMonitoring) {
    const activeMonitors = monitors.filter((m: any) => m.enabled);
    dimensions.push({
      name: 'monitoring',
      status: activeMonitors.length > 0 ? 'complete' : 'missing',
      detail: activeMonitors.length > 0
        ? `${activeMonitors.length} monitor rules active`
        : 'No monitoring configured',
    });
    if (activeMonitors.length > 0) {
      achievements.push(`${activeMonitors.length} monitoring rules are watching your data`);
    } else {
      gaps.push({
        description: 'Your goal requires monitoring but no rules are set up yet',
        severity: 'significant',
        intentDimension: 'monitoring',
        resolution: 'Create monitoring rules based on your alert requirements',
        actionId: 'workspace.generator.create_monitor_rule',
        effort: 'quick',
      });
    }
  }

  // ── Dimension 4: Reporting (if intent requires it) ──
  const needsReporting = /report|informe|summary|resumen|digest|weekly|monthly/.test(goal);
  if (needsReporting) {
    dimensions.push({
      name: 'reporting',
      status: 'missing', // TODO: check if reports have been generated
      detail: 'No automated reporting configured',
    });
    gaps.push({
      description: 'Your goal includes reporting but no automated reports exist yet',
      severity: 'minor',
      intentDimension: 'reporting',
      resolution: 'Generate an initial report and consider scheduling it',
      actionId: 'workspace.generator.generate_report',
      effort: 'quick',
    });
  }

  // ── Dimension 5: Intent clarity ──
  dimensions.push({
    name: 'intent_clarity',
    status: awareness.intentClarity > 0.7 ? 'complete' : awareness.intentClarity > 0.4 ? 'partial' : 'missing',
    detail: `Understanding confidence: ${Math.round(awareness.intentClarity * 100)}%`,
  });
  if (awareness.intentClarity > 0.7) {
    achievements.push('Ciro has a clear understanding of your goals');
  } else if (intent.openQuestions.length > 0) {
    gaps.push({
      description: `Ciro still has ${intent.openQuestions.length} questions about your goals`,
      severity: 'minor',
      intentDimension: 'intent_clarity',
      resolution: 'Answer a few questions to help Ciro understand your needs better',
      actionId: 'workspace.meta.update_intent',
      effort: 'quick',
    });
  }

  return { dimensions, gaps, achievements };
}

// ============================================================================
// LLM SYNTHESIS
// ============================================================================

async function synthesizeGaps(gapMap: GapMap, awareness: any): Promise<any> {
  const prompt = `You are Ciro. Synthesize a gap analysis for the user.

THEIR GOAL: "${awareness.intent?.primaryGoal}"

WHAT'S WORKING:
${gapMap.achievements.join('\n') || 'Nothing yet — just getting started'}

GAPS (${gapMap.gaps.length}):
${gapMap.gaps.map(g => `- [${g.severity}] ${g.description} → Fix: ${g.resolution}`).join('\n') || 'none'}

DIMENSIONS:
${gapMap.dimensions.map(d => `- ${d.name}: ${d.status} — ${d.detail}`).join('\n')}

Return JSON:
{
  "narrative": "2-3 sentences explaining the current state in domain language. What's working, what's not, and what to do. NOT technical metrics — speak about real things.",
  "roadmap": ["ordered list of steps to close the gaps — specific and actionable, in the user's language"]
}

Respond ONLY with JSON.`;

  const key = process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY;
  if (!key) return null;

  try {
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: 'claude-sonnet-4-20250514', max_tokens: 600, temperature: 0.4,
        messages: [{ role: 'user', content: prompt }],
      }),
    });
    if (resp.ok) {
      const d = await resp.json();
      const t = d.content?.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
      if (t) {
        try { return JSON.parse(t.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim()); } catch {}
      }
    }
  } catch {}
  return null;
}