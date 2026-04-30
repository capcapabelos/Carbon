// app/api/graphs/explorer/execute/route.ts
// ═══════════════════════════════════════════════════════════════════
// POST /api/graphs/explorer/execute
//
// Unified query endpoint — accepts any source (chips, cypher, nl, ir)
// and routes through the IR pipeline with caching.
//
// Body: { source, payload, graphId?, skipCache? }
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { checkRateLimit, rateLimitResponseBody } from '@/lib/graphs/rate-limit';
import { checkCypherSafe } from '@/lib/graphs/cypher-safety';

// ── IR pipeline ────────────────────────────────────────────────
import { compileChipsToIR } from '@/lib/graphs/ir-compiler-chips';
import { compileCypherToIR } from '@/lib/graphs/ir-compiler-cypher';
import { compileNLToIR } from '@/lib/graphs/ir-compiler-nl';
import { GraphQueryIRSchema, type GraphQueryIR } from '@/lib/graphs/graph-query-ir';
import { validateIR } from '@/lib/graphs/ir-validator';
import { executeIR } from '@/lib/graphs/ir-executor';
import { KuzuServiceError } from '@/lib/graphs/kuzu-client';

// ── Catalog loader ─────────────────────────────────────────────
import { supabaseRLS } from '@/lib/db/supabase-rls';
import type { CompiledCatalog } from '@/lib/graphs/catalog-types';
import type { QueryChip, QueryEdgeLabel } from '@/lib/graphs/query-types';

const NO_CACHE = { 'Cache-Control': 'no-store' };

// ── Request types ───────────────────────────────────────────────

type SourceType = 'chips' | 'cypher' | 'nl' | 'ir';

interface ChipsPayload {
  chips: QueryChip[];
  edgeLabels?: QueryEdgeLabel[];
  limit?: number;
}

interface CypherPayload {
  cypher: string;
}

interface NLPayload {
  question: string;
}

interface IRPayload {
  ir: any; // Will be validated by Zod
}

interface ExecuteBody {
  source: SourceType;
  payload: ChipsPayload | CypherPayload | NLPayload | IRPayload;
  graphId?: string;
  skipCache?: boolean;
}

// ── Handler ─────────────────────────────────────────────────────

