// ═══════════════════════════════════════════════════════════════════
// lib/workspace/actions/evaluate-data-quality.ts
//
// Workspace Action: evaluate_data_quality
// Category: meta / evaluation
//
// The HIGHEST-LEVEL quality assessment. Not field-level metrics.
// A holistic view: "Your data is READY for what you need" or
// "Your data has 3 problems that block your goal."
//
// Draws from:
//   - Consciousness (awareness state, gaps, risks)
//   - Intent (what does the user need the data to do?)
//   - Organism (types, anomalies, segments, relationships)
//
// Output is NEVER "Grade B, 87%". It's always domain-meaningful.
// ═══════════════════════════════════════════════════════════════════

import { neo4jQuery } from '@/lib/db/neo4j';
import { computeAwareness } from '../consciousness/ciro-consciousness';
import { loadIntentFromGraph } from '../intent/intent-store';
import type { ActionExecutionContext, ActionResult } from '../types';

export async function evaluateDataQuality(ctx: ActionExecutionContext): Promise<ActionResult> {
  const { canvasId, userId, params } = ctx;
  const scope = params.scope || 'canvas';
  const typeName = params.typeName;

  // ── Gather consciousness ──
  const awareness = await computeAwareness(canvasId, userId);
  const intent = awareness.intent;

  // ── Gather organism specifics ──
  const query = scope === 'canvas' || !typeName
    ? `MATCH (c:Canvas {id: $canvasId, userId: $userId})-[:CANVAS_SCOPE]->(ot:ObjectType)
       RETURN ot.name AS name, ot.totalObjects AS total, ot.synthesis AS synthesis,
              ot.schemaAnalysis AS schema, ot.populationAnalysis AS pop`
    : `MATCH (c:Canvas {id: $canvasId, userId: $userId})-[:CANVAS_SCOPE]->(ot:ObjectType {name: $typeName})
       RETURN ot.name AS name, ot.totalObjects AS total, ot.synthesis AS synthesis,
              ot.schemaAnalysis AS schema, ot.populationAnalysis AS pop`;

  const types = await neo4jQuery<any>(query, { canvasId, userId, typeName }, 'READ');

  if (types.length === 0) {
    return { success: false, summary: 'No data found to evaluate.' };
  }

  // ── Build quality dimensions ──
  const dimensions = assessDimensions(types, awareness);

  // ── Generate the LLM-powered assessment ──
  const assessment = await generateAssessment(dimensions, awareness, intent);

  return {
    success: true,
    data: {
      scope: typeName || 'full canvas',
      dimensions,
      readiness: assessment.readiness,
      verdict: assessment.verdict,
      blockers: assessment.blockers,
      strengths: assessment.strengths,
      nextSteps: assessment.nextSteps,
      awarenessSnapshot: {
        intentClarity: awareness.intentClarity,
        dataHealth: awareness.dataHealth,
        intentCoverage: awareness.intentCoverage,
        gapCount: awareness.gaps.length,
        riskCount: awareness.risks.length,
        opportunityCount: awareness.opportunities.length,
      },
    },
    summary: assessment.verdict,
    ciroSummary: assessment.verdict,
    suggestedFollowUps: assessment.nextSteps,
  };
}

// ============================================================================
// QUALITY DIMENSIONS
// ============================================================================

interface QualityDimension {
  name: string;
  score: number;  // 0-1
  evidence: string[];
}

