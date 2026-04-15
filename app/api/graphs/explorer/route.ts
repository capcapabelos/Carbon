// app/api/graphs/explorer/route.ts
/**
 * GET /api/graphs/explorer?count=true   — Count explorer entries.
 * GET /api/graphs/explorer?view=schema  — Merged schema-level view.
 * GET /api/graphs/explorer
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

const NO_CACHE = { 'Cache-Control': 'no-store' };

// ── Types for the schema-level merge ────────────────────────────

interface SourceRef {
  graphId: string;
  graphName: string;
  service: string | null;
}

interface MergedNodeLabel {
  /** Merge key: label name (e.g. "Customer") */
  label: string;
  /** All dataset IDs backing this label across instances */
  datasetIds: string[];
  /** Union of all properties (deduped by name) */
  properties: Array<{
    name: string;
    column: string;
    dataType: string;
    isId: boolean;
    isNullable: boolean;
    isIndexed: boolean;
  }>;
  /** ID columns (union across instances) */
  idColumns: string[];
  /** Which instances contributed this label */
  sources: SourceRef[];
  /** Total instances that share this label */
  instanceCount: number;
}

interface MergedEdgeLabel {
  /** Merge key: label name (e.g. "PURCHASED") */
  label: string;
  sourceLabel: string;
  targetLabel: string;
  cardinality: string;
  datasetId: string | null;
  fromColumn: string | null;
  toColumn: string | null;
  datasetIds: string[];
  properties: Array<{
    name: string;
    column: string;
    dataType: string;
    isId: boolean;
    isNullable: boolean;
    isIndexed: boolean;
  }>;
  sources: SourceRef[];
  instanceCount: number;
}

interface SchemaView {
  nodeLabels: MergedNodeLabel[];
  edgeLabels: MergedEdgeLabel[];
  totalInstances: number;
  totalNodeLabels: number;
  totalEdgeLabels: number;
  totalProperties: number;
}

// ── Merge logic ─────────────────────────────────────────────────

function buildSchemaView(entries: any[]): SchemaView {
  const nodeMap = new Map<string, MergedNodeLabel>();
  const edgeMap = new Map<string, MergedEdgeLabel>();

  for (const entry of entries) {
    const nodeLabels: any[] = entry.node_labels ?? [];
    const edgeLabels: any[] = entry.edge_labels ?? [];

    const fallbackSource: SourceRef = {
      graphId: entry.graph_id,
      graphName: entry.graph_name,
      service: entry.service,
    };

    // ── Merge node labels by label name ──
    for (const nl of nodeLabels) {
      const key = nl.label as string;
      const source: SourceRef = nl._source ?? fallbackSource;

      let merged = nodeMap.get(key);
      if (!merged) {
        merged = {
          label: key,
          datasetIds: [],
          properties: [],
          idColumns: [],
          sources: [],
          instanceCount: 0,
        };
        nodeMap.set(key, merged);
      }

      merged.instanceCount++;
      merged.sources.push(source);

      if (nl.dataset_id && !merged.datasetIds.includes(nl.dataset_id)) {
        merged.datasetIds.push(nl.dataset_id);
      }

      // Merge id_columns (union)
      const idCols: string[] = nl.id_columns ?? [];
      for (const col of idCols) {
        if (!merged.idColumns.includes(col)) merged.idColumns.push(col);
      }

      // Merge properties (dedup by name, keep richest definition)
      const props: any[] = nl.properties ?? [];
      for (const p of props) {
        const existing = merged.properties.find(
          (ep) => ep.name === p.name,
        );
        if (!existing) {
          merged.properties.push({
            name: p.name,
            column: p.column,
            dataType: p.dataType,
            isId: !!p.isId,
            isNullable: p.isNullable ?? true,
            isIndexed: !!p.isIndexed,
          });
        }
      }
    }

    // ── Merge edge labels by label + direction ──
    for (const el of edgeLabels) {
      const srcLabel = el.source_label as string;
      const tgtLabel = el.target_label as string;
      const key = `${el.label}::${srcLabel}::${tgtLabel}`;
      const source: SourceRef = el._source ?? fallbackSource;

      let merged = edgeMap.get(key);
      if (!merged) {
        merged = {
          label: el.label,
          sourceLabel: srcLabel,
          targetLabel: tgtLabel,
          cardinality: el.cardinality ?? 'N:M',
          datasetId: el.dataset_id ?? null,
          fromColumn: el.from_column ?? null,
          toColumn: el.to_column ?? null,
          datasetIds: [],
          properties: [],
          sources: [],
          instanceCount: 0,
        };
        edgeMap.set(key, merged);
      }

      merged.instanceCount++;
      merged.sources.push(source);

      if (el.dataset_id && !merged.datasetIds.includes(el.dataset_id)) {
        merged.datasetIds.push(el.dataset_id);
      }

      const props: any[] = el.properties ?? [];
      for (const p of props) {
        const existing = merged.properties.find(
          (ep) => ep.name === p.name,
        );
        if (!existing) {
          merged.properties.push({
            name: p.name,
            column: p.column,
            dataType: p.dataType,
            isId: !!p.isId,
            isNullable: p.isNullable ?? true,
            isIndexed: !!p.isIndexed,
          });
        }
      }
    }
  }

  const nodeLabels = Array.from(nodeMap.values()).sort((a, b) =>
    a.label.localeCompare(b.label),
  );
  const edgeLabels = Array.from(edgeMap.values()).sort((a, b) =>
    a.label.localeCompare(b.label),
  );

  const totalProperties =
    nodeLabels.reduce((s, n) => s + n.properties.length, 0) +
    edgeLabels.reduce((s, e) => s + e.properties.length, 0);

  return {
    nodeLabels,
    edgeLabels,
    totalInstances: entries.length,
    totalNodeLabels: nodeLabels.length,
    totalEdgeLabels: edgeLabels.length,
    totalProperties,
  };
}

// ── Handler ─────────────────────────────────────────────────────

export async function GET(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  const countOnly = req.nextUrl.searchParams.get('count') === 'true';
  const view = req.nextUrl.searchParams.get('view');

  // ── Count only ──
  if (countOnly) {
    const { count, error } = await supabaseRLS
      .from('graph_explorer')
      .select('id', { count: 'exact', head: true })
      ;

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ count: count ?? 0 }, { headers: NO_CACHE });
  }

  // ── Fetch all entries ──
  const { data, error } = await supabaseRLS
    .from('graph_explorer')
    .select('*')
    
    .order('imported_at', { ascending: false });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const entries = data ?? [];

  // ── Schema-level merged view ──
  if (view === 'schema') {
    const schema = buildSchemaView(entries);
    return NextResponse.json({ schema }, { headers: NO_CACHE });
  }

  // ── Raw entries ──
  return NextResponse.json({ entries }, { headers: NO_CACHE });
}
