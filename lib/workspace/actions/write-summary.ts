// ═══════════════════════════════════════════════════════════════════
// lib/workspace/actions/write-summary.ts
//
// Workspace Action: write_summary
// Category: generator / document
//
// The shortest artifact Ciro produces — and the hardest to write.
// A concise summary that captures everything that matters about
// the data in 3-5 sentences. Like a telegram from the data itself.
//
// Three styles:
//   executive  → "Here's what you need to know, decide, and act on"
//   narrative  → "Here's the story your data tells"
//   status     → "Here's where things stand right now"
// ═══════════════════════════════════════════════════════════════════

import { neo4jQuery } from '@/lib/db/neo4j';
import type { ActionExecutionContext, ActionResult, ActionArtifact } from '../types';

export async function writeSummary(ctx: ActionExecutionContext): Promise<ActionResult> {
  const { canvasId, userId, params } = ctx;
  const typeName = params.typeName; // Optional — null means whole canvas
  const style = params.audience || params.style || 'narrative';

  // ── Gather context ──
  const typeQuery = typeName
    ? `MATCH (c:Canvas {id: $canvasId, userId: $userId})-[:CANVAS_SCOPE]->(ot:ObjectType {name: $typeName})
       RETURN ot.name AS name, ot.totalObjects AS total, ot.synthesis AS synthesis,
              ot.populationAnalysis AS pop`
    : `MATCH (c:Canvas {id: $canvasId, userId: $userId})-[:CANVAS_SCOPE]->(ot:ObjectType)
       RETURN ot.name AS name, ot.totalObjects AS total, ot.synthesis AS synthesis,
              ot.populationAnalysis AS pop
       ORDER BY ot.totalObjects DESC`;

  const types = await neo4jQuery<any>(typeQuery, { canvasId, userId, typeName }, 'READ');
  if (types.length === 0) {
    return { success: false, summary: typeName ? `"${typeName}" not found.` : 'No data in canvas.' };
  }

  // Anomalies
  const anomalies = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE {role: 'anomaly'}]->(a:Anomaly)
     MATCH (ot:ObjectType {id: a.parentTypeId})
     RETURN ot.name AS typeName, a.severity AS severity, a.description AS description`,
    { canvasId }, 'READ',
  );

  // Canvas name
  const canvas = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId}) RETURN c.name AS name`, { canvasId }, 'READ',
  );

  const totalRecords = types.reduce((s: number, t: any) => s + toNum(t.total), 0);
  const critical = anomalies.filter((a: any) => a.severity === 'critical' || a.severity === 'high');

  // ── Style instructions ──
  const styleGuide: Record<string, string> = {
    executive: `Write for a decision-maker. Lead with what needs attention. End with a recommended action. Maximum 4 sentences. No pleasantries.`,
    narrative: `Write as a story: beginning (what the data is), middle (what's happening), end (where it's going). Maximum 5 sentences. Make it compelling.`,
    status: `Write a status update. Current state, changes since last check, anything that needs immediate attention. Maximum 4 sentences. Factual and direct.`,
  };

  const prompt = `Write a concise summary of this data workspace.

WORKSPACE: "${canvas[0]?.name || 'Data Workspace'}"

DATA:
${types.map((t: any) => {
  const pop = safeParse(t.pop);
  const segs = (pop.segments || []).map((s: any) => s.name).join(', ');
  return `${t.name} (${toNum(t.total).toLocaleString()}): ${t.synthesis || 'No description.'}${segs ? ` Groups: ${segs}` : ''}`;
}).join('\n')}

ISSUES (${anomalies.length} total, ${critical.length} critical):
${anomalies.slice(0, 5).map((a: any) => `[${a.severity}] ${a.typeName}: ${a.description}`).join('\n') || 'None'}

TOTAL: ${totalRecords.toLocaleString()} records across ${types.length} data types.

STYLE: ${styleGuide[style] || styleGuide.narrative}

RULES:
- Talk about REAL THINGS — the entities, events, processes. Never "ObjectType" or "completeness".
- Use specific numbers.
- This is a SUMMARY — every word must earn its place.
- Output ONLY the summary text. No headers, no formatting, no JSON.`;

  const summaryText = await callLLM(prompt, 500);
  if (!summaryText) {
    return { success: false, summary: 'Could not generate summary. Try again.' };
  }

  const artifact: ActionArtifact = {
    type: 'document',
    title: `${canvas[0]?.name || 'Data'} — Summary`,
    format: 'markdown',
    content: summaryText.trim(),
    size: summaryText.length,
  };

  return {
    success: true,
    data: {
      scope: typeName || 'full canvas',
      style,
      wordCount: summaryText.split(/\s+/).length,
      typesIncluded: types.map((t: any) => t.name),
      issueCount: anomalies.length,
      totalRecords,
    },
    summary: summaryText.trim(),
    ciroSummary: summaryText.trim(),
    artifacts: [artifact],
    suggestedFollowUps: [
      'Generate a full report with detailed findings',
      'Draft an email with this summary to share with the team',
      critical.length > 0 ? 'Investigate the critical issues I mentioned' : 'Set up monitoring to catch issues early',
    ].filter(Boolean) as string[],
  };
}

async function callLLM(prompt: string, maxTokens: number): Promise<string | null> {
  const claudeKey = process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY;
  if (claudeKey) {
    try {
      const resp = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': claudeKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({
          model: process.env.CIRO_GENERATOR_MODEL || 'claude-sonnet-4-20250514',
          max_tokens: maxTokens, temperature: 0.6,
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      if (resp.ok) {
        const data = await resp.json();
        return data.content?.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('') || null;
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
          generationConfig: { temperature: 0.6, maxOutputTokens: maxTokens },
        }),
      });
      if (resp.ok) {
        const data = await resp.json();
        return data.candidates?.[0]?.content?.parts?.[0]?.text || null;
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
  try { return JSON.parse(raw); } catch { return {}; }
}