function assessDimensions(types: any[], awareness: any): QualityDimension[] {
  const dimensions: QualityDimension[] = [];

  // ── Completeness: Are the important fields filled? ──
  let completenessScores: number[] = [];
  for (const t of types) {
    const schema = safeParse(t.schema);
    const cols = schema.columns || schema.properties || [];
    for (const c of cols) {
      if (c.completeness !== undefined) completenessScores.push(toNum(c.completeness));
    }
  }
  const avgCompleteness = completenessScores.length > 0
    ? completenessScores.reduce((a, b) => a + b, 0) / completenessScores.length
    : 0;
  const lowCompleteness = completenessScores.filter(c => c < 0.5).length;

  dimensions.push({
    name: 'completeness',
    score: avgCompleteness,
    evidence: [
      `${completenessScores.length} fields analyzed`,
      lowCompleteness > 0 ? `${lowCompleteness} fields have significant gaps` : 'All fields are well-populated',
    ],
  });

  // ── Consistency: Are there anomalies? ──
  const totalAnomalies = awareness.observations.filter((o: any) => o.type === 'anomaly').length;
  const highSigAnomalies = awareness.observations.filter(
    (o: any) => o.type === 'anomaly' && o.significance === 'high'
  ).length;
  const consistencyScore = totalAnomalies === 0 ? 1 : Math.max(0, 1 - (highSigAnomalies * 0.2 + totalAnomalies * 0.05));

  dimensions.push({
    name: 'consistency',
    score: consistencyScore,
    evidence: [
      totalAnomalies > 0 ? `${totalAnomalies} anomalies detected (${highSigAnomalies} critical)` : 'No anomalies detected',
    ],
  });

  // ── Relationships: Is data connected properly? ──
  const totalTypes = types.length;
  // Quick proxy: if we have multiple types, check for relationships
  const relScore = totalTypes <= 1 ? 1 : (awareness.dataHealth > 60 ? 0.8 : 0.5);

  dimensions.push({
    name: 'structure',
    score: relScore,
    evidence: [`${totalTypes} data types in scope`],
  });

  // ── Intent alignment: Is data serving the purpose? ──
  dimensions.push({
    name: 'intent_alignment',
    score: awareness.intentCoverage,
    evidence: [
      awareness.intent?.primaryGoal
        ? `Goal: "${awareness.intent.primaryGoal}"`
        : 'No defined goal — alignment cannot be measured',
      `${awareness.gaps.length} gaps between intent and data state`,
    ],
  });

  return dimensions;
}

// ============================================================================
// LLM ASSESSMENT
// ============================================================================

interface Assessment {
  readiness: 'ready' | 'almost' | 'needs_work' | 'critical';
  verdict: string;
  blockers: string[];
  strengths: string[];
  nextSteps: string[];
}

async function generateAssessment(
  dimensions: QualityDimension[],
  awareness: any,
  intent: any,
): Promise<Assessment> {
  const prompt = `You are a data quality expert. Assess this workspace holistically.

QUALITY DIMENSIONS:
${dimensions.map(d => `- ${d.name}: ${Math.round(d.score * 100)}% — ${d.evidence.join('; ')}`).join('\n')}

USER INTENT: ${intent?.primaryGoal || 'Not defined'}
DATA HEALTH: ${awareness.dataHealth}/100
GAPS: ${awareness.gaps.map((g: any) => g.description).join('; ') || 'none'}
RISKS: ${awareness.risks.map((r: any) => r.description).join('; ') || 'none'}
OPPORTUNITIES: ${awareness.opportunities.map((o: any) => o.description).join('; ') || 'none'}

Return JSON:
{
  "readiness": "ready" | "almost" | "needs_work" | "critical",
  "verdict": "2-3 sentences in domain language. NOT 'Grade B 87%'. Say what this means for the user's actual work. Be specific.",
  "blockers": ["things that PREVENT the user from achieving their goal"],
  "strengths": ["things that are working well"],
  "nextSteps": ["specific actions to take, in priority order"]
}

Respond ONLY with JSON.`;

  const result = await callLLM(prompt);
  if (result) return result;

  // Fallback: manual assessment
  const overallScore = dimensions.reduce((s, d) => s + d.score, 0) / dimensions.length;
  return {
    readiness: overallScore > 0.8 ? 'ready' : overallScore > 0.6 ? 'almost' : overallScore > 0.4 ? 'needs_work' : 'critical',
    verdict: `Data quality overview complete. Overall score: ${Math.round(overallScore * 100)}%.`,
    blockers: awareness.gaps.map((g: any) => g.description),
    strengths: dimensions.filter(d => d.score > 0.8).map(d => d.name),
    nextSteps: awareness.gaps.map((g: any) => g.suggestedAction),
  };
}

async function callLLM(prompt: string): Promise<any> {
  const key = process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY;
  if (key) {
    try {
      const resp = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({
          model: 'claude-sonnet-4-20250514', max_tokens: 800, temperature: 0.3,
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      if (resp.ok) {
        const d = await resp.json();
        const t = d.content?.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
        if (t) return safeParse(t);
      }
    } catch {}
  }
  return null;
}

function toNum(v: any): number { return typeof v === 'number' ? v : Number(v?.low ?? v) || 0; }
function safeParse(r: any): any {
  if (!r) return {}; if (typeof r === 'object') return r;
  try { return JSON.parse(String(r).replace(/```json\s*/g, '').replace(/```\s*/g, '').trim()); } catch { return {}; }
}