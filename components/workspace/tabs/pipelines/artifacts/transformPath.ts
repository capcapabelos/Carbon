import type { Node as FlowNode } from 'reactflow';
import type { ArtifactDescriptor } from './registry';
import type { PipelineDatasetNodeData } from '../PipelineDatasetNode';
import { makeTransformPathNode, type TransformPathStatus } from '../PipelineTransformPathNode';
import { makeJoinNode } from '../PipelineJoinNode';
import { findFreePosition } from '../layoutHelpers';
import type { WidgetState } from '@/lib/pipelines/transformSpecs';
import type { JoinSpec } from '@/lib/pipelines/joinSpec';
import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';

export interface TransformPathRow {
  id: string;
  name: string;
  status: TransformPathStatus;
  column_count: number | null;
  row_count: number | null;
  error_message: string | null;
  source_dataset_id: string;
  /** When non-null, this row is a JOIN — widget_snapshot carries a
   *  JoinSpec instead of a WidgetState[], and the node renders via
   *  `makeJoinNode` rather than `makeTransformPathNode`. */
  source_dataset_right: string | null;
  /** When non-null, this row is one branch of a SPLIT pair — it's
   *  handled by `splitArtifact`, not this descriptor. The fetch
   *  filter skips these so the transformPath flow never sees them. */
  output_branch?: 'matched' | 'unmatched' | null;
  output_dataset_id: string | null;
  widget_snapshot: WidgetState[] | JoinSpec;
  output_schema: SchemaColumn[] | null;
  applied_at: string | null;
  updated_at: string | null;
}

const HORIZONTAL_OFFSET = 320;
const FALLBACK_POSITION = { x: 600, y: 200 };

const isJoinRow = (row: TransformPathRow): boolean =>
  row.source_dataset_right !== null && row.source_dataset_right !== undefined;

/** Rows that participate in a Split pair carry a non-null
 *  `output_branch` and are handled by `splitArtifact` (pair-grouped).
 *  This filter keeps them out of the per-row transformPath pipeline. */
const isSplitRow = (row: TransformPathRow): boolean =>
  row.output_branch !== null && row.output_branch !== undefined;

export const transformPathArtifact: ArtifactDescriptor<TransformPathRow> = {
  type: 'transform_path',

  async fetchAll(pipelineId) {
    const r = await fetch(
      `/api/pipelines/${pipelineId}/transform-paths`,
      { cache: 'no-store' },
    );
    if (!r.ok) return [];
    const j = (await r.json()) as { transformPaths?: TransformPathRow[] };
    return (j.transformPaths ?? []).filter((row) => !isSplitRow(row));
  },

  async fetchOne(id) {
    const r = await fetch(`/api/transform-paths/${id}`, { cache: 'no-store' });
    if (!r.ok) return null;
    const j = (await r.json()) as { transformPath?: TransformPathRow };
    const row = j.transformPath ?? null;
    // Defensive: a hand-crafted call against a Split row should not
    // surface as a stray transform_path node — splitArtifact owns it.
    if (row && isSplitRow(row)) return null;
    return row;
  },

  // Stable node id discriminates the two artifact shapes. The prefix
  // also tells the canvas which NODE_TYPES entry to render — joins
  // come back as `pipeline_join_<id>` and pick up `PipelineJoinNode`.
  nodeId(row) {
    return isJoinRow(row)
      ? `pipeline_join_${row.id}`
      : `transform_path_${row.id}`;
  },

  // Before joins got their own node type, they were emitted as plain
  // transform_paths. `useArtifactSync` reads this list and collapses
  // any leftover node carrying the legacy id into the canonical join
  // entry, preserving the user's manual positioning across the
  // migration. Regular transforms have no legacy aliases — their
  // format never changed — so the list is empty for them.
  legacyNodeIds(row) {
    return isJoinRow(row)
      ? [`transform_path_${row.id}`]
      : [];
  },

  toNode(row, ctx) {
    if (isJoinRow(row)) {
      // savedPosition wins outright: a user-dragged node must land
      // exactly where they left it across refresh. Only when nothing
      // is persisted do we anchor relative to the two sources.
      let joinPos: { x: number; y: number };
      if (ctx.savedPosition) {
        joinPos = ctx.savedPosition;
      } else {
        const left  = findSourceDatasetNode(ctx.nodes, row.source_dataset_id);
        const right = findSourceDatasetNode(ctx.nodes, row.source_dataset_right!);
        const anchorY = left && right
          ? (left.position.y + right.position.y) / 2
          : (left?.position.y ?? right?.position.y ?? FALLBACK_POSITION.y);
        const anchorX = left
          ? left.position.x + HORIZONTAL_OFFSET
          : right
            ? right.position.x + HORIZONTAL_OFFSET
            : FALLBACK_POSITION.x;
        joinPos = findFreePosition({ x: anchorX, y: anchorY }, ctx.nodes);
      }
      return makeJoinNode(
        {
          id: row.id,
          name: row.name,
          status: row.status,
          column_count: row.column_count,
          row_count: row.row_count,
          error_message: row.error_message,
          source_dataset_id: row.source_dataset_id,
          source_dataset_right: row.source_dataset_right!,
          output_dataset_id: row.output_dataset_id,
        },
        joinPos,
      );
    }

    let position: { x: number; y: number };
    if (ctx.savedPosition) {
      position = ctx.savedPosition;
    } else {
      const source = findSourceDatasetNode(ctx.nodes, row.source_dataset_id);
      const anchor = source
        ? { x: source.position.x + HORIZONTAL_OFFSET, y: source.position.y }
        : FALLBACK_POSITION;
      position = findFreePosition(anchor, ctx.nodes);
    }
    return makeTransformPathNode(row, position);
  },

  toEdges(row, ctx) {
    if (isJoinRow(row)) {
      const edges: { id: string; source: string; target: string; targetHandle: string; type: string }[] = [];
      const leftSrc  = findSourceDatasetNode(ctx.nodes, row.source_dataset_id);
      const rightSrc = findSourceDatasetNode(ctx.nodes, row.source_dataset_right!);
      if (leftSrc) {
        edges.push({
          id: `e_${leftSrc.id}_${ctx.nodeId}_left`,
          source: leftSrc.id,
          target: ctx.nodeId,
          targetHandle: 'left',
          type: 'pipelineEdge',
        });
      }
      if (rightSrc) {
        edges.push({
          id: `e_${rightSrc.id}_${ctx.nodeId}_right`,
          source: rightSrc.id,
          target: ctx.nodeId,
          targetHandle: 'right',
          type: 'pipelineEdge',
        });
      }
      return edges;
    }

    const source = findSourceDatasetNode(ctx.nodes, row.source_dataset_id);
    if (!source) return [];
    return [{
      id: `e_${source.id}_${ctx.nodeId}`,
      source: source.id,
      target: ctx.nodeId,
      type: 'pipelineEdge',
    }];
  },
};

function findSourceDatasetNode(nodes: FlowNode[], sourceDatasetId: string) {
  return nodes.find(
    (n) =>
      n.type === 'dataset' &&
      (n.data as PipelineDatasetNodeData | undefined)?.datasetId === sourceDatasetId,
  );
}
