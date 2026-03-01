// ═══════════════════════════════════════════════════════════════════
// lib/workspace/actions/generate-report.ts
//
// Workspace Action: generate_report
// Category: generator / document
//
// Ciro's first tangible output. A real document the user can
// download, share, present. Not a chat message — an artifact.
//
// The report is structured in sections:
//   1. Executive Summary — what matters, in one paragraph
//   2. Data Landscape — what exists, how it connects
//   3. Key Findings — patterns, anomalies, insights
//   4. Recommendations — what to do next
//   5. Appendix — raw metrics for the detail-oriented
//
// Output: Markdown string + artifact metadata
// The frontend or a workflow step can convert to .docx / .pdf
// ═══════════════════════════════════════════════════════════════════

import { neo4jQuery } from '@/lib/db/neo4j';
import type { ActionExecutionContext, ActionResult, ActionArtifact } from '../types';

export async function generateReport(ctx: ActionExecutionContext): Promise<ActionResult> {
  const { canvasId, userId, params } = ctx;
  const scope = params.scope || 'canvas'; // 'canvas' | specific type name
  const audience = params.audience || 'general'; // 'executive' | 'technical' | 'general'
  const format = params.format || 'markdown';
  const title = params.title;

  // ── Gather the full organism snapshot ──
  const snapshot = await gatherFullSnapshot(canvasId, userId, scope);
  if (!snapshot) {
    return { success: false, summary: 'Could not access data for this canvas.' };
  }

  // ── Generate the report via LLM ──
  const report = await composeReport(snapshot, audience, title);
  if (!report) {
    return { success: false, summary: 'Report generation failed. Please try again.' };
  }

  // ── Build the artifact ──
  const artifact: ActionArtifact = {
    type: 'document',
    title: report.title,
    format: format as any,
    content: report.markdown,
    size: report.markdown.length,
  };

  return {
    success: true,
    data: {
      title: report.title,
      sections: report.sectionCount,
      wordCount: report.wordCount,
      audience,
      scope,
      generatedAt: new Date().toISOString(),
    },
    summary: report.title,
    ciroSummary: `Report "${report.title}" generated: ${report.sectionCount} sections, ${report.wordCount} words. Ready for download.`,
    artifacts: [artifact],
    suggestedFollowUps: [
      'Download as Word document',
      'Share via email — I can draft the message',
      'Set up weekly auto-generation of this report',
    ],
  };
}

// ============================================================================
// ORGANISM SNAPSHOT
// ============================================================================

interface Snapshot {
  canvasName: string;
  types: Array<{
    name: string; total: number; synthesis: string;
    fields: any[]; anomalies: any[]; segments: any[];
  }>;
  relationships: string[];
  anomalies: Array<{ type: string; severity: string; description: string }>;
  pulse: { health: number; risk: number; momentum: string } | null;
}

async function gatherFullSnapshot(
  canvasId: string, userId: string, scope: string,
): Promise<Snapshot | null> {
  try {
    // Canvas metadata
    const canvas = await neo4jQuery<any>(
      `MATCH (c:Canvas {id: $canvasId, userId: $userId})
       RETURN c.name AS name`,
      { canvasId, userId }, 'READ',
    );

    // Types
    const typeQuery = scope !== 'canvas'
      ? `MATCH (c:Canvas {id: $canvasId, userId: $userId})-[:CANVAS_SCOPE]->(ot:ObjectType {name: $scope})
         RETURN ot.name AS name, ot.totalObjects AS total, ot.synthesis AS synthesis,
                ot.schemaAnalysis AS schema, ot.populationAnalysis AS pop`
      : `MATCH (c:Canvas {id: $canvasId, userId: $userId})-[:CANVAS_SCOPE]->(ot:ObjectType)
         RETURN ot.name AS name, ot.totalObjects AS total, ot.synthesis AS synthesis,
                ot.schemaAnalysis AS schema, ot.populationAnalysis AS pop
         ORDER BY ot.totalObjects DESC`;

    const types = await neo4jQuery<any>(typeQuery, { canvasId, userId, scope }, 'READ');

    // Anomalies
    const anomalies = await neo4jQuery<any>(
      `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE {role: 'anomaly'}]->(a:Anomaly)
       MATCH (ot:ObjectType {id: a.parentTypeId})
       RETURN ot.name AS typeName, a.severity AS severity, a.description AS description`,
      { canvasId }, 'READ',
    );

    // Relationships
    const rels = await neo4jQuery<any>(
      `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE]->(a:ObjectType)
       MATCH (c)-[:CANVAS_SCOPE]->(b:ObjectType) WHERE a.id < b.id
       MATCH (a)-[r:RELATES_TO|DEPENDS_ON|INFERRED_FK]-(b)
       RETURN a.name AS from, b.name AS to, type(r) AS relType`,
      { canvasId }, 'READ',
    );

    // Pulse
    const pulse = await neo4jQuery<any>(
      `MATCH (c:Canvas {id: $canvasId})-[:HAS_PULSE]->(p:CanvasPulse)
       RETURN p.health AS health, p.risk AS risk, p.momentum AS momentum`,
      { canvasId }, 'READ',
    );

    return {
      canvasName: canvas[0]?.name || 'Data Workspace',
      types: types.map((t: any) => {
        const schema = safeParse(t.schema);
        const pop = safeParse(t.pop);
        return {
          name: t.name,
          total: toNum(t.total),
          synthesis: t.synthesis || '',
          fields: (schema.columns || schema.properties || []).map((c: any) => ({
            name: c.name, type: c.type || c.dataType, completeness: toNum(c.completeness),
          })),
          anomalies: anomalies.filter((a: any) => a.typeName === t.name),
          segments: (pop.segments || []).map((s: any) => ({
            name: s.name, count: toNum(s.count || s.estimatedCount),
          })),
        };
      }),
      relationships: rels.map((r: any) => `${r.from} → ${r.to}`),
      anomalies: anomalies.map((a: any) => ({
        type: a.typeName, severity: a.severity, description: a.description,
      })),
      pulse: pulse[0] ? {
        health: toNum(pulse[0].health),
        risk: toNum(pulse[0].risk),
        momentum: pulse[0].momentum || 'stable',
      } : null,
    };
  } catch { return null; }
}

