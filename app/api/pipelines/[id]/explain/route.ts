// app/api/pipelines/[id]/explain/route.ts
//
// POST /api/pipelines/<id>/explain   body: { nodeIds: string[] }
//   Streams (SSE) a plain-language explanation of the pipeline, centered
//   on the selected artifact(s) and their role relative to their 1-hop
//   neighbors. Context is assembled server-side from the pipeline spec +
//   the transform_paths operations + dataset schemas, then handed to
//   Claude (Sonnet, streamed via the @anthropic-ai/sdk messages.stream
//   pattern used by the Ciro chat route).
//
//   SSE events: { type:'text', delta } … then { type:'done' } | { type:'error', message }

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const MODEL = 'claude-sonnet-4-5';
const MAX_TOKENS = 900;
const MAX_COLS = 60;

const KIND_LABEL: Record<string, string> = {
  dataset: 'Dataset',
  source: 'Source',
  transform_path: 'Transform',
  pipeline_join: 'Join',
  pipeline_split: 'Split',
  model: 'Model',
  pipeline_output: 'Output',
};

const SYSTEM = [
  'You explain data pipelines to analysts with precision and economy.',
  'You receive a RICH JSON context: the pipeline name, the FOCUS artifact(s) the user selected — with their exact operations (widget params), input/output columns and types, join keys and conditions, split predicates and their values, and model signatures + input mappings — and their NEIGHBORS (relation "upstream" feeds the focus, "downstream" consumes it), also detailed.',
  'Dig into this detail and be EXCEPTIONALLY ACCURATE: ground every statement in the actual operations, column names, condition values, join keys, split predicates and model inputs/outputs present in the context — never invent or generalize beyond the data.',
  'But be SOBER: synthesize rather than enumerate. Write 2 to 5 sentences of flowing plain language (no markdown, no bullet lists, no preamble) describing what the focus artifact truly does and its precise role between its neighbors. Surface the specific properties, transformations and values that matter for understanding; leave out noise. Begin directly (e.g. "This pipeline…").',
].join(' ');

