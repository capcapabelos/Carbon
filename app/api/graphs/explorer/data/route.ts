// app/api/graphs/explorer/data/route.ts
/**
 * GET /api/graphs/explorer/data?limit=...
 *
 * Loads real data nodes from dataset_rows + resolved edges.
 * Conservative approach: loads a sample per label, resolves edges,
 * then strips orphan nodes (nodes with zero connections).
 *
 * Returns: { nodes, edges, labels }
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { resolveDatasetRowSource } from '@/lib/lakehouse/read-router';
import { readDatasetPage, readDatasetFromIceberg } from '@/lib/lakehouse/read-client';
import { RESERVED_ROW_INDEX, RESERVED_ROW_ID, RESERVED_CREATED_AT } from '@/lib/types/iceberg-types';

const NO_CACHE = { 'Cache-Control': 'no-store' };
const DEFAULT_LIMIT = 15;
const MAX_LIMIT = 50;

// ── Types ───────────────────────────────────────────────────────

interface DataNode {
  id: string;
  label: string;
  datasetId: string;
  properties: Record<string, unknown>;
}

interface DataEdge {
  id: string;
  label: string;
  sourceId: string;
  targetId: string;
}

interface LabelSummary {
  label: string;
  count: number;
  totalRows: number;
  datasetId: string;
}

// ── Helpers ─────────────────────────────────────────────────────

function buildNodeId(
  label: string,
  data: Record<string, unknown>,
  idColumns: string[],
): string {
  if (idColumns.length === 0) return `${label}:${JSON.stringify(data).slice(0, 64)}`;
  const parts = idColumns.map((col) => String(data[col] ?? ''));
  return `${label}:${parts.join(':')}`;
}

// ── Handler ─────────────────────────────────────────────────────

export async function GET(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  const limitParam = parseInt(req.nextUrl.searchParams.get('limit') ?? '', 10);
  const limit = Math.min(
    Number.isFinite(limitParam) && limitParam > 0 ? limitParam : DEFAULT_LIMIT,
    MAX_LIMIT,
  );

  // ── 1. Load explorer entries ──────────────────────────────────
  const { data: entries, error: entriesErr } = await supabaseRLS
    .from('graph_explorer')
    .select('graph_id, node_labels, edge_labels')
    ;

  if (entriesErr) {
    return NextResponse.json({ error: entriesErr.message }, { status: 500 });
  }

  if (!entries || entries.length === 0) {
    return NextResponse.json({ nodes: [], edges: [], labels: [] }, { headers: NO_CACHE });
  }

  // ── 2. Merge labels (dedup by label name) ─────────────────────
  const nodeLabelMap = new Map<
    string,
    { label: string; datasetId: string; idColumns: string[]; properties: any[] }
  >();
  const edgeLabelList: Array<{
    label: string;
    sourceLabel: string;
    targetLabel: string;
    datasetId: string | null;
    fromColumn: string | null;
    toColumn: string | null;
  }> = [];
  const edgeLabelSeen = new Set<string>();

  for (const entry of entries) {
    for (const nl of (entry.node_labels ?? []) as any[]) {
      if (!nodeLabelMap.has(nl.label)) {
        nodeLabelMap.set(nl.label, {
          label: nl.label,
          datasetId: nl.dataset_id,
          idColumns: nl.id_columns ?? [],
          properties: nl.properties ?? [],
        });
      }
    }
    for (const el of (entry.edge_labels ?? []) as any[]) {
      const key = `${el.label}::${el.source_label}::${el.target_label}`;
      if (!edgeLabelSeen.has(key)) {
        edgeLabelSeen.add(key);
        edgeLabelList.push({
          label: el.label,
          sourceLabel: el.source_label,
          targetLabel: el.target_label,
          datasetId: el.dataset_id ?? null,
          fromColumn: el.from_column ?? null,
          toColumn: el.to_column ?? null,
        });
      }
    }
  }

  // ── 3. Load sampled rows per node label ───────────────────────
  const allNodes: DataNode[] = [];
  const nodeIndex = new Map<string, DataNode>();
  // label → Map<pkValue, nodeId>  (for FK resolution)
  const labelPkIndex = new Map<string, Map<string, string>>();
  // label → Map<nodeId, rowData>  (for FK column access on source rows)
  const labelRowData = new Map<string, Map<string, Record<string, unknown>>>();

  const uniqueDatasetIds = [...new Set([...nodeLabelMap.values()].map((nl) => nl.datasetId))];

  const { data: datasetMeta } = await supabaseRLS
    .from('datasets')
    .select('id, row_count')
    .in('id', uniqueDatasetIds);

  const rowCountMap = new Map<string, number>();
  for (const d of datasetMeta ?? []) rowCountMap.set(d.id, d.row_count ?? 0);

  const labelSummaries: LabelSummary[] = [];

  for (const nl of nodeLabelMap.values()) {
    const totalRows = rowCountMap.get(nl.datasetId) ?? 0;

    const __srcNodes = await resolveDatasetRowSource('graph.explorer.data', nl.datasetId, {
      workspaceId,
    });
    const { data: rows } = await __srcNodes.run<{
      data: Array<{ row_index: number; data: Record<string, unknown> }> | null;
      error: { message: string } | null;
    }>({
      postgres: () => supabaseRLS
        .from('dataset_rows')
        .select('row_index, data')
        .eq('dataset_id', nl.datasetId)
        .order('row_index', { ascending: true })
        .limit(limit),
      // Fase 4 Iceberg executor (dormant at mode=off). Bounded ordered scan →
      // keyset from start. Graph keys/properties are scalar, so no decode needed.
      iceberg: async () => {
        const res = await readDatasetPage(nl.datasetId, {
          schema: [],
          afterRowIndex: -1,
          limit,
          includeIdentity: true,
        });
        return {
          data: res.rows.map((r) => {
            const d: Record<string, unknown> = { ...r };
            const row_index = Number(d[RESERVED_ROW_INDEX]);
            delete d[RESERVED_ROW_INDEX];
            delete d[RESERVED_ROW_ID];
            delete d[RESERVED_CREATED_AT];
            return { row_index, data: d };
          }),
          error: null,
        };
      },
    });

    if (!rows || rows.length === 0) {
      labelSummaries.push({ label: nl.label, count: 0, totalRows, datasetId: nl.datasetId });
      continue;
    }

    const pkIndex = new Map<string, string>();
    const rowDataMap = new Map<string, Record<string, unknown>>();

    for (const row of rows) {
      const data = (row.data ?? {}) as Record<string, unknown>;
      const nodeId = buildNodeId(nl.label, data, nl.idColumns);

      if (nodeIndex.has(nodeId)) continue;

      // Map schema properties
      const props: Record<string, unknown> = {};
      for (const p of nl.properties) {
        const col = p.column ?? p.name;
        if (col in data) props[p.name] = data[col];
      }

      const node: DataNode = { id: nodeId, label: nl.label, datasetId: nl.datasetId, properties: props };
      allNodes.push(node);
      nodeIndex.set(nodeId, node);
      rowDataMap.set(nodeId, data);

      // Index ALL id columns for FK resolution
      for (const col of nl.idColumns) {
        const v = String(data[col] ?? '');
        if (v) pkIndex.set(v, nodeId);
      }
    }

    labelPkIndex.set(nl.label, pkIndex);
    labelRowData.set(nl.label, rowDataMap);
    labelSummaries.push({ label: nl.label, count: rows.length, totalRows, datasetId: nl.datasetId });
  }

  // ── 4. Resolve edges ──────────────────────────────────────────
  // Edge dedup set — prevents exact same source→target for same label
  const edgeDedupSet = new Set<string>();
  const allEdges: DataEdge[] = [];

  for (const el of edgeLabelList) {
    const sourcePk = labelPkIndex.get(el.sourceLabel);
    const targetPk = labelPkIndex.get(el.targetLabel);
    if (!sourcePk || !targetPk) continue;

    if (el.datasetId && el.fromColumn && el.toColumn) {
      // ── Join table: edge has its own dataset ──
      // Each row contains fromColumn → source PK, toColumn → target PK
      const edgeDatasetId = el.datasetId;
      const __srcEdges = await resolveDatasetRowSource('graph.explorer.data', edgeDatasetId, {
        workspaceId,
      });
      const { data: edgeRows } = await __srcEdges.run<{
        data: Array<{ data: Record<string, unknown> }> | null;
        error: { message: string } | null;
      }>({
        postgres: () => supabaseRLS
          .from('dataset_rows')
          .select('data')
          .eq('dataset_id', edgeDatasetId)
          .limit(limit * 3),
        // Fase 4 Iceberg executor (dormant). Unordered bounded scan; edge FK
        // columns are scalar → identity stripped by default, no decode needed.
        iceberg: async () => {
          const rows = await readDatasetFromIceberg(edgeDatasetId, { schema: [], limit: limit * 3 });
          return { data: rows.map((r) => ({ data: r })), error: null };
        },
      });

      if (edgeRows) {
        for (const er of edgeRows) {
          const data = (er.data ?? {}) as Record<string, unknown>;
          const srcVal = String(data[el.fromColumn!] ?? '');
          const tgtVal = String(data[el.toColumn!] ?? '');
          const srcNodeId = sourcePk.get(srcVal);
          const tgtNodeId = targetPk.get(tgtVal);

          if (srcNodeId && tgtNodeId) {
            const dedupKey = `${el.label}|${srcNodeId}|${tgtNodeId}`;
            if (!edgeDedupSet.has(dedupKey)) {
              edgeDedupSet.add(dedupKey);
              allEdges.push({
                id: dedupKey,
                label: el.label,
                sourceId: srcNodeId,
                targetId: tgtNodeId,
              });
            }
          }
        }
      }
    } else if (el.fromColumn) {
      // ── FK on source dataset ──
      // fromColumn is a FK column on the SOURCE table that references
      // the TARGET table's PK. Read source rows, lookup target by FK value.
      const sourceRowData = labelRowData.get(el.sourceLabel);
      if (!sourceRowData) continue;

      for (const [srcNodeId, data] of sourceRowData) {
        const fkVal = String(data[el.fromColumn] ?? '');
        if (!fkVal) continue;
        const tgtNodeId = targetPk.get(fkVal);
        if (tgtNodeId) {
          const dedupKey = `${el.label}|${srcNodeId}|${tgtNodeId}`;
          if (!edgeDedupSet.has(dedupKey)) {
            edgeDedupSet.add(dedupKey);
            allEdges.push({
              id: dedupKey,
              label: el.label,
              sourceId: srcNodeId,
              targetId: tgtNodeId,
            });
          }
        }
      }
    }
  }

  return NextResponse.json(
    {
      nodes: allNodes,
      edges: allEdges,
      labels: labelSummaries,
    },
    { headers: NO_CACHE },
  );
}
