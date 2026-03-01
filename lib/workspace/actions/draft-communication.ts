// ═══════════════════════════════════════════════════════════════════
// lib/workspace/actions/draft-communication.ts
//
// Workspace Action: draft_communication
// Category: generator / communication
//
// Ciro drafts messages that carry data intelligence to humans.
// Not generic templates — messages grounded in the actual data.
//
// "Draft an email to the field team about the devices that
//  stopped reporting" → Ciro knows WHICH devices, WHEN they
//  stopped, WHICH routes are affected, and writes accordingly.
//
// Outputs: subject + body, ready to send via workflow or manually.
// ═══════════════════════════════════════════════════════════════════

import { neo4jQuery } from '@/lib/db/neo4j';
import type { ActionExecutionContext, ActionResult, ActionArtifact } from '../types';

export async function draftCommunication(ctx: ActionExecutionContext): Promise<ActionResult> {
  const { canvasId, userId, params } = ctx;
  const template = params.template || params.type || 'email'; // 'email' | 'slack' | 'notification'
  const recipientContext = params.recipientContext || params.recipient || '';
  const topic = params.topic || params.dataScope || '';
  const tone = params.tone || 'professional';

  if (!topic) {
    return { success: false, summary: 'What should the message be about? Describe the topic or data context.' };
  }

  // ── Gather relevant data for the communication ──
  const types = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId, userId: $userId})-[:CANVAS_SCOPE]->(ot:ObjectType)
     RETURN ot.name AS name, ot.totalObjects AS total, ot.synthesis AS synthesis`,
    { canvasId, userId }, 'READ',
  );

  const anomalies = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE {role: 'anomaly'}]->(a:Anomaly)
     MATCH (ot:ObjectType {id: a.parentTypeId})
     RETURN ot.name AS typeName, a.severity AS severity, a.description AS description`,
    { canvasId }, 'READ',
  );

  const canvas = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId}) RETURN c.name AS name`, { canvasId }, 'READ',
  );

  // ── Compose the message ──
  const formatGuide: Record<string, string> = {
    email: `Write a professional email with subject line. Structure: greeting, context (1 sentence), key points (2-3 sentences), call to action, sign-off. Keep under 200 words body.`,
    slack: `Write a Slack message. Concise, direct, use line breaks for readability. Can use *bold* and _italic_. Include relevant numbers. Keep under 100 words.`,
    notification: `Write a short alert notification. One sentence with the key fact. Include the most important number. Under 30 words.`,
  };

  const toneGuide: Record<string, string> = {
    professional: 'Formal but warm. Clear and respectful.',
    urgent: 'Direct and action-oriented. Lead with what needs attention NOW.',
    casual: 'Friendly and conversational. Still clear and specific.',
    executive: 'Concise, high-level. Lead with impact, not details.',
  };

  const prompt = `Draft a ${template} message about data insights.

WORKSPACE: "${canvas[0]?.name || 'Data Workspace'}"
TOPIC: "${topic}"
RECIPIENT: ${recipientContext || 'Not specified — write for a general team audience'}
TONE: ${toneGuide[tone] || toneGuide.professional}
FORMAT: ${formatGuide[template] || formatGuide.email}

DATA CONTEXT:
${types.map((t: any) => `${t.name} (${toNum(t.total).toLocaleString()}): ${t.synthesis || ''}`).join('\n')}

CURRENT ISSUES:
${anomalies.map((a: any) => `[${a.severity}] ${a.typeName}: ${a.description}`).join('\n') || 'None'}

Return as JSON:
{
  "subject": "email subject line (only for email format, null for slack/notification)",
  "body": "the full message text",
  "keyDataPoints": ["specific data fact referenced in the message", ...],
  "suggestedRecipients": "who should receive this (role/team, not specific people)"
}

RULES:
- Ground EVERY claim in the actual data above. No vague statements.
- Use specific numbers: "1,420 routes", "23 devices", "since Thursday".
- The message should feel written by someone who KNOWS the data intimately.
- Match the user's language — if they wrote in Spanish, draft in Spanish.
- Output ONLY JSON.`;

  const draft = await callLLM(prompt);
  if (!draft) {
    return { success: false, summary: 'Could not draft the message. Try again with more context.' };
  }

  // ── Build artifact ──
  const fullContent = template === 'email' && draft.subject
    ? `Subject: ${draft.subject}\n\n${draft.body}`
    : draft.body;

  const artifact: ActionArtifact = {
    type: template === 'email' ? 'email' : 'message',
    title: draft.subject || `${template} — ${topic.slice(0, 40)}`,
    format: 'text',
    content: fullContent,
    size: fullContent.length,
  };

  return {
    success: true,
    data: {
      template,
      tone,
      ...draft,
    },
    summary: fullContent,
    ciroSummary: `${template} drafted: "${draft.subject || topic}". ${draft.body?.split(/\s+/).length || 0} words. References ${(draft.keyDataPoints || []).length} specific data points.`,
    artifacts: [artifact],
    suggestedFollowUps: [
      template === 'email' ? 'Send this email via a workflow (add Gmail or SMTP step)' : null,
      template === 'slack' ? 'Send to Slack via a workflow (add Slack step)' : null,
      'Edit the draft before sending',
      'Generate a full report to attach',
    ].filter(Boolean) as string[],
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
          model: process.env.CIRO_GENERATOR_MODEL || 'claude-sonnet-4-20250514',
          max_tokens: 800, temperature: 0.5,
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
          generationConfig: { temperature: 0.5, maxOutputTokens: 800 },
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