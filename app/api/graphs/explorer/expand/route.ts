// app/api/graphs/explorer/expand/route.ts
/**
 * GET /api/graphs/explorer/expand?nodeId=...&label=...&datasetId=...&properties=...
 *
 * Expands a node's neighbours: finds all edges connected to this
 * node and returns the connected nodes + edges.
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { resolveHop, NodeDef } from '@/lib/graphs/pg-edge-resolver';
import { UnifiedNode, UnifiedEdge } from '@/lib/graphs/query-types';

const NO_CACHE = { 'Cache-Control': 'no-store' };
const EXPAND_LIMIT = 15;

export async function GET(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const sp = req.nextUrl.searchParams;
  const nodeId = sp.get('nodeId');
  const label = sp.get('label');
  let properties: Record<string, unknown> = {};
  try { properties = JSON.parse(sp.get('properties') ?? '{}'); } catch {}

  const datasetId = sp.get('datasetId'); // Not strictly required if we trust label, but good for completeness.

  if (!nodeId || !label) {
    return NextResponse.json({ nodes: [], edges: [] }, { headers: NO_CACHE });
  }

  // ── 1. Load explorer entries to get edge definitions ──────────
  const { data: entries } = await supabaseRLS
    .from('graph_explorer')
    .select('node_labels, edge_labels')
    ;

  if (!entries || entries.length === 0) {
    return NextResponse.json({ nodes: [], edges: [] }, { headers: NO_CACHE });
  }

  // ── 2. Merge labels ───────────────────────────────────────────
  const nodeLabelMap = new Map<string, NodeDef>();
  const edgeLabelList: Array<{
    label: string;
    sourceLabel: string;
    targetLabel: string;
    datasetId: string | null;
    fromColumn: string | null;
    toColumn: string | null;
  }> = [];
  const edgeSeen = new Set<string>();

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
      if (!edgeSeen.has(key)) {
        edgeSeen.add(key);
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

  // ── 3. Find edges where this node is source OR target ─────────
  const thisLabelDef = nodeLabelMap.get(label);
  if (!thisLabelDef) {
    return NextResponse.json({ nodes: [], edges: [] }, { headers: NO_CACHE });
  }

  // Reconstruct the node as UnifiedNode so we can pass it to resolveHop
  const sourceNode: UnifiedNode = {
    id: nodeId,
    label: label,
    datasetId: datasetId ?? thisLabelDef.datasetId,
    properties,
    display: String(properties.name ?? properties.nombre ?? properties.title ?? Object.values(properties)[0] ?? nodeId),
  };

  const expandedNodes: UnifiedNode[] = [];
  const expandedEdges: UnifiedEdge[] = [];
  const seenNodes = new Set<string>();
  const seenEdges = new Set<string>();

  for (const el of edgeLabelList) {
    const isSource = el.sourceLabel === label;
    const isTarget = el.targetLabel === label;
    if (!isSource && !isTarget) continue;

    const otherLabel = isSource ? el.targetLabel : el.sourceLabel;
    const otherDef = nodeLabelMap.get(otherLabel);
    if (!otherDef) continue;

    // Use our shared resolver
    const result = await resolveHop(
      [sourceNode],
      el,
      isSource ? thisLabelDef : otherDef, // srcDef
      isSource ? otherDef : thisLabelDef, // tgtDef
      isSource, // isForward
      EXPAND_LIMIT
    );

    for (const n of result.nodes) {
      if (!seenNodes.has(n.id)) {
        seenNodes.add(n.id);
        expandedNodes.push(n);
      }
    }
    for (const e of result.edges) {
      if (!seenEdges.has(e.id)) {
        seenEdges.add(e.id);
        expandedEdges.push(e);
      }
    }
  }

  return NextResponse.json(
    { nodes: expandedNodes, edges: expandedEdges },
    { headers: NO_CACHE },
  );
}
