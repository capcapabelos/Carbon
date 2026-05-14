// components/workspace/tabs/pipelines/artifacts/split.ts
// ═══════════════════════════════════════════════════════════════════
// Split artifact descriptor.
//
// A Split is persisted as TWO sibling transform_paths rows sharing
// the same widget_snapshot (SplitSpec) and differing only by
// `output_branch ∈ {matched, unmatched}`. The canvas represents the
// operation as a SINGLE node with two source handles, so this
// descriptor groups DB rows into synthetic pair rows before emitting
// nodes / edges.
//
// Pair key: `${pipelineId}_${sourceDatasetId}`. The UNIQUE partial
// index on (pipeline_id, source_dataset_id, output_branch) WHERE
// output_branch IS NOT NULL guarantees at most one matched row and
// one unmatched row per pair, so the grouping is well-defined.
// ═══════════════════════════════════════════════════════════════════

import type { Node as FlowNode } from 'reactflow';
import type { ArtifactDescriptor } from './registry';
import { findFreePosition } from '../layoutHelpers';
import type { PipelineDatasetNodeData } from '../PipelineDatasetNode';
import {
  makeSplitNode,
  type SplitNodeStatus,
  type PipelineSplitNodeData,
} from '../PipelineSplitNode';
import type { TransformPathRow } from './transformPath';

export interface SplitPairRow {
  /** Synthetic key: `${pipelineId}_${sourceDatasetId}`. Used by the
   *  descriptor's `nodeId` so the canvas key is stable across re-
   *  fetches as long as the source dataset stays put. */
  key: string;
  pipelineId: string;
  sourceDatasetId: string;
  name: string;
  status: SplitNodeStatus;
  columnCount: number | null;
  errorMessage: string | null;
  matched: TransformPathRow;
  unmatched: TransformPathRow;
}

const HORIZONTAL_OFFSET = 320;
const FALLBACK_POSITION = { x: 600, y: 200 };

/** Combine two branch statuses into the pair's effective status.
 *  Precedence: error > running > pending > success — any failure
 *  poisons the pair, mirroring the runtime's atomicity guarantee. */
function combineStatus(a: SplitNodeStatus, b: SplitNodeStatus): SplitNodeStatus {
  if (a === 'error'   || b === 'error')   return 'error';
  if (a === 'running' || b === 'running') return 'running';
  if (a === 'pending' || b === 'pending') return 'pending';
  return 'success';
}

/** Group raw transform_paths rows into Split pairs. Rows lacking an
 *  `output_branch` are passed through unchanged (they belong to the
 *  transformPathArtifact). Rows with exactly one branch present are
 *  treated as schema-inconsistent and skipped — `applySplitPath`
 *  refuses to auto-heal so leaving them off the canvas mirrors the
 *  same defensive posture. */
function groupPairs(
  rows: TransformPathRow[],
  pipelineId: string,
): SplitPairRow[] {
  const byKey = new Map<string, { matched?: TransformPathRow; unmatched?: TransformPathRow }>();
  for (const row of rows) {
    const branch = (row as unknown as { output_branch: 'matched' | 'unmatched' | null })
      .output_branch;
    if (!branch) continue;
    const key = `${pipelineId}_${row.source_dataset_id}`;
    const slot = byKey.get(key) ?? {};
    slot[branch] = row;
    byKey.set(key, slot);
  }

  const out: SplitPairRow[] = [];
  for (const [key, slot] of byKey) {
    if (!slot.matched || !slot.unmatched) continue;
    const status = combineStatus(slot.matched.status, slot.unmatched.status);
    const errorMessage =
      slot.matched.error_message ??
      slot.unmatched.error_message ??
      null;
    // Each transform_paths row stores the branch-suffixed name
    // (`Split (1) — matched` / `Split (1) — unmatched`) to satisfy
    // the (pipeline_id, name) UNIQUE constraint. The canvas chip wants
    // the bare baseName — strip the trailing ` — matched` from the
    // matched row to recover it.
    const baseName = slot.matched.name.replace(/ — matched$/, '');
    out.push({
      key,
      pipelineId,
      sourceDatasetId: slot.matched.source_dataset_id,
      name: baseName,
      status,
      columnCount: slot.matched.column_count,
      errorMessage,
      matched:   slot.matched,
      unmatched: slot.unmatched,
    });
  }
  return out;
}

