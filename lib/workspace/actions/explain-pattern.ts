// ═══════════════════════════════════════════════════════════════════
// lib/workspace/actions/explain-pattern.ts
//
// Workspace Action: explain_pattern
// Category: reasoner / insight
//
// The first act of true intelligence: Ciro doesn't just SEE a
// pattern — it EXPLAINS why it exists.
//
// Input: A pattern description + the full organism context
// Output: A reasoned explanation with evidence, in domain language
// ═══════════════════════════════════════════════════════════════════

import { neo4jQuery } from '@/lib/db/neo4j';
import type { ActionExecutionContext, ActionResult } from '../types';

export async function explainPattern(ctx: ActionExecutionContext): Promise<ActionResult> {
  const { canvasId, userId, params } = ctx;
  const patternDescription = params.patternDescription;
  const relevantTypes: string[] = params.relevantTypes || [];

  if (!patternDescription) {
    return { success: false, summary: 'patternDescription is required — what should Ciro explain?' };
  }

  // ── Gather the full organism context ──
  const organism = await gatherOrganismContext(canvasId, userId, relevantTypes);

  if (!organism) {
    return { success: false, summary: 'Could not access the data organism for this canvas.' };
  }

  // ── Build the reasoning prompt ──
  const reasoningPrompt = buildReasoningPrompt(patternDescription, organism);

  // ── Call the LLM to reason ──
  const reasoning = await callReasoningLLM(reasoningPrompt);

  if (!reasoning) {
    return {
      success: false,
      summary: 'Could not generate an explanation right now. Please try again.',
    };
  }

  return {
    success: true,
    data: {
      pattern: patternDescription,
      explanation: reasoning.explanation,
      evidence: reasoning.evidence,
      confidence: reasoning.confidence,
      suggestedActions: reasoning.suggestedActions,
    },
    summary: reasoning.explanation,
    ciroSummary: reasoning.explanation,
    suggestedFollowUps: reasoning.suggestedActions?.map((a: string) => a) || [],
  };
}

// ── Gather organism data relevant to the pattern ──
async function gatherOrganismContext(
  canvasId: string,
  userId: string,
  filterTypes: string[],
): Promise<OrganismSnapshot | null> {
  try {
    // Types with synthesis + anomalies + segments
    const typesQuery = filterTypes.length > 0
      ? `MATCH (c:Canvas {id: $canvasId, userId: $userId})-[:CANVAS_SCOPE]->(ot:ObjectType)
         WHERE ot.name IN $filterTypes
         RETURN ot.name AS name, ot.totalObjects AS total,
                ot.synthesis AS synthesis, ot.schemaAnalysis AS schema,
                ot.populationAnalysis AS population, ot.relationshipTopology AS topology`
      : `MATCH (c:Canvas {id: $canvasId, userId: $userId})-[:CANVAS_SCOPE]->(ot:ObjectType)
         RETURN ot.name AS name, ot.totalObjects AS total,
                ot.synthesis AS synthesis, ot.schemaAnalysis AS schema,
                ot.populationAnalysis AS population, ot.relationshipTopology AS topology`;

    const types = await neo4jQuery<any>(typesQuery, { canvasId, userId, filterTypes }, 'READ');

    // Anomalies
    const anomalies = await neo4jQuery<any>(
      `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE {role: 'anomaly'}]->(a:Anomaly)
       MATCH (ot:ObjectType {id: a.parentTypeId})
       RETURN ot.name AS typeName, a.anomalyType AS type,
              a.severity AS severity, a.description AS description`,
      { canvasId }, 'READ',
    );

    // Relationships
    const rels = await neo4jQuery<any>(
      `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE]->(a:ObjectType)
       MATCH (c)-[:CANVAS_SCOPE]->(b:ObjectType)
       WHERE a.id < b.id
       MATCH (a)-[r:RELATES_TO|DEPENDS_ON|INFERRED_FK]-(b)
       RETURN a.name AS from, b.name AS to, type(r) AS relType`,
      { canvasId }, 'READ',
    );

    return {
      types: types.map((t: any) => ({
        name: t.name,
        total: toNum(t.total),
        synthesis: t.synthesis || '',
        segments: extractSegments(t.population),
        anomalies: anomalies.filter((a: any) => a.typeName === t.name),
        schema: safeParse(t.schema),
      })),
      relationships: rels.map((r: any) => `${r.from} → ${r.to} (${r.relType})`),
      anomalies: anomalies.map((a: any) => ({
        type: a.typeName, severity: a.severity, description: a.description,
      })),
    };
  } catch {
    return null;
  }
}

// ── Build the reasoning prompt ──
function buildReasoningPrompt(pattern: string, org: OrganismSnapshot): string {
  const typeDescriptions = org.types.map(t => {
    let desc = `${t.name} (${t.total.toLocaleString()} records): ${t.synthesis}`;
    if (t.anomalies.length > 0) {
      desc += `\n  Issues: ${t.anomalies.map((a: any) => a.description).join('; ')}`;
    }
    if (t.segments.length > 0) {
      desc += `\n  Groups: ${t.segments.map((s: any) => `${s.name} (${s.count})`).join(', ')}`;
    }
    return desc;
  }).join('\n\n');

  return `You are an expert data analyst. The user has a data workspace with the following entities:

${typeDescriptions}

Relationships: ${org.relationships.join(', ') || 'none detected'}

Known issues across all data:
${org.anomalies.map(a => `- [${a.severity}] ${a.type}: ${a.description}`).join('\n') || 'none'}

THE PATTERN TO EXPLAIN:
"${pattern}"

Provide your analysis as JSON:
{
  "explanation": "2-4 sentence explanation in plain language. Talk about the REAL THINGS the data represents (birds, orders, patients), not database concepts. Why is this pattern happening?",
  "evidence": ["specific fact 1 from the data that supports this", "specific fact 2", ...],
  "confidence": "high" | "medium" | "low",
  "suggestedActions": ["what the user should do about it — be specific and actionable"]
}

Respond ONLY with JSON. No markdown fences.`;
}

// ── Call the reasoning LLM ──
async function callReasoningLLM(prompt: string): Promise<any> {
  // Try Claude first (better reasoning)
  const claudeKey = process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY;
  if (claudeKey) {
    try {
      const resp = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': claudeKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: process.env.CIRO_REASONER_MODEL || 'claude-sonnet-4-20250514',
          max_tokens: 1024,
          temperature: 0.3,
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

  // Fallback: Gemini
  const geminiKey = process.env.GOOGLE_AI_API_KEY || process.env.GEMINI_API_KEY;
  if (geminiKey) {
    try {
      const model = process.env.CIRO_REASONER_MODEL || 'gemini-2.0-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiKey}`;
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

// ── Types ──
interface OrganismSnapshot {
  types: Array<{
    name: string; total: number; synthesis: string;
    segments: any[]; anomalies: any[]; schema: any;
  }>;
  relationships: string[];
  anomalies: Array<{ type: string; severity: string; description: string }>;
}

// ── Helpers ──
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
function extractSegments(popRaw: any): any[] {
  const pop = safeParse(popRaw);
  return (pop.segments || pop.topSegments || []).map((s: any) => ({
    name: s.name, count: toNum(s.count || s.estimatedCount),
  }));
}