// ═══════════════════════════════════════════════════════════════════
// lib/workspace/actions/anomaly-explain.ts
//
// Workspace Action: anomaly_explain
// Category: reasoner / insight
//
// Goes deeper than explain_pattern. Takes a specific anomaly
// detected by the organism and produces a root cause analysis
// with evidence chain and concrete resolution steps.
// ═══════════════════════════════════════════════════════════════════

import { neo4jQuery } from '@/lib/db/neo4j';
import type { ActionExecutionContext, ActionResult } from '../types';

export async function anomalyExplain(ctx: ActionExecutionContext): Promise<ActionResult> {
  const { canvasId, userId, params } = ctx;
  const anomalyDescription = params.anomalyDescription || params.patternDescription;
  const additionalContext = params.context || '';

  if (!anomalyDescription) {
    return { success: false, summary: 'Describe the anomaly you want investigated.' };
  }

  // ── Gather anomaly-specific context ──
  const anomalies = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE {role: 'anomaly'}]->(a:Anomaly)
     MATCH (ot:ObjectType {id: a.parentTypeId})
     RETURN ot.name AS typeName, ot.totalObjects AS total,
            ot.synthesis AS synthesis,
            a.anomalyType AS type, a.severity AS severity,
            a.description AS description, a.metric AS metric,
            a.expected AS expected, a.actual AS actual`,
    { canvasId }, 'READ',
  );

  // Find the best matching anomaly
  const queryLower = anomalyDescription.toLowerCase();
  const matched = anomalies.find((a: any) =>
    a.description?.toLowerCase().includes(queryLower) ||
    queryLower.includes(a.typeName?.toLowerCase()) ||
    queryLower.includes(a.type?.toLowerCase())
  );

  // Gather type context for the affected type
  const targetType = matched?.typeName || anomalies[0]?.typeName;
  let typeContext = '';
  if (targetType) {
    const types = await neo4jQuery<any>(
      `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE]->(ot:ObjectType {name: $name})
       RETURN ot.synthesis AS synthesis, ot.populationAnalysis AS pop,
              ot.schemaAnalysis AS schema, ot.totalObjects AS total`,
      { canvasId, name: targetType }, 'READ',
    );
    if (types[0]) {
      const t = types[0];
      const pop = safeParse(t.pop);
      typeContext = [
        `${targetType} (${toNum(t.total).toLocaleString()} records): ${t.synthesis || ''}`,
        pop.segments ? `Segments: ${pop.segments.map((s: any) => s.name).join(', ')}` : '',
      ].filter(Boolean).join('\n');
    }
  }

  // ── Build investigation prompt ──
  const prompt = `You are a senior data analyst investigating an anomaly in a user's data.

DATA CONTEXT:
${typeContext || 'No specific type context available.'}

ALL KNOWN ANOMALIES:
${anomalies.map((a: any) => `- [${a.severity}] ${a.typeName}: ${a.description}${a.metric ? ` (${a.metric}: expected ${a.expected}, got ${a.actual})` : ''}`).join('\n') || 'none'}

THE ANOMALY TO INVESTIGATE:
"${anomalyDescription}"
${additionalContext ? `Additional context: ${additionalContext}` : ''}
${matched ? `Matched anomaly: [${matched.severity}] ${matched.description} in ${matched.typeName}` : ''}

Provide a deep investigation as JSON:
{
  "rootCause": "1-2 sentence explanation of the likely root cause. Talk about REAL THINGS (the entities, events, processes), not database concepts.",
  "evidence": ["fact 1 that supports this diagnosis", "fact 2", ...],
  "impact": "What this means for the user's operations in plain language",
  "resolution": [
    {"action": "specific step to fix this", "effort": "quick|moderate|significant"},
    ...
  ],
  "monitoring": "How to prevent this from recurring"
}

Respond ONLY with JSON.`;

  const analysis = await callLLM(prompt);

  if (!analysis) {
    return { success: false, summary: 'Could not complete the investigation. Try again.' };
  }

  return {
    success: true,
    data: {
      anomaly: anomalyDescription,
      matchedAnomaly: matched ? { type: matched.type, severity: matched.severity, description: matched.description } : null,
      ...analysis,
    },
    summary: analysis.rootCause || 'Analysis complete.',
    ciroSummary: analysis.rootCause,
    suggestedFollowUps: (analysis.resolution || []).map((r: any) => r.action),
  };
}

// ── LLM call (Claude preferred for reasoning depth) ──
async function callLLM(prompt: string): Promise<any> {
  const claudeKey = process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY;
  if (claudeKey) {
    try {
      const resp = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': claudeKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({
          model: process.env.CIRO_REASONER_MODEL || 'claude-sonnet-4-20250514',
          max_tokens: 1024, temperature: 0.3,
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      if (resp.ok) {
        const data = await resp.json();
        const text = data.content?.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
        if (text) return safeParse(text);
      }
    } catch {}
  }

  const geminiKey = process.env.GOOGLE_AI_API_KEY || process.env.GEMINI_API_KEY;
  if (geminiKey) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${geminiKey}`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.3, maxOutputTokens: 1024 },
        }),
      });
      if (resp.ok) {
        const data = await resp.json();
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text) return safeParse(text);
      }
    } catch {}
  }

  return null;
}

function toNum(v: any): number {
  if (typeof v === 'number') return v;
  if (v?.low !== undefined) return Number(v.low ?? v);
  return Number(v) || 0;
}
function safeParse(raw: any): any {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(raw.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim()); }
  catch { return {}; }
}