function findSourceDatasetNode(nodes: FlowNode[], sourceDatasetId: string) {
  return nodes.find(
    (n) =>
      n.type === 'dataset' &&
      (n.data as PipelineDatasetNodeData | undefined)?.datasetId === sourceDatasetId,
  );
}

function pairToNodeData(pair: SplitPairRow): PipelineSplitNodeData {
  // Both rows share the SplitSpec — matched is canonical. Type-guard
  // it: legacy rows (or rows pre-migration) might still carry a
  // WidgetState[] or something else; only forward the value when it
  // looks like a SplitSpec object so downstream validators don't
  // crash on shape drift.
  const snap = pair.matched.widget_snapshot as unknown;
  const splitSpec =
    snap && typeof snap === 'object' && !Array.isArray(snap) && (snap as { kind?: string }).kind === 'split'
      ? (snap as PipelineSplitNodeData['widgetSnapshot'])
      : undefined;
  return {
    pairKey: pair.key,
    name: pair.name,
    status: pair.status,
    sourceDatasetId: pair.sourceDatasetId,
    matchedTransformPathId:   pair.matched.id,
    unmatchedTransformPathId: pair.unmatched.id,
    matchedOutputDatasetId:   pair.matched.output_dataset_id,
    unmatchedOutputDatasetId: pair.unmatched.output_dataset_id,
    matchedRowCount:   pair.matched.row_count ?? undefined,
    unmatchedRowCount: pair.unmatched.row_count ?? undefined,
    columnCount:       pair.columnCount ?? undefined,
    errorMessage:      pair.errorMessage ?? undefined,
    widgetSnapshot:    splitSpec,
  };
}

export const splitArtifact: ArtifactDescriptor<SplitPairRow> = {
  type: 'pipeline_split',

  async fetchAll(pipelineId) {
    const r = await fetch(
      `/api/pipelines/${pipelineId}/transform-paths`,
      { cache: 'no-store' },
    );
    if (!r.ok) return [];
    const j = (await r.json()) as { transformPaths?: TransformPathRow[] };
    return groupPairs(j.transformPaths ?? [], pipelineId);
  },

  // fetchOne accepts the synthetic pair key. Re-fetches the pipeline's
  // transform_paths list and rebuilds the matching pair — the
  // pipeline-wide endpoint is the canonical source for both branches
  // simultaneously, so a partial refresh (e.g. just one branch) would
  // be inconsistent.
  //
  // Key format is `${pipelineId}_${sourceDatasetId}`. Both are UUIDs
  // which contain `-` but never `_`, so a single underscore is an
  // unambiguous separator — we use indexOf rather than split('_', 2)
  // because the latter would silently truncate if a future id format
  // ever contained an embedded underscore.
  async fetchOne(key) {
    const sep = key.indexOf('_');
    if (sep < 0) return null;
    const pipelineId      = key.slice(0, sep);
    const sourceDatasetId = key.slice(sep + 1);
    if (!pipelineId || !sourceDatasetId) return null;
    const r = await fetch(
      `/api/pipelines/${pipelineId}/transform-paths`,
      { cache: 'no-store' },
    );
    if (!r.ok) return null;
    const j = (await r.json()) as { transformPaths?: TransformPathRow[] };
    const pairs = groupPairs(j.transformPaths ?? [], pipelineId);
    return pairs.find((p) => p.key === key) ?? null;
  },

  nodeId(row) {
    return `pipeline_split_${row.key}`;
  },

  toNode(row, ctx) {
    let position: { x: number; y: number };
    if (ctx.savedPosition) {
      // User-dragged position from a previous session — honour it
      // verbatim so the layout survives refresh.
      position = ctx.savedPosition;
    } else {
      const source = findSourceDatasetNode(ctx.nodes, row.sourceDatasetId);
      const anchor = source
        ? { x: source.position.x + HORIZONTAL_OFFSET, y: source.position.y }
        : FALLBACK_POSITION;
      position = findFreePosition(anchor, ctx.nodes);
    }
    return makeSplitNode(pairToNodeData(row), position);
  },

  toEdges(row, ctx) {
    const source = findSourceDatasetNode(ctx.nodes, row.sourceDatasetId);
    if (!source) return [];
    return [{
      id: `e_${source.id}_${ctx.nodeId}`,
      source: source.id,
      target: ctx.nodeId,
      targetHandle: 'in',
      type: 'pipelineEdge',
    }];
  },
};
