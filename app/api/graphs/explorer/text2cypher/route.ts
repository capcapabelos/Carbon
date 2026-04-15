// app/api/graphs/explorer/text2cypher/route.ts
// ═══════════════════════════════════════════════════════════════════
// POST /api/graphs/explorer/text2cypher
//
// Translates natural language to Cypher using Claude. Schema context
// is scoped to the authenticated user — never exposes other users'
// labels.
//
// Body: { question: string }
// Returns: { cypher, explanation, confidence }
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { checkCypherSafe } from '@/lib/graphs/cypher-safety';
import { checkRateLimit, rateLimitResponseBody } from '@/lib/graphs/rate-limit';

export async function POST(req: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  // Strict limit — each call costs Anthropic credits. 20/min is very
  // generous for interactive use and hard to hit legitimately.
  const rl = await checkRateLimit({
    bucket: 'text2cypher',
    identifier: userId,
    limit: 20,
    windowSec: 60,
  });
  if (!rl.allowed) {
    return NextResponse.json(rateLimitResponseBody(rl), {
      status: 429,
      headers: { 'Retry-After': String(rl.resetSec) },
    });
  }

  const { question } = await req.json();

  if (!question?.trim()) {
    return NextResponse.json({ error: 'bad_request', message: 'question is required' }, { status: 400 });
  }

  // ── Build schema context from graph_explorer ──────────────────

  const { data: entries } = await supabaseRLS
    .from('graph_explorer')
    .select('node_labels, edge_labels')
    ;

  const nodeLabels: string[] = [];
  const nodeProps: string[] = [];
  const edgeLabels: string[] = [];

  for (const entry of entries ?? []) {
    for (const nl of (entry.node_labels ?? []) as any[]) {
      if (!nodeLabels.includes(nl.label)) {
        nodeLabels.push(nl.label);
        const props = (nl.properties ?? []) as any[];
        if (props.length > 0) {
          nodeProps.push(
            `  ${nl.label}: ${props.map((p: any) => `${p.name} (${p.dataType}${p.isId ? ', PK' : ''})`).join(', ')}`,
          );
        }
      }
    }
    for (const el of (entry.edge_labels ?? []) as any[]) {
      const sig = `${el.source_label} -[${el.label}]-> ${el.target_label}`;
      if (!edgeLabels.includes(sig)) edgeLabels.push(sig);
    }
  }

  const schemaContext = `
Kuzu graph database schema (Cypher query language):

Node labels: ${nodeLabels.join(', ') || 'none'}

Node properties:
${nodeProps.join('\n') || '  (none)'}

Relationships:
${edgeLabels.map((e) => `  ${e}`).join('\n') || '  (none)'}

IMPORTANT RULES:
- All properties are STRING type (stored from JSONB). Use CONTAINS for text matching.
- Every node has _row_id (INT64, PK) and _node_id (STRING, the display ID).
- Return nodes and relationships: RETURN a, r, b (not just scalars).
- Always include LIMIT (max 50).
- Use Kuzu-compatible Cypher (no APOC, no Neo4j-specific functions).
- For variable-length paths: MATCH path = (a)-[*1..3]->(b) RETURN nodes(path), relationships(path)
`;

  try {
    const Anthropic = (await import('@anthropic-ai/sdk')).default;
    const client = new Anthropic();

    const msg = await client.messages.create({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 800,
      system: `You are a Cypher query expert for Kuzu graph database. Given a natural language question about a graph, generate a Cypher query.
${schemaContext}
Respond with ONLY a JSON object: { "cypher": "...", "explanation": "...", "confidence": "high"|"medium"|"low" }
Do not include markdown code fences. Return raw JSON only.`,
      messages: [{ role: 'user', content: question.trim() }],
    });

    const text = msg.content[0].type === 'text' ? msg.content[0].text : '';
    const parsed = JSON.parse(text.trim());

    // Defence-in-depth: even though the system prompt instructs the model
    // to return read-only queries, a prompt injection attack could coax it
    // into emitting destructive Cypher. Refuse to return such output.
    const generatedCypher = String(parsed.cypher ?? '');
    const safety = checkCypherSafe(generatedCypher);
    if (!safety.safe) {
      return NextResponse.json(
        {
          error: 'cypher_destructive_blocked',
          message: `The generated query contained a disallowed keyword ("${safety.keyword}"). Try rephrasing your question.`,
        },
        { status: 400 },
      );
    }

    return NextResponse.json({
      cypher: generatedCypher,
      explanation: parsed.explanation || '',
      confidence: parsed.confidence || 'medium',
    });
  } catch (err: any) {
    return NextResponse.json({ error: `AI generation failed: ${err.message}` }, { status: 500 });
  }
}
