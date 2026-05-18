'use client';

import { useCallback, useEffect, useRef } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { Node as FlowNode, Edge as FlowEdge } from 'reactflow';
import type { ArtifactDescriptor } from './registry';

export interface ArtifactSync<TRow> {
  /** Idempotent merge of an artifact row into the canvas. Inserts a
   *  new node if absent, refreshes `data` (preserving position + any
   *  ReactFlow-managed flags) if present. Adds any missing edges the
   *  descriptor declares; never removes existing edges. */
  upsert(row: TRow): void;
}

/** Wires an artifact descriptor to canvas state.
 *
 *  Hydration strategy:
 *    - If the caller passes `initialRows` (rows pre-fetched alongside
 *      the pipeline payload by the list endpoint), the hook treats
 *      them as the source of truth on mount and SKIPS the async
 *      `fetchAll`. The caller is expected to have already rendered
 *      these rows inline via `descriptor.toNode/toEdges` in their
 *      initial `useNodesState`/`useEdgesState` seed — so artifacts
 *      appear on first paint, same UX as `spec.nodes` entries.
 *    - Otherwise the hook falls back to async `fetchAll` on mount.
 *
 *  Returns: `{ upsert }` for imperative use (post-Apply refresh,
 *  ad-hoc artifact creation, etc).
 *
 *  Compose one call per artifact type — adding new types plugs in
 *  without modifying this file. */
export function useArtifactSync<TRow>(
  descriptor: ArtifactDescriptor<TRow>,
  pipelineId: string,
  nodesRef: MutableRefObject<FlowNode[]>,
  setNodes: Dispatch<SetStateAction<FlowNode[]>>,
  setEdges: Dispatch<SetStateAction<FlowEdge[]>>,
  options?: { initialRows?: TRow[] | null },
): ArtifactSync<TRow> {
  // Captured once on mount: whether the caller pre-hydrated. We don't
  // want this to flip mid-session — once we've decided to skip
  // fetchAll for a given mount, we honour that decision regardless of
  // re-renders that might pass a different option shape.
  const hasInitialRowsRef = useRef(
    Array.isArray(options?.initialRows) && options!.initialRows!.length > 0,
  );
  const upsert = useCallback((row: TRow) => {
    const nodeId = descriptor.nodeId(row);
    const ctx = { nodes: nodesRef.current ?? [], nodeId };
    const fresh = descriptor.toNode(row, ctx);
    const newEdges = descriptor.toEdges(row, ctx);
    // Legacy aliases the descriptor used to emit for the same row.
    // Any node/edge referencing them is collapsed into the canonical
    // entry (preserving position) so an id-format migration doesn't
    // leak duplicates.
    const legacyIds = new Set(
      (descriptor.legacyNodeIds?.(row) ?? []).filter((id) => id !== nodeId),
    );

    setNodes((prev) => {
      // Defensive dedup: collapse every prior entry for this nodeId
      // AND for any legacy alias into one fresh node. Returns exactly
      // one node for the row regardless of how many were present.
      const matches: typeof prev = [];
      const others: typeof prev = [];
      for (const n of prev) {
        if (n.id === nodeId || legacyIds.has(n.id)) {
          matches.push(n);
        } else {
          others.push(n);
        }
      }
      if (matches.length === 0) {
        return [...others, fresh];
      }
      // Preserve position from the first prior entry — a user-moved
      // legacy node survives the migration to the canonical id.
      const merged = {
        ...matches[0],
        id: nodeId,
        type: fresh.type,
        data: fresh.data,
      };
      return [...others, merged];
    });

    setEdges((prev) => {
      // Drop edges that reference a legacy alias of this artifact, then
      // merge the fresh edges (de-dup by edge id).
      const filtered = legacyIds.size > 0
        ? prev.filter((e) =>
            !legacyIds.has(e.source as string) && !legacyIds.has(e.target as string)
          )
        : prev;
      if (newEdges.length === 0) {
        return filtered.length !== prev.length ? filtered : prev;
      }
      const seen = new Set(filtered.map((e) => e.id));
      let mutated = filtered.length !== prev.length;
      const out = [...filtered];
      for (const e of newEdges) {
        if (seen.has(e.id)) continue;
        out.push(e);
        mutated = true;
      }
      return mutated ? out : prev;
    });
  }, [descriptor, nodesRef, setNodes, setEdges]);

  useEffect(() => {
    // Caller pre-hydrated → no mount fetch. The inline-rendered nodes
    // ARE the initial state; `upsert` covers subsequent updates
    // (post-Apply refresh, new artifact creation).
    if (hasInitialRowsRef.current) return;

    let cancelled = false;
    (async () => {
      try {
        const rows = await descriptor.fetchAll(pipelineId);
        if (cancelled) return;
        for (const row of rows) upsert(row);
      } catch (err) {
        console.warn(`[Artifact:${descriptor.type}] hydrate failed:`, err);
      }
    })();
    return () => { cancelled = true; };
  }, [descriptor, pipelineId, upsert]);

  return { upsert };
}
