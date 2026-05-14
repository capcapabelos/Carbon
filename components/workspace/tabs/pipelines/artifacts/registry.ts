// Artifact registry — base contract for first-class canvas artifacts.
//
// An "artifact" is a pipeline-scoped domain object that lives on the
// canvas alongside dataset/source nodes. transform_paths is the first;
// future candidates: pipeline_run snapshots, ml_model artifacts,
// dashboard_panel pins. Each artifact type provides a descriptor that
// declares how to fetch its rows, how to render them as ReactFlow
// nodes, and which edges they own.
//
// The descriptor is consumed by `useArtifactSync`, which handles
// mount-time hydration and post-action upsert idempotently. Adding a
// new artifact type means writing one descriptor + registering its
// node component in NODE_TYPES — no surgery on canvas internals.

import type { Node as FlowNode, Edge as FlowEdge } from 'reactflow';

export interface ArtifactDescriptor<TRow> {
  /** Unique type id. Should match the ReactFlow node `type` registered
   *  in NODE_TYPES — the hook does not enforce this, but logs and
   *  diagnostics use it as the index key. */
  readonly type: string;

  /** Fetch every artifact owned by a pipeline. Used on canvas mount
   *  to hydrate persisted rows. Failure is non-fatal — the hook logs
   *  and keeps the canvas usable without these artifacts. */
  fetchAll(pipelineId: string): Promise<TRow[]>;

  /** Fetch a single artifact by id. Used post-Apply (or any imperative
   *  refresh) to pull the latest server state into the canvas. */
  fetchOne(id: string): Promise<TRow | null>;

  /** Stable ReactFlow node id derived from the row. Same row → same
   *  id forever; this is the dedup key for upsert. */
  nodeId(row: TRow): string;

  /** Optional. Earlier id formats this descriptor used to emit for
   *  the same logical row. The hook treats any node carrying one of
   *  these ids as a stale alias of the current `nodeId(row)` and
   *  collapses them on upsert — preserving position so a user-moved
   *  node survives a format migration without becoming a duplicate.
   *  Return `[]` (or omit) when the id format has never changed. */
  legacyNodeIds?(row: TRow): string[];

  /** Build a fresh ReactFlow node from a row. The descriptor owns
   *  initial positioning (typically anchored relative to a parent
   *  node looked up via `ctx.nodes`). On re-upsert, the existing
   *  node's position is preserved by the hook — only `data` is
   *  refreshed. */
  toNode(row: TRow, ctx: ArtifactContext): FlowNode;

  /** Derive the edges this artifact owns. The hook merges them into
   *  canvas edges (de-dup by id) — it never removes existing edges,
   *  so descriptors that conditionally drop edges should be aware
   *  that callers must clear them out explicitly. */
  toEdges(row: TRow, ctx: ArtifactContext): FlowEdge[];
}

export interface ArtifactContext {
  /** Snapshot of the current canvas nodes at the moment of upsert.
   *  Descriptors use this to look up upstream nodes (e.g. a transform
   *  path looks up its source dataset to anchor position + edge). */
  nodes: FlowNode[];
  /** The descriptor's own node id for the row being upserted —
   *  precomputed by the hook so descriptors don't have to recompute
   *  it inside `toEdges`. */
  nodeId: string;
  /** Optional persisted position from a previous session (lifted out
   *  of `spec.nodes` for this artifact id). When present, the
   *  descriptor MUST honour it verbatim instead of recomputing an
   *  anchor — this is what makes a user-dragged artifact stay put
   *  across a page refresh. Falls back to the descriptor's anchor +
   *  collision-aware placement when undefined (first time the
   *  artifact appears on the canvas). */
  savedPosition?: { x: number; y: number };
}