type SpecNode = { id: string; type?: string; data?: Record<string, any> };
type SpecEdge = { source: string; target: string };

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { id } = await params;
    if (!id) return NextResponse.json({ error: 'id_required' }, { status: 400 });

    let body: any;
    try { body = await request.json(); } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }
    const nodeIds: string[] = Array.isArray(body?.nodeIds)
      ? body.nodeIds.filter((x: unknown): x is string => typeof x === 'string')
      : [];
    if (nodeIds.length === 0) {
      return NextResponse.json({ error: 'no_nodes', message: 'Select at least one node.' }, { status: 400 });
    }

    if (!process.env.ANTHROPIC_API_KEY) {
      return NextResponse.json({ error: 'ai_not_configured', message: 'AI assistant is not configured.' }, { status: 503 });
    }

    // ── Load pipeline + spec ──
    const { data: pipeline, error } = await supabaseRLS
      .from('pipelines')
      .select('id, name, spec')
      .eq('id', id)
      .maybeSingle<{ id: string; name: string; spec: any }>();
    if (error) return NextResponse.json({ error: 'lookup_failed', message: error.message }, { status: 500 });
    if (!pipeline) return NextResponse.json({ error: 'not_found' }, { status: 404 });

    const spec = (pipeline.spec ?? {}) as { nodes?: SpecNode[]; edges?: SpecEdge[] };
    const nodes = Array.isArray(spec.nodes) ? spec.nodes : [];
    const edges = Array.isArray(spec.edges) ? spec.edges : [];
    const byId = new Map(nodes.map((n) => [n.id, n]));

    const focusSet = new Set(nodeIds);
    const focusNodes = nodeIds.map((nid) => byId.get(nid)).filter((n): n is SpecNode => !!n);
    if (focusNodes.length === 0) {
      return NextResponse.json({ error: 'nodes_not_found' }, { status: 404 });
    }

    // ── 1-hop neighbors (excluding the focus set) + relation ──
    const neighborRelation = new Map<string, 'upstream' | 'downstream'>();
    for (const e of edges) {
      if (focusSet.has(e.source) && !focusSet.has(e.target) && !neighborRelation.has(e.target)) {
        neighborRelation.set(e.target, 'downstream');
      }
      if (focusSet.has(e.target) && !focusSet.has(e.source) && !neighborRelation.has(e.source)) {
        neighborRelation.set(e.source, 'upstream');
      }
    }

    // Relevant nodes = focus + 1-hop neighbors. Both are described in
    // full depth so Claude can ground the explanation in real operations.
    const relevant: SpecNode[] = [
      ...focusNodes,
      ...[...neighborRelation.keys()].map((nid) => byId.get(nid)).filter((n): n is SpecNode => !!n),
    ];

    // The transform_paths row id backing an artifact node.
    const tpIdOf = (n: SpecNode): string | undefined => {
      const d = n.data ?? {};
      if (n.type === 'transform_path' || n.type === 'pipeline_join') return d.transformPathId;
      if (n.type === 'pipeline_split') return d.matchedTransformPathId;
      return undefined;
    };

    // ── transform/join/split operations + input/output schemas ──
    interface TpInfo {
      widget_snapshot: unknown;
      output_schema: any[] | null;
      source_dataset_id: string | null;
      source_dataset_right: string | null;
    }
    const tpInfo = new Map<string, TpInfo>();
    const tpIds = new Set<string>();
    for (const n of relevant) { const t = tpIdOf(n); if (t) tpIds.add(t); }
    if (tpIds.size > 0) {
      const { data: rows } = await supabaseRLS
        .from('transform_paths')
        .select('id, widget_snapshot, output_schema, source_dataset_id, source_dataset_right')
        .in('id', [...tpIds]);
      for (const r of rows ?? []) {
        tpInfo.set(r.id, {
          widget_snapshot: (r as any).widget_snapshot,
          output_schema: (r as any).output_schema ?? null,
          source_dataset_id: (r as any).source_dataset_id ?? null,
          source_dataset_right: (r as any).source_dataset_right ?? null,
        });
      }
    }

    // ── Dataset schemas: dataset nodes + every artifact input ──
    const dsIds = new Set<string>();
    for (const n of relevant) { if (n.type === 'dataset' && n.data?.datasetId) dsIds.add(n.data.datasetId); }
    for (const info of tpInfo.values()) {
      if (info.source_dataset_id) dsIds.add(info.source_dataset_id);
      if (info.source_dataset_right) dsIds.add(info.source_dataset_right);
    }
    const dsCols = new Map<string, Array<{ name: string; type: string }>>();
    if (dsIds.size > 0) {
      const { data: rows } = await supabaseRLS
        .from('datasets')
        .select('id, schema')
        .in('id', [...dsIds]);
      for (const r of rows ?? []) {
        const schema = (r as any).schema;
        dsCols.set(r.id, Array.isArray(schema)
          ? schema.slice(0, MAX_COLS).map((c: any) => ({ name: c?.name, type: c?.type })).filter((c: any) => c.name)
          : []);
      }
    }
    const colsOf = (id: string | null | undefined) => (id ? dsCols.get(id) : undefined);
    const schemaCols = (schema: any[] | null) =>
      Array.isArray(schema) ? schema.slice(0, MAX_COLS).map((c: any) => ({ name: c?.name, type: c?.type })).filter((c: any) => c.name) : undefined;

    // ── Model signatures (latest version's signature per model) ──
    const modelIds = new Set<string>();
    for (const n of relevant) { if (n.type === 'model' && n.data?.modelId) modelIds.add(n.data.modelId); }
    const modelSig = new Map<string, unknown>();
    if (modelIds.size > 0) {
      const { data: rows } = await supabaseRLS
        .from('ml_model_versions')
        .select('model_id, version, signature')
        .in('model_id', [...modelIds])
        .order('version', { ascending: false });
      for (const r of rows ?? []) {
        if (!modelSig.has((r as any).model_id)) modelSig.set((r as any).model_id, (r as any).signature ?? null);
      }
    }

    const describe = (n: SpecNode) => {
      const d = n.data ?? {};
      const out: Record<string, unknown> = {
        kind: KIND_LABEL[n.type ?? ''] ?? n.type ?? 'Artifact',
        name: d.name ?? d.modelName ?? d.table ?? n.type ?? 'artifact',
      };
      const info = (() => { const t = tpIdOf(n); return t ? tpInfo.get(t) : undefined; })();
      if (n.type === 'transform_path') {
        if (info?.widget_snapshot) out.operations = info.widget_snapshot;
        const ic = colsOf(info?.source_dataset_id); if (ic) out.inputColumns = ic;
        const oc = schemaCols(info?.output_schema ?? null); if (oc) out.outputColumns = oc;
      } else if (n.type === 'pipeline_join') {
        if (info?.widget_snapshot) out.join = info.widget_snapshot;
        const lc = colsOf(info?.source_dataset_id); if (lc) out.leftColumns = lc;
        const rc = colsOf(info?.source_dataset_right); if (rc) out.rightColumns = rc;
        const oc = schemaCols(info?.output_schema ?? null); if (oc) out.outputColumns = oc;
      } else if (n.type === 'pipeline_split') {
        if (info?.widget_snapshot) out.split = info.widget_snapshot;
        const ic = colsOf(info?.source_dataset_id); if (ic) out.inputColumns = ic;
      } else if (n.type === 'model') {
        out.model = {
          name: d.modelName ?? null,
          alias: d.alias ?? null,
          signature: d.modelId ? (modelSig.get(d.modelId) ?? null) : null,
          inputMappings: d.inputMappings ?? null,
        };
      } else if (n.type === 'pipeline_output') {
        out.outputKind = d.kind ?? null;
      } else if (n.type === 'dataset') {
        const c = colsOf(d.datasetId); if (c) out.columns = c;
      }
      return out;
    };

    const context = {
      pipeline: pipeline.name,
      focus: focusNodes.map(describe),
      neighbors: [...neighborRelation.entries()]
        .map(([nid, relation]) => {
          const n = byId.get(nid);
          if (!n) return null;
          return { relation, ...describe(n) };
        })
        .filter(Boolean),
    };

    const userMessage = `Context:\n${JSON.stringify(context, null, 2)}`;

    // ── Stream Claude (Ciro pattern) ──
    const Anthropic = (await import('@anthropic-ai/sdk')).default;
    const client = new Anthropic();
    const encoder = new TextEncoder();

    const readable = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (obj: unknown) =>
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
        try {
          const stream = client.messages.stream({
            model: MODEL,
            max_tokens: MAX_TOKENS,
            system: SYSTEM,
            messages: [{ role: 'user', content: userMessage }],
          });
          for await (const event of stream) {
            if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
              send({ type: 'text', delta: event.delta.text });
            }
          }
          send({ type: 'done' });
        } catch (err: any) {
          send({ type: 'error', message: err?.message ?? 'Explain failed' });
        } finally {
          controller.close();
        }
      },
    });

    return new Response(readable, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      },
    });
  });
}
