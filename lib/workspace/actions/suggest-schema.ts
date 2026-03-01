// ═══════════════════════════════════════════════════════════════════
// lib/workspace/actions/suggest-schema.ts
//
// Workspace Action: suggest_schema
// Category: reasoner / suggestion
//
// Ciro looks at how the data IS structured and reasons about how
// it SHOULD be structured. Not in database terms — in domain terms.
//
// "You're tracking migration routes but have no field for weather
// conditions. Adding this would let you correlate delays with storms."
// ═══════════════════════════════════════════════════════════════════

import { neo4jQuery } from '@/lib/db/neo4j';
import type { ActionExecutionContext, ActionResult } from '../types';

export async function suggestSchema(ctx: ActionExecutionContext): Promise<ActionResult> {
  const { canvasId, userId, params } = ctx;
  const typeName = params.typeName; // Optional — if empty, analyze whole canvas

  // ── Gather schema intelligence ──
  const query = typeName
    ? `MATCH (c:Canvas {id: $canvasId, userId: $userId})-[:CANVAS_SCOPE]->(ot:ObjectType {name: $typeName})
       RETURN ot.name AS name, ot.totalObjects AS total, ot.synthesis AS synthesis,
              ot.schemaAnalysis AS schema, ot.populationAnalysis AS pop,
              ot.relationshipTopology AS topology`
    : `MATCH (c:Canvas {id: $canvasId, userId: $userId})-[:CANVAS_SCOPE]->(ot:ObjectType)
       RETURN ot.name AS name, ot.totalObjects AS total, ot.synthesis AS synthesis,
              ot.schemaAnalysis AS schema, ot.populationAnalysis AS pop,
              ot.relationshipTopology AS topology
       ORDER BY ot.totalObjects DESC`;

  const types = await neo4jQuery<any>(query, { canvasId, userId, typeName }, 'READ');

  if (types.length === 0) {
    return { success: false, summary: typeName ? `Type "${typeName}" not found.` : 'No data types found in canvas.' };
  }

  // ── Gather relationships ──
  const rels = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE]->(a:ObjectType)
     MATCH (c)-[:CANVAS_SCOPE]->(b:ObjectType)
     WHERE a.id < b.id
     MATCH (a)-[r:RELATES_TO|DEPENDS_ON|INFERRED_FK]-(b)
     RETURN a.name AS from, b.name AS to, type(r) AS relType`,
    { canvasId }, 'READ',
  );

  // ── Build the schema review prompt ──
  const typeDescriptions = types.map((t: any) => {
    const schema = safeParse(t.schema);
    const columns = schema.columns || schema.properties || schema.fields || [];
    const pop = safeParse(t.pop);
    const topo = safeParse(t.topology);

    return [
      `## ${t.name} (${toNum(t.total).toLocaleString()} records)`,
      t.synthesis || '',
      `Fields: ${columns.map((c: any) => `${c.name} (${c.type || c.dataType || '?'})`).join(', ') || 'unknown'}`,
      pop.segments ? `Segments: ${pop.segments.map((s: any) => s.name).join(', ')}` : '',
      topo?.linkTypes ? `Links: ${topo.linkTypes.map((l: any) => `→ ${l.targetType} (${l.name})`).join(', ')}` : '',
    ].filter(Boolean).join('\n');
  }).join('\n\n');

  const prompt = `You are a data architect reviewing a user's data model. Analyze it and suggest improvements.

CURRENT DATA MODEL:
${typeDescriptions}

RELATIONSHIPS:
${rels.map((r: any) => `${r.from} → ${r.to} (${r.relType})`).join('\n') || 'none detected'}

Provide suggestions as JSON:
{
  "assessment": "1-2 sentence overall assessment of the data model quality. Talk about what the data DOES and what's missing for the user's goals — not technical jargon.",
  "suggestions": [
    {
      "type": "missing_field" | "missing_relationship" | "redundant" | "rename" | "restructure",
      "target": "which entity this affects",
      "suggestion": "what to change — in plain language",
      "reasoning": "why this would help the user — tied to their domain",
      "impact": "high" | "medium" | "low"
    }
  ],
  "missingEntities": ["data types that probably SHOULD exist but don't — based on the domain"]
}

Think about what data a domain expert would EXPECT to see. If tracking bird migrations, they'd expect weather data, species classification, breeding sites. If managing orders, they'd expect returns, customer feedback, shipping tracking.

Respond ONLY with JSON.`;

  const analysis = await callLLM(prompt);

  if (!analysis) {
    return { success: false, summary: 'Could not generate schema suggestions. Try again.' };
  }

  return {
    success: true,
    data: {
      scope: typeName || 'full canvas',
      typesAnalyzed: types.map((t: any) => t.name),
      ...analysis,
    },
    summary: analysis.assessment || 'Schema analysis complete.',
    ciroSummary: analysis.assessment,
    suggestedFollowUps: [
      ...(analysis.suggestions || []).filter((s: any) => s.impact === 'high').map((s: any) => s.suggestion),
      ...(analysis.missingEntities || []).map((e: string) => `Consider adding: ${e}`),
    ],
  };
}

async function callLLM(prompt: string): Promise<any> {
  const claudeKey = process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY;
  if (claudeKey) {
    try {
      const resp = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': claudeKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({
          model: process.env.CIRO_REASONER_MODEL || 'claude-sonnet-4-20250514',
          max_tokens: 1500, temperature: 0.4,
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
          generationConfig: { temperature: 0.4, maxOutputTokens: 1500 },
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