// ============================================================================
// REPORT COMPOSITION
// ============================================================================

interface ComposedReport {
  title: string;
  markdown: string;
  sectionCount: number;
  wordCount: number;
}

async function composeReport(
  snapshot: Snapshot, audience: string, customTitle?: string,
): Promise<ComposedReport | null> {
  const totalRecords = snapshot.types.reduce((sum, t) => sum + t.total, 0);
  const criticalAnomalies = snapshot.anomalies.filter(a => a.severity === 'critical' || a.severity === 'high');

  const audienceGuide = {
    executive: 'Write for a CEO. Lead with business impact. No technical jargon. Focus on risks and opportunities. Keep it under 800 words.',
    technical: 'Write for a data engineer. Include specific field names and data types where relevant. Be precise about issues. Up to 1500 words.',
    general: 'Write for a smart non-technical person. Explain what the data contains and what needs attention. 800-1200 words.',
  }[audience] || 'Write for a general audience. 800-1200 words.';

  const prompt = `Generate a professional data report in Markdown format.

WORKSPACE: "${snapshot.canvasName}"
${customTitle ? `REQUESTED TITLE: "${customTitle}"` : ''}
AUDIENCE: ${audience}
GUIDE: ${audienceGuide}

DATA LANDSCAPE:
${snapshot.types.map(t => {
  let desc = `• ${t.name}: ${t.total.toLocaleString()} records. ${t.synthesis}`;
  if (t.segments.length > 0) desc += `\n  Groups: ${t.segments.map(s => `${s.name} (${s.count})`).join(', ')}`;
  if (t.anomalies.length > 0) desc += `\n  Issues: ${t.anomalies.map(a => a.description).join('; ')}`;
  return desc;
}).join('\n')}

CONNECTIONS: ${snapshot.relationships.join(', ') || 'none detected'}

ISSUES (${snapshot.anomalies.length} total, ${criticalAnomalies.length} critical):
${snapshot.anomalies.map(a => `- [${a.severity}] ${a.type}: ${a.description}`).join('\n') || 'None'}

${snapshot.pulse ? `HEALTH: ${snapshot.pulse.health}/100, Risk: ${snapshot.pulse.risk}/100, Trend: ${snapshot.pulse.momentum}` : ''}

STRUCTURE:
# Title
## Executive Summary (one paragraph, most important findings)
## Data Overview (what data exists, scale, connections)
## Key Findings (numbered, specific, with evidence)
## Issues & Risks (what needs attention now)
## Recommendations (actionable next steps)

RULES:
- Talk about the REAL THINGS the data represents. Never say "ObjectType" or "completeness percentage".
- Use specific numbers: "1,420 migration routes" not "the data".
- The report should feel like it was written by a domain expert, not a database tool.
- Use Markdown headers, bold for emphasis, but NO bullet points in the executive summary.
- Do NOT include raw field names or technical metrics — translate everything to meaning.

Output ONLY the Markdown report. No JSON wrapper. No code fences.`;

  const markdown = await callLLM(prompt, 3000);
  if (!markdown) return null;

  // Extract title from first line
  const titleMatch = markdown.match(/^#\s+(.+)/m);
  const title = customTitle || titleMatch?.[1] || `${snapshot.canvasName} — Data Report`;

  const wordCount = markdown.split(/\s+/).length;
  const sectionCount = (markdown.match(/^##\s/gm) || []).length;

  return { title, markdown, sectionCount, wordCount };
}

// ============================================================================
// LLM
// ============================================================================

async function callLLM(prompt: string, maxTokens: number): Promise<string | null> {
  const claudeKey = process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY;
  if (claudeKey) {
    try {
      const resp = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': claudeKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({
          model: process.env.CIRO_GENERATOR_MODEL || 'claude-sonnet-4-20250514',
          max_tokens: maxTokens, temperature: 0.5,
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
          generationConfig: { temperature: 0.5, maxOutputTokens: maxTokens },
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