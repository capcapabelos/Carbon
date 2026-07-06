/**
 * Graph Catalog API — compile & read the graph schema catalog.
 *
 * GET  ?graphId&userId  → Load the compiled catalog (or null).
 * POST { graphId, userId } → Extract → Validate → Compile.
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { extractSchema } from '@/lib/graphs/schema-extractor';
import { validateSchema } from '@/lib/graphs/schema-validator';
import { compileSchema } from '@/lib/graphs/schema-compiler';
import { requirePermission } from '@/lib/graphs/auth';
import { qualifiedName } from '@/lib/warehouse/qualified-name';
import type { GraphState } from '@/lib/graphs/persistence';
import type { CatalogStatus, CompiledCatalog } from '@/lib/graphs/catalog-types';

// ============================================================================
// GET — load the compiled catalog
// ============================================================================

export async function GET(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  const graphId = request.nextUrl.searchParams.get('graphId');
  if (!graphId) {
    return NextResponse.json(
      { error: 'bad_request', message: 'graphId is required' },
      { status: 400 },
    );
  }

  // Resolve the real graphs.id from file_id first
  const graphRes = await supabaseRLS
    .from('graphs')
    .select('id')
    .eq('file_id', graphId)
    
    .maybeSingle();

  if (graphRes.error) {
    return NextResponse.json({ error: graphRes.error.message }, { status: 500 });
  }
  if (!graphRes.data) {
    return NextResponse.json({ error: 'Graph not found' }, { status: 404 });
  }

  const realGraphId = graphRes.data.id;

  // Now fetch catalog using the real graphs.id
  const catalogRes = await supabaseRLS
    .from('graph_catalogs')
    .select('*')
    .eq('graph_id', realGraphId)
    
    .maybeSingle();

  if (catalogRes.error) {
    return NextResponse.json({ error: catalogRes.error.message }, { status: 500 });
  }

  if (!catalogRes.data) {
    return NextResponse.json(
      { catalog: null },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const row = catalogRes.data;

  // Fetch node labels + properties
  const nodeLabelsRes = await supabaseRLS
    .from('graph_node_labels')
    .select(`
      id, canvas_node_id, label, dataset_id, id_columns,
      graph_node_properties (
        property_name, column_name, data_type, is_id, is_nullable, is_indexed, sort_order
      )
    `)
    .eq('catalog_id', row.id)
    .order('created_at');

  if (nodeLabelsRes.error) {
    return NextResponse.json(
      { error: 'Failed to fetch node labels: ' + nodeLabelsRes.error.message },
      { status: 500 },
    );
  }
  const nodeLabels = nodeLabelsRes.data;

  // Fetch edge labels + properties
  const edgeLabelsRes = await supabaseRLS
    .from('graph_edge_labels')
    .select(`
      id, canvas_edge_id, label, dataset_id,
      source_label_id, target_label_id, from_column, to_column, cardinality,
      graph_edge_properties (
        property_name, column_name, data_type, is_indexed, sort_order
      )
    `)
    .eq('catalog_id', row.id)
    .order('created_at');

  if (edgeLabelsRes.error) {
    return NextResponse.json(
      { error: 'Failed to fetch edge labels: ' + edgeLabelsRes.error.message },
      { status: 500 },
    );
  }
  const edgeLabels = edgeLabelsRes.data;

  // Resolve each referenced dataset → its qualified `catalog.schema.table` for
  // display. The datasetId stays the facade key; the qualified name is the
  // addressing/display layer the compiled catalog surfaces (recipe: show
  // catalog.schema.table). One batched round-trip over the union of ids.
  const dsIds = new Set<string>();
  for (const nl of nodeLabels ?? []) if (nl.dataset_id) dsIds.add(nl.dataset_id);
  for (const el of edgeLabels ?? []) if (el.dataset_id) dsIds.add(el.dataset_id);
  const qnById = new Map<string, string>();
  if (dsIds.size > 0) {
    const { data: dsRows } = await supabaseRLS
      .from('datasets')
      .select('id, name, schemas(name, catalogs(name))')
      .in('id', [...dsIds]);
    for (const d of dsRows ?? []) {
      const qn = qualifiedName(d as any);
      if (qn) qnById.set(d.id, qn);
    }
  }

  // Build node label map for edge source/target resolution
  const nlMap = new Map<string, string>();
  for (const nl of nodeLabels ?? []) {
    nlMap.set(nl.id, nl.label);
  }

  const catalog: CompiledCatalog = {
    id: row.id,
    graphId: row.graph_id,
    version: row.version,
    status: row.status as CatalogStatus,
    compiledAt: row.compiled_at,
    diagnostics: row.diagnostics ?? [],
    nodeLabels: (nodeLabels ?? []).map((nl: any) => ({
      id: nl.id,
      canvasNodeId: nl.canvas_node_id,
      label: nl.label,
      datasetId: nl.dataset_id,
      datasetName: qnById.get(nl.dataset_id) ?? '',
      idColumns: nl.id_columns ?? [],
      properties: (nl.graph_node_properties ?? [])
        .sort((a: any, b: any) => a.sort_order - b.sort_order)
        .map((p: any) => ({
          name: p.property_name,
          column: p.column_name,
          dataType: p.data_type,
          isId: p.is_id,
          isNullable: p.is_nullable,
          isIndexed: p.is_indexed,
        })),
    })),
    edgeLabels: (edgeLabels ?? []).map((el: any) => ({
      id: el.id,
      canvasEdgeId: el.canvas_edge_id,
      label: el.label,
      datasetId: el.dataset_id,
      datasetName: el.dataset_id ? (qnById.get(el.dataset_id) ?? null) : null,
      sourceLabelId: el.source_label_id,
      sourceLabel: nlMap.get(el.source_label_id) ?? '',
      targetLabelId: el.target_label_id,
      targetLabel: nlMap.get(el.target_label_id) ?? '',
      fromColumn: el.from_column,
      toColumn: el.to_column,
      cardinality: el.cardinality ?? 'N:M',
      properties: (el.graph_edge_properties ?? [])
        .sort((a: any, b: any) => a.sort_order - b.sort_order)
        .map((p: any) => ({
          name: p.property_name,
          column: p.column_name,
          dataType: p.data_type,
          isId: false,
          isNullable: true,
          isIndexed: p.is_indexed,
        })),
    })),
  };

  return NextResponse.json(
    { catalog },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

// ============================================================================
// POST — extract → validate → compile
// ============================================================================

export async function POST(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  let body: { graphId?: string; action?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { graphId, action } = body;
  if (!graphId) {
    return NextResponse.json(
      { error: 'bad_request', message: 'graphId is required' },
      { status: 400 },
    );
  }

  // Ownership check + load state
  const { data: graph, error } = await supabaseRLS
    .from('graphs')
    .select('id, state, created_by')
    .eq('file_id', graphId)
    
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!graph) {
    return NextResponse.json({ error: 'Graph not found' }, { status: 404 });
  }

  const state = (graph.state ?? {}) as GraphState;

  // ── Validate only (no persist, no index creation) ─────────────
  if (action === 'validate') {
    try {
      const extraction = extractSchema(state);
      const result = await validateSchema(extraction, userId);
      return NextResponse.json(result);
    } catch (err) {
      console.error('[POST /api/graphs/catalog] Validation failed:', err);
      return NextResponse.json(
        {
          error: 'Validation failed',
          details: err instanceof Error ? err.message : 'Unknown error',
        },
        { status: 500 },
      );
    }
  }

  // ── Full pipeline: extract → validate → compile ───────────────
  try {
    const extraction = extractSchema(state);
    const validation = await validateSchema(extraction, userId);
    const catalog = await compileSchema(
      graph.id,
      userId,
      workspaceId,
      extraction,
      validation.diagnostics,
    );
    return NextResponse.json({ catalog });
  } catch (err) {
    console.error('[POST /api/graphs/catalog] Compilation failed:', err);
    return NextResponse.json(
      {
        error: 'Compilation failed',
        details: err instanceof Error ? err.message : 'Unknown error',
      },
      { status: 500 },
    );
  }
}
