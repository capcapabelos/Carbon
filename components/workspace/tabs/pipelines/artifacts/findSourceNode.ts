// components/workspace/tabs/pipelines/artifacts/findSourceNode.ts
// ═══════════════════════════════════════════════════════════════════
// Shared upstream-node lookup for artifact descriptors + spawn paths.
//
// A `transform_paths` row identifies its source via `source_dataset_id`
// — a UUID that may correspond to:
//   • a raw `dataset` node                    (data.datasetId)
//   • a `transform_path` artifact's output    (data.outputDatasetId)
//   • a `pipeline_join` artifact's output     (data.outputDatasetId)
//   • a `pipeline_split` matched branch       (data.matchedOutputDatasetId)
//   • a `pipeline_split` unmatched branch     (data.unmatchedOutputDatasetId)
//
// Resolving which node CURRENTLY produces that id is the difference
// between "the new artifact wires up to the right of its upstream"
// and "lands at the fallback position disconnected". The old helper
// only matched raw datasets, so any chain off another artifact broke
// silently — this generalised version fixes that.
//
// For splits, the function also returns `sourceHandle` so the edge
// can specify WHICH branch port it leaves from ('matched' vs
// 'unmatched'). Single-output nodes pass `undefined`.
// ═══════════════════════════════════════════════════════════════════

import type { Node as FlowNode } from 'reactflow';
import type { PipelineDatasetNodeData } from '../PipelineDatasetNode';
import type { PipelineTransformPathNodeData } from '../PipelineTransformPathNode';
import type { PipelineJoinNodeData } from '../PipelineJoinNode';
import type { PipelineSplitNodeData } from '../PipelineSplitNode';
import type { PipelineModelNodeData } from '../PipelineModelNode';
import type { PipelineMediaSetNodeData } from '../PipelineMediaSetNode';

export interface SourceMatch {
  node: FlowNode;
  /** ReactFlow `sourceHandle` id when the matched node exposes
   *  multiple source ports. Only `pipeline_split` returns a value
   *  ('matched' | 'unmatched'); dataset / transform_path / join
   *  expose a single anonymous source handle and pass undefined. */
  sourceHandle?: 'matched' | 'unmatched';
}

/** Resolve the canvas node that currently produces `datasetId`.
 *  Falls back to undefined when no node owns the id yet — callers
 *  use FALLBACK_POSITION + empty edge list in that case (typically
 *  during a brief window where the upstream artifact hasn't been
 *  applied yet, or the dataset is referenced from outside the
 *  current pipeline view). */
export function findSourceNode(nodes: FlowNode[], datasetId: string): SourceMatch | undefined {
  for (const n of nodes) {
    if (n.type === 'dataset') {
      const d = n.data as PipelineDatasetNodeData | undefined;
      if (d?.datasetId === datasetId) return { node: n };
    } else if (n.type === 'transform_path') {
      const d = n.data as PipelineTransformPathNodeData | undefined;
      if (d?.outputDatasetId === datasetId) return { node: n };
    } else if (n.type === 'pipeline_join') {
      const d = n.data as PipelineJoinNodeData | undefined;
      if (d?.outputDatasetId === datasetId) return { node: n };
    } else if (n.type === 'pipeline_split') {
      const d = n.data as PipelineSplitNodeData | undefined;
      if (d?.matchedOutputDatasetId   === datasetId) return { node: n, sourceHandle: 'matched' };
      if (d?.unmatchedOutputDatasetId === datasetId) return { node: n, sourceHandle: 'unmatched' };
    } else if (n.type === 'model') {
      // A model artifact "produces" its predictions dataset once deployed;
      // downstream ops chained off the model's island wire back to it.
      const d = n.data as PipelineModelNodeData | undefined;
      if (d?.producedDatasetId === datasetId) return { node: n };
    } else if (n.type === 'media_set') {
      // A media set is a leaf upstream source like a dataset — its output is
      // the uploaded media set under producedDatasetId (a fixed 4-col schema).
      const d = n.data as PipelineMediaSetNodeData | undefined;
      if (d?.producedDatasetId === datasetId) return { node: n };
    }
  }
  return undefined;
}
