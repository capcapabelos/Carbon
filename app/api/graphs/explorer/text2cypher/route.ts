// app/api/graphs/explorer/text2cypher/route.ts
// ═══════════════════════════════════════════════════════════════════
// POST /api/graphs/explorer/text2cypher
//
// Translates natural language to GraphQueryIR using Claude.
// The IR is then lowered to Cypher for display and execution.
//
// NEW pipeline (Phase 1):
//   question → Claude → IR JSON → validate → lower → Cypher
//
// LEGACY compatibility:
//   Still returns { cypher, explanation, confidence } so the
//   frontend doesn't break. But now also returns { ir } for
//   consumers that want structured access.
//
// Body: { question: string }
// Returns: { cypher, explanation, confidence, ir? }
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { checkCypherSafe } from '@/lib/graphs/cypher-safety';
import { checkRateLimit, rateLimitResponseBody } from '@/lib/graphs/rate-limit';

// ── IR pipeline ────────────────────────────────────────────────
import { compileNLToIR } from '@/lib/graphs/ir-compiler-nl';
import { lowerIRToCypher } from '@/lib/graphs/ir-lowering-cypher';
import type { CompiledCatalog } from '@/lib/graphs/catalog-types';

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

  try {
    // ── Try IR pipeline first ─────────────────────────────────
    const catalog = await loadCatalog();

    if (catalog) {
      // New path: NL → IR → Cypher
      const { ir, explanation, confidence } = await compileNLToIR(question, catalog);
      const cypher = lowerIRToCypher(ir);

      // Defence-in-depth: validate the generated Cypher
      const safety = checkCypherSafe(cypher);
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
        cypher,
        explanation,
        confidence,
        ir,
      });
    }

    // ── Fallback: Legacy path (no catalog available) ──────────
    // If no compiled catalog exists, fall back to the legacy
    // text2cypher which generates raw Cypher from schema context.
    return await legacyText2Cypher(question);
  } catch (err: any) {
    // If the IR pipeline fails (e.g. Claude returns invalid JSON),
    // try the legacy path as a graceful degradation.
    try {
      return await legacyText2Cypher(question);
    } catch (fallbackErr: any) {
      return NextResponse.json(
        { error: `AI generation failed: ${fallbackErr.message}` },
        { status: 500 },
      );
    }
  }
}

// ── Legacy text2cypher (unchanged behavior) ────────────────────

async function legacyText2Cypher(question: string) {
  // Build schema context from graph_explorer
  const { data: entries } = await supabaseRLS
    .from('graph_explorer')
    .select('node_labels, edge_labels');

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

  const generatedCypher = String(parsed.cypher ?? '');
  const { checkCypherSafe } = await import('@/lib/graphs/cypher-safety');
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
}

// ── Helpers ────────────────────────────────────────────────────

async function loadCatalog(): Promise<CompiledCatalog | null> {
  const { data } = await supabaseRLS
    .from('graph_catalogs')
    .select('*')
    .eq('status', 'valid')
    .order('version', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!data) return null;

  return {
    id: data.id,
    graphId: data.graph_id,
    version: data.version,
    status: data.status,
    compiledAt: data.compiled_at,
    nodeLabels: data.node_labels ?? [],
    edgeLabels: data.edge_labels ?? [],
    diagnostics: data.diagnostics ?? [],
  };
}
