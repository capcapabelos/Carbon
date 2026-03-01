// ═══════════════════════════════════════════════════════════════════
// lib/workspace/actions/create-monitor-rule.ts
//
// Workspace Action: create_monitor_rule
// Category: generator / rule
//
// Unlike reports and summaries, this artifact is ALIVE.
// It persists as a monitoring rule that Ciro checks on every
// evaluation loop. When the condition is met, it triggers.
//
// "Alert me on Slack if more than 10 tracking devices go silent
// in the same day" → stored as a rule → checked every cycle
//
// The rule is stored in the organism (Neo4j) as a MonitorRule node,
// and can also generate an n8n workflow for external notifications.
// ═══════════════════════════════════════════════════════════════════

import { neo4jQuery, neo4jTransaction } from '@/lib/db/neo4j';
import type { ActionExecutionContext, ActionResult, ActionArtifact } from '../types';

export async function createMonitorRule(ctx: ActionExecutionContext): Promise<ActionResult> {
  const { canvasId, userId, params } = ctx;
  const condition = params.condition;
  const threshold = params.threshold;
  const channel = params.channel || 'chat'; // 'chat' | 'slack' | 'email'
  const name = params.name;

  if (!condition) {
    return { success: false, summary: 'Describe what you want to monitor — e.g., "alert when devices stop reporting"' };
  }

  // ── Understand the condition through the organism ──
  const types = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId, userId: $userId})-[:CANVAS_SCOPE]->(ot:ObjectType)
     RETURN ot.name AS name, ot.totalObjects AS total, ot.synthesis AS synthesis`,
    { canvasId, userId }, 'READ',
  );

  const anomalies = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE {role: 'anomaly'}]->(a:Anomaly)
     MATCH (ot:ObjectType {id: a.parentTypeId})
     RETURN ot.name AS typeName, a.anomalyType AS type,
            a.severity AS severity, a.description AS description`,
    { canvasId }, 'READ',
  );

  // ── Use LLM to formalize the rule ──
  const prompt = `Convert this natural language monitoring request into a structured rule.

USER REQUEST: "${condition}"
${threshold ? `THRESHOLD: ${threshold}` : ''}
${name ? `RULE NAME: "${name}"` : ''}
NOTIFICATION CHANNEL: ${channel}

AVAILABLE DATA:
${types.map((t: any) => `- ${t.name} (${toNum(t.total)} records): ${t.synthesis || ''}`).join('\n')}

CURRENT ANOMALIES:
${anomalies.map((a: any) => `- ${a.typeName}: ${a.description}`).join('\n') || 'none'}

Create a structured monitoring rule as JSON:
{
  "name": "short, clear name for this rule (in the user's language)",
  "description": "what this rule monitors, in plain language",
  "targetType": "which data type to watch (from the list above, or null for canvas-wide)",
  "condition": {
    "metric": "what to measure — e.g., 'record_count', 'null_rate', 'anomaly_count', 'growth_rate', 'field_value'",
    "field": "specific field if applicable, or null",
    "operator": "gt | lt | eq | change_by | drops_below | exceeds",
    "threshold": the numeric threshold value,
    "window": "time window — e.g., '1h', '24h', '7d', '30d'"
  },
  "severity": "info" | "warning" | "critical",
  "message": "the alert message template — use {value} for the actual value. Written in the user's language and domain terms.",
  "estimatedFrequency": "how often this alert might fire — 'rarely', 'occasionally', 'frequently'"
}

Respond ONLY with JSON.`;

  const rule = await callLLM(prompt);
  if (!rule) {
    return { success: false, summary: 'Could not formalize the monitoring rule. Try describing it differently.' };
  }

  // ── Persist the rule in the organism ──
  const ruleId = `rule_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  try {
    await neo4jTransaction([{
      cypher: `CREATE (mr:MonitorRule {
        id: $ruleId,
        canvasId: $canvasId,
        userId: $userId,
        name: $name,
        description: $description,
        targetType: $targetType,
        conditionJson: $conditionJson,
        severity: $severity,
        channel: $channel,
        messageTemplate: $message,
        enabled: true,
        createdAt: datetime(),
        lastChecked: null,
        lastTriggered: null,
        triggerCount: 0
      })
      WITH mr
      MATCH (c:Canvas {id: $canvasId})
      CREATE (c)-[:HAS_MONITOR]->(mr)`,
      params: {
        ruleId,
        canvasId,
        userId,
        name: rule.name || name || condition.slice(0, 50),
        description: rule.description || condition,
        targetType: rule.targetType || null,
        conditionJson: JSON.stringify(rule.condition || {}),
        severity: rule.severity || 'warning',
        channel,
        message: rule.message || condition,
      },
    }]);
  } catch (err: any) {
    return { success: false, summary: `Failed to save monitor rule: ${err.message}` };
  }

  // ── Build artifact ──
  const artifact: ActionArtifact = {
    type: 'rule',
    title: rule.name || 'Monitor Rule',
    format: 'json',
    content: JSON.stringify(rule, null, 2),
    size: JSON.stringify(rule).length,
  };

  return {
    success: true,
    data: {
      ruleId,
      ...rule,
      channel,
      enabled: true,
      persistedAt: new Date().toISOString(),
    },
    summary: `Monitor active: "${rule.name}". ${rule.description}`,
    ciroSummary: `Monitoring rule "${rule.name}" created and active. Channel: ${channel}. Severity: ${rule.severity}. Estimated frequency: ${rule.estimatedFrequency || 'unknown'}.`,
    artifacts: [artifact],
    suggestedFollowUps: [
      channel === 'chat'
        ? 'Add Slack or email notification to this rule'
        : `Notifications will go to ${channel}`,
      'Create a workflow to auto-respond when this triggers',
      'View all active monitoring rules',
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
          model: process.env.CIRO_GENERATOR_MODEL || 'claude-sonnet-4-20250514',
          max_tokens: 800, temperature: 0.2,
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
          generationConfig: { temperature: 0.2, maxOutputTokens: 800 },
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