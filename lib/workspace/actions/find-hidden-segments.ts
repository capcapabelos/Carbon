// ═══════════════════════════════════════════════════════════════════
// lib/workspace/actions/find-hidden-segments.ts
//
// Workspace Action: find_hidden_segments
// Category: reasoner / insight
//
// The organism already knows the OBVIOUS segments (extracted from
// population analysis). This action finds the ones nobody asked for.
//
// "Your migration data has 3 known route groups, but I found a
// fourth — 47 devices that follow a corridor nobody mapped. They
// all use firmware 2.x and report at irregular intervals."
// ═══════════════════════════════════════════════════════════════════

import { neo4jQuery } from '@/lib/db/neo4j';
import type { ActionExecutionContext, ActionResult } from '../types';

export async function findHiddenSegments(ctx: ActionExecutionContext): Promise<ActionResult> {
  const { canvasId, userId, params } = ctx;
  const typeName = params.typeName;
  const maxSegments = params.maxSegments || 5;

  if (!typeName) {
    return { success: false, summary: 'typeName is required — which data should Ciro search for hidden groups?' };
  }

  // ── Gather type intelligence ──
  const types = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId, userId: $userId})-[:CANVAS_SCOPE]->(ot:ObjectType {name: $typeName})
     RETURN ot.name AS name, ot.totalObjects AS total,
            ot.synthesis AS synthesis, ot.schemaAnalysis AS schema,
            ot.populationAnalysis AS pop`,
    { canvasId, userId, typeName }, 'READ',
  );

  if (types.length === 0) {
    return { success: false, summary: `Type "${typeName}" not found.` };
  }

  const t = types[0];
  const schema = safeParse(t.schema);
  const pop = safeParse(t.pop);
  const columns = schema.columns || schema.properties || schema.fields || [];
  const knownSegments = (pop.segments || pop.topSegments || []).map((s: any) => s.name);

  // ── Gather existing segments from organism ──
  const existingSegs = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE {role: 'segment'}]->(s:Segment)
     MATCH (ot:ObjectType {id: s.parentTypeId, name: $typeName})
     RETURN s.name AS name, s.estimatedCount AS count,
            s.description AS description, s.filterDescription AS criteria`,
    { canvasId, typeName }, 'READ',
  );

  // ── Build discovery prompt ──
  const prompt = `You are a data scientist specializing in unsupervised segmentation. Find HIDDEN segments — groups that exist in the data but haven't been explicitly identified.

DATA TYPE: ${t.name} (${toNum(t.total).toLocaleString()} records)
DESCRIPTION: ${t.synthesis || 'No description available.'}

KNOWN FIELDS:
${columns.map((c: any) => `- ${c.name} (${c.type || c.dataType || '?'})${c.role ? ` [${c.role}]` : ''}`).join('\n')}

ALREADY KNOWN SEGMENTS:
${existingSegs.length > 0
  ? existingSegs.map((s: any) => `- "${s.name}" (${toNum(s.count)} records): ${s.description || s.criteria || ''}`).join('\n')
  : 'None identified yet.'}

Find up to ${maxSegments} HIDDEN segments that likely exist based on the field structure and domain knowledge. Think about:
- Behavioral cohorts (users who do X vs Y)
- Temporal groups (seasonal patterns, lifecycle stages)
- Quality tiers (complete vs incomplete records)
- Geographic or categorical clusters
- Edge cases and outlier populations

Return JSON:
{
  "segments": [
    {
      "name": "descriptive name for this segment (domain language, not technical)",
      "hypothesis": "why this group likely exists — based on the data structure and domain",
      "definingFields": ["which fields would distinguish this group"],
      "estimatedSize": "rough estimate: 'small (<5%)', 'medium (5-20%)', 'large (>20%)'",
      "significance": "why the user should care about this group",
      "discoveryMethod": "how to verify this segment exists — what query or analysis to run"
    }
  ],
  "insight": "1-2 sentence overall observation about what these hidden segments reveal about the data"
}

Think creatively. The obvious segments are already found. You're looking for the SURPRISING ones.
Respond ONLY with JSON.`;

  const discovery = await callLLM(prompt);

  if (!discovery || !discovery.segments?.length) {
    return {
      success: true,
      data: { typeName, segments: [], insight: 'No additional hidden segments detected.' },
      summary: `Analyzed ${typeName} — the existing segmentation appears comprehensive.`,
      ciroSummary: `No hidden segments found in ${typeName}. The current groupings cover the data well.`,
    };
  }

  return {
    success: true,
    data: {
      typeName,
      totalRecords: toNum(t.total),
      knownSegments: existingSegs.map((s: any) => s.name),
      discovered: discovery.segments,
      insight: discovery.insight,
    },
    summary: discovery.insight || `Found ${discovery.segments.length} hidden segments in ${typeName}.`,
    ciroSummary: discovery.insight,
    suggestedFollowUps: discovery.segments.map((s: any) =>
      `Verify segment "${s.name}" — ${s.discoveryMethod || 'run segment_profile with appropriate criteria'}`
    ),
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
          max_tokens: 1500, temperature: 0.6,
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
          generationConfig: { temperature: 0.6, maxOutputTokens: 1500 },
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