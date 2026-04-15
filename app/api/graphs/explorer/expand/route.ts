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

const NO_CACHE = { 'Cache-Control': 'no-store' };
const EXPAND_LIMIT = 15;

interface ExpandedNode {
  id: string;
  label: string;
  datasetId: string;
  properties: Record<string, unknown>;
  display: string;
}

interface ExpandedEdge {
  id: string;
  label: string;
  sourceId: string;
  targetId: string;
}

export async function GET(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  const sp = req.nextUrl.searchParams;
  const nodeId = sp.get('nodeId');
  const label = sp.get('label');
  let properties: Record<string, unknown> = {};
  try { properties = JSON.parse(sp.get('properties') ?? '{}'); } catch {}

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

  // Extract PK values from the node's properties for FK matching
  const pkValues = new Map<string, string>();
  for (const col of thisLabelDef.idColumns) {
    const val = String(properties[col] ?? '');
    if (val) pkValues.set(col, val);
  }
  // Also check raw property values (column might differ from property name)
  for (const p of thisLabelDef.properties) {
    if (p.isId && properties[p.name] != null) {
      pkValues.set(p.column ?? p.name, String(properties[p.name]));
    }
  }

  const expandedNodes: ExpandedNode[] = [];
  const expandedEdges: ExpandedEdge[] = [];
  const seenNodes = new Set<string>();
  const seenEdges = new Set<string>();

  for (const el of edgeLabelList) {
    const isSource = el.sourceLabel === label;
    const isTarget = el.targetLabel === label;
    if (!isSource && !isTarget) continue;

    const otherLabel = isSource ? el.targetLabel : el.sourceLabel;
    const otherDef = nodeLabelMap.get(otherLabel);
    if (!otherDef) continue;

    if (el.datasetId && el.fromColumn && el.toColumn) {
      // ── Join table edge ──
      const matchColumn = isSource ? el.fromColumn : el.toColumn;
      const otherColumn = isSource ? el.toColumn : el.fromColumn;

      // Find matching PK value for the current node
      let matchValue: string | null = null;
      for (const [, v] of pkValues) {
        matchValue = v;
        break;
      }
      if (!matchValue) continue;

      // Query join table for rows that reference this node
      const { data: edgeRows } = await supabaseRLS
        .from('dataset_rows')
        .select('data')
        .eq('dataset_id', el.datasetId)
        .ilike(`data->>` + matchColumn, matchValue)
        .limit(EXPAND_LIMIT);

      if (!edgeRows) continue;

      // Collect other-side PK values
      const otherPkVals = new Set<string>();
      for (const er of edgeRows) {
        const d = (er.data ?? {}) as Record<string, unknown>;
        const v = String(d[otherColumn!] ?? '');
        if (v) otherPkVals.add(v);
      }

      // Load other-side nodes
      if (otherPkVals.size > 0 && otherDef.idColumns.length > 0) {
        const pkCol = otherDef.idColumns[0];
        const { data: otherRows } = await supabaseRLS
          .from('dataset_rows')
          .select('data')
          .eq('dataset_id', otherDef.datasetId)
          .limit(200);

        if (otherRows) {
          for (const or of otherRows) {
            const d = (or.data ?? {}) as Record<string, unknown>;
            const pv = String(d[pkCol] ?? '');
            if (!otherPkVals.has(pv)) continue;

            const otherId = `${otherLabel}:${pv}`;
            if (seenNodes.has(otherId)) continue;
            seenNodes.add(otherId);

            const props: Record<string, unknown> = {};
            for (const p of otherDef.properties) {
              const col = p.column ?? p.name;
              if (col in d) props[p.name] = d[col];
            }

            expandedNodes.push({
              id: otherId,
              label: otherLabel,
              datasetId: otherDef.datasetId,
              properties: props,
              display: String(props.name ?? props.nombre ?? props.title ?? Object.values(props)[0] ?? otherId),
            });

            const edgeId = isSource
              ? `${el.label}|${nodeId}|${otherId}`
              : `${el.label}|${otherId}|${nodeId}`;
            if (!seenEdges.has(edgeId)) {
              seenEdges.add(edgeId);
              expandedEdges.push({
                id: edgeId,
                label: el.label,
                sourceId: isSource ? nodeId : otherId,
                targetId: isSource ? otherId : nodeId,
              });
            }
          }
        }
      }
    } else if (el.fromColumn) {
      // ── FK edge (no join table) ──
      if (isSource) {
        // This node is source → from_column is FK on source pointing to target PK
        // We already have the FK value in properties
        const fkCol = el.fromColumn;
        // Try to find FK value from raw data or properties
        let fkVal: string | null = null;
        for (const p of thisLabelDef.properties) {
          if ((p.column ?? p.name) === fkCol && properties[p.name] != null) {
            fkVal = String(properties[p.name]);
            break;
          }
        }
        // Also try direct column name match
        if (!fkVal && properties[fkCol] != null) {
          fkVal = String(properties[fkCol]);
        }

        if (!fkVal || otherDef.idColumns.length === 0) continue;

        // Load target node by PK
        const pkCol = otherDef.idColumns[0];
        const { data: tgtRows } = await supabaseRLS
          .from('dataset_rows')
          .select('data')
          .eq('dataset_id', otherDef.datasetId)
          .limit(200);

        if (tgtRows) {
          for (const tr of tgtRows) {
            const d = (tr.data ?? {}) as Record<string, unknown>;
            if (String(d[pkCol] ?? '') !== fkVal) continue;

            const otherId = `${otherLabel}:${fkVal}`;
            if (seenNodes.has(otherId)) continue;
            seenNodes.add(otherId);

            const props: Record<string, unknown> = {};
            for (const p of otherDef.properties) {
              const col = p.column ?? p.name;
              if (col in d) props[p.name] = d[col];
            }

            expandedNodes.push({
              id: otherId, label: otherLabel, datasetId: otherDef.datasetId,
              properties: props,
              display: String(props.name ?? props.nombre ?? props.title ?? Object.values(props)[0] ?? otherId),
            });

            const edgeId = `${el.label}|${nodeId}|${otherId}`;
            if (!seenEdges.has(edgeId)) {
              seenEdges.add(edgeId);
              expandedEdges.push({ id: edgeId, label: el.label, sourceId: nodeId, targetId: otherId });
            }
            break; // FK is 1:1 or 1:N — one match is enough for this direction
          }
        }
      } else {
        // This node is target → find source nodes whose from_column = this PK
        const sourceDef = nodeLabelMap.get(el.sourceLabel);
        if (!sourceDef) continue;

        let thisPk: string | null = null;
        for (const [, v] of pkValues) { thisPk = v; break; }
        if (!thisPk) continue;

        const { data: srcRows } = await supabaseRLS
          .from('dataset_rows')
          .select('data')
          .eq('dataset_id', sourceDef.datasetId)
          .limit(200);

        if (srcRows) {
          let found = 0;
          for (const sr of srcRows) {
            if (found >= EXPAND_LIMIT) break;
            const d = (sr.data ?? {}) as Record<string, unknown>;
            if (String(d[el.fromColumn!] ?? '') !== thisPk) continue;

            const srcPk = sourceDef.idColumns.length > 0
              ? sourceDef.idColumns.map((c: string) => String(d[c] ?? '')).join(':')
              : JSON.stringify(d).slice(0, 32);
            const otherId = `${el.sourceLabel}:${srcPk}`;
            if (seenNodes.has(otherId)) continue;
            seenNodes.add(otherId);

            const props: Record<string, unknown> = {};
            for (const p of sourceDef.properties) {
              const col = p.column ?? p.name;
              if (col in d) props[p.name] = d[col];
            }

            expandedNodes.push({
              id: otherId, label: el.sourceLabel, datasetId: sourceDef.datasetId,
              properties: props,
              display: String(props.name ?? props.nombre ?? props.title ?? Object.values(props)[0] ?? otherId),
            });

            const edgeId = `${el.label}|${otherId}|${nodeId}`;
            if (!seenEdges.has(edgeId)) {
              seenEdges.add(edgeId);
              expandedEdges.push({ id: edgeId, label: el.label, sourceId: otherId, targetId: nodeId });
            }
            found++;
          }
        }
      }
    }
  }

  return NextResponse.json(
    { nodes: expandedNodes, edges: expandedEdges },
    { headers: NO_CACHE },
  );
}
