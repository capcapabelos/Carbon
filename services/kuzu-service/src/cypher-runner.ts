// services/kuzu-service/src/cypher-runner.ts
// ═══════════════════════════════════════════════════════════════════
// Executes a Cypher query against a Kuzu Connection and parses the
// raw result into the unified KuzuResult { nodes, edges, raw } shape
// expected by the frontend canvas.
// ═══════════════════════════════════════════════════════════════════

import type { Connection, NodeValue, RelValue, QueryResult as KuzuQueryResult } from 'kuzu';
import type { KuzuEdge, KuzuNode, KuzuResult } from './types';

interface NodeIdRef {
  table: number;
  offset: number;
}

/** Picks a human-readable display string from a node's data properties. */
function buildDisplay(props: Record<string, unknown>, fallback: string): string {
  return String(
    props.name ??
    props.nombre ??
    props.title ??
    props.display_name ??
    Object.values(props)[0] ??
    fallback,
  );
}

/** Resolves a RelValue endpoint reference back to the node id of the row
 *  that produced it. Required because Kuzu returns _src/_dst as internal
 *  (table, offset) pairs, not as the stable _node_id we assigned at hydration. */
function findNodeId(raw: Record<string, unknown>[], ref: NodeIdRef): string {
  for (const row of raw) {
    for (const val of Object.values(row)) {
      if (!val || typeof val !== 'object') continue;
      if (!('_id' in val) || !('_label' in val) || '_src' in val) continue;
      const n = val as NodeValue;
      if (n._id?.table === ref.table && n._id?.offset === ref.offset) {
        return String((n as unknown as { _node_id?: string })._node_id ?? `${n._label}:${n._id.offset}`);
      }
    }
  }
  return `unknown:${ref.table}:${ref.offset}`;
}

/** Walks a Kuzu result set and collects unique nodes + edges. */
function parseResultRows(raw: Record<string, unknown>[]): { nodes: KuzuNode[]; edges: KuzuEdge[] } {
  const nodes = new Map<string, KuzuNode>();
  const edges = new Map<string, KuzuEdge>();

  for (const row of raw) {
    for (const val of Object.values(row)) {
      if (!val || typeof val !== 'object') continue;
      if (!('_label' in val) || !('_id' in val)) continue;

      // Edge: has _src + _dst
      if ('_src' in val && '_dst' in val) {
        const r = val as RelValue;
        if (!r._label || !r._src || !r._dst) continue;
        const id = `${r._label}|${r._src.table}:${r._src.offset}|${r._dst.table}:${r._dst.offset}`;
        if (edges.has(id)) continue;
        edges.set(id, {
          id,
          label: r._label,
          sourceId: findNodeId(raw, r._src),
          targetId: findNodeId(raw, r._dst),
        });
        continue;
      }

      // Node
      const n = val as NodeValue;
      const stableId = String((n as unknown as { _node_id?: string })._node_id ?? `${n._label}:${n._id?.offset}`);
      if (nodes.has(stableId)) continue;

      const props: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(n)) {
        if (!k.startsWith('_')) props[k] = v;
      }

      nodes.set(stableId, {
        id: stableId,
        label: n._label ?? '',
        properties: props,
        display: buildDisplay(props, stableId),
      });
    }
  }

  return { nodes: [...nodes.values()], edges: [...edges.values()] };
}

/** Runs a Cypher query and returns the unified result shape. */
export async function runCypher(conn: Connection, cypher: string): Promise<KuzuResult> {
  const result = (await conn.query(cypher)) as KuzuQueryResult;
  let raw: Record<string, unknown>[];
  try {
    raw = await result.getAll();
  } finally {
    result.close();
  }

  const { nodes, edges } = parseResultRows(raw);
  return { nodes, edges, raw };
}