export async function POST(req: NextRequest) {
  // ── Auth ──────────────────────────────────────────────────────
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  // ── Rate limit (unified bucket) ──────────────────────────────
  const rl = await checkRateLimit({
    bucket: 'execute',
    identifier: userId,
    limit: 60,
    windowSec: 60,
  });
  if (!rl.allowed) {
    return NextResponse.json(rateLimitResponseBody(rl), {
      status: 429,
      headers: { 'Retry-After': String(rl.resetSec) },
    });
  }

  // ── Parse body ────────────────────────────────────────────────
  const body = await req.json() as ExecuteBody;
  const { source, payload, graphId, skipCache } = body;

  if (!source || !payload) {
    return NextResponse.json(
      { error: 'bad_request', message: 'source and payload are required' },
      { status: 400 },
    );
  }

  if (!['chips', 'cypher', 'nl', 'ir'].includes(source)) {
    return NextResponse.json(
      { error: 'bad_request', message: `Invalid source: "${source}". Use chips, cypher, nl, or ir.` },
      { status: 400 },
    );
  }

  try {
    // Compile payload to IR based on source type
    let ir: GraphQueryIR;
    let chips: QueryChip[] | undefined;
    let edgeLabels: QueryEdgeLabel[] | undefined;
    let nlMeta: { explanation?: string; confidence?: string } = {};

    switch (source) {
      case 'chips': {
        const p = payload as ChipsPayload;
        if (!p.chips?.length) {
          return NextResponse.json(
            { error: 'bad_request', message: 'payload.chips is required for source=chips' },
            { status: 400 },
          );
        }
        chips = p.chips;
        edgeLabels = p.edgeLabels ?? [];
        const limit = Math.min(Math.max(p.limit ?? 30, 1), 200);
        ir = compileChipsToIR(p.chips, edgeLabels, limit);
        break;
      }

      case 'cypher': {
        const p = payload as CypherPayload;
        if (!p.cypher?.trim()) {
          return NextResponse.json(
            { error: 'bad_request', message: 'payload.cypher is required for source=cypher' },
            { status: 400 },
          );
        }
        // Safety check
        const safety = checkCypherSafe(p.cypher);
        if (!safety.safe) {
          return NextResponse.json(
            { error: 'cypher_destructive_blocked', message: safety.hint, keyword: safety.keyword },
            { status: 400, headers: NO_CACHE },
          );
        }
        const catalog = await loadCatalog();
        if (!catalog) {
          return NextResponse.json(
            { error: 'no_catalog', message: 'No compiled catalog found. Please compile your graph schema first.' },
            { status: 422, headers: NO_CACHE },
          );
        }
        ir = compileCypherToIR(p.cypher, catalog);
        break;
      }

      case 'nl': {
        const p = payload as NLPayload;
        if (!p.question?.trim()) {
          return NextResponse.json(
            { error: 'bad_request', message: 'payload.question is required for source=nl' },
            { status: 400 },
          );
        }
        const catalog = await loadCatalog();
        if (!catalog) {
          return NextResponse.json(
            { error: 'no_catalog', message: 'No compiled catalog found. Please compile your graph schema first.' },
            { status: 422, headers: NO_CACHE },
          );
        }
        const nlResult = await compileNLToIR(p.question, catalog);
        ir = nlResult.ir;
        nlMeta = { explanation: nlResult.explanation, confidence: nlResult.confidence };
        break;
      }

      case 'ir': {
        const p = payload as IRPayload;
        // Validate raw IR with Zod
        ir = GraphQueryIRSchema.parse(p.ir);
        break;
      }

      default:
        return NextResponse.json(
          { error: 'bad_request', message: `Unknown source: "${source}"` },
          { status: 400 },
        );
    }

    // Validate against catalog (non-chip sources only)
    let validationWarnings: string[] = [];
    if (source !== 'chips') {
      // Chips are already validated by the compiler; only validate
      // Cypher/NL/raw IR sources against the catalog.
      try {
        const catalog = await loadCatalog();
        if (catalog) {
          const validation = validateIR(ir, catalog);
          if (!validation.valid) {
            return NextResponse.json(
              { error: 'ir_validation_failed', errors: validation.errors, warnings: validation.warnings },
              { status: 422, headers: NO_CACHE },
            );
          }
          validationWarnings = validation.warnings;
        }
      } catch {
        // Catalog load failed — skip validation, proceed with execution
      }
    }

    // Execute
    const result = await executeIR(ir, {
      userId,
      workspaceId,
      graphId,
      chips,
      edgeLabels,
      skipCache: skipCache ?? false,
    });

    // Build response
    return NextResponse.json(
      {
        nodes: result.nodes,
        edges: result.edges,
        route: result.route,
        elapsed: result.elapsed,
        cacheHit: result.cacheHit,
        source,
        ir: result.ir,
        ...(result.tabular ? { tabular: result.tabular } : {}),
        ...(validationWarnings.length > 0 ? { warnings: validationWarnings } : {}),
        ...(nlMeta.explanation ? { explanation: nlMeta.explanation, confidence: nlMeta.confidence } : {}),
      },
      { headers: NO_CACHE },
    );
  } catch (err: any) {
    // ── Error handling ──────────────────────────────────────────
    if (err instanceof KuzuServiceError) {
      return NextResponse.json(
        { error: err.code, message: err.message, details: err.details, nodes: [], edges: [] },
        { status: err.status, headers: NO_CACHE },
      );
    }

    // Zod validation errors
    if (err?.name === 'ZodError') {
      return NextResponse.json(
        { error: 'ir_invalid', message: 'The query structure is invalid.', details: err.issues },
        { status: 400, headers: NO_CACHE },
      );
    }

    return NextResponse.json(
      { error: err?.message ?? String(err), nodes: [], edges: [] },
      { status: 400, headers: NO_CACHE },
    );
  }
}

// ── Catalog loader ──────────────────────────────────────────────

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
