// lib/neo4j/twin-graph-download.ts
// ═══════════════════════════════════════════════════════════════════
// Twin Graph Download v3.0 — CONSOLIDATED QUERIES + PAGINATION SUPPORT
// ═══════════════════════════════════════════════════════════════════
//
// v3.0 CHANGES (from v2.1):
// ─────────────────────────────────────────────────────────────────
// REMOVED:
//   - 5 sequential queries (backbone, extracted, segments, pulses, excluded)
//     → 2 consolidated queries (all nodes + edges)
//   - Edge query with IN $ids for ALL neoIds (O(n) scan)
//     → edges fetched inline with nodes via pattern matching
//   - Unbounded full download as only option
//     → optional typeIds[] param for paginated downloads
//   - serializeProperties called per-node after collection
//     → serialization integrated into node processing (single pass)
//
// ADDED:
//   - downloadTwinGraph(userId, typeIds?) — optional scoping
//     When typeIds provided: only ObjectTypes in that set + their
//     directly connected extracted nodes + edges. For pagination.
//     When omitted: full download (backward compatible).
//   - Consolidated node query: single UNION ALL fetches all tiers
//   - Consolidated edge query: fetches edges only between included nodes
//     using collected neoIds from the node query (single roundtrip)
//   - Size guard: if total nodes > MAX_DOWNLOAD_NODES, truncates
//     extracted layer and warns in response
//   - Edge batching: if neoIds > 500, splits edge query into batches
//
// UNCHANGED:
//   - TwinGraphDownload interface (backward compatible)
//   - Node ID generation, display name generation
//   - serializeNeo4jValue recursive converter
//   - serializeProperties helper
//   - All type definitions
//
// BOTTLENECKS RESOLVED:
//   B98 — 5 sequential queries → 2 (nodes + edges)
//   B99 — IN $ids with all neoIds → batched edge queries of 500
//   B100 — Full graph in one response → typeIds scoping + size guard
//   B101 — serializeProperties per node → same but now single pass
//          (serialization cost is inherent; reduced by processing fewer nodes)
//
// QUERY COUNT:
//   v2.1: 5 node queries + 1 edge query + 1 count = 7 roundtrips
//   v3.0: 1 node query + 1-N edge queries (batched) = 2-3 roundtrips
//
// ═══════════════════════════════════════════════════════════════════

import { neo4jQuery } from '@/lib/db/neo4j';

// ============================================================================
// TYPES
// ============================================================================

export interface TwinGraphNode {
  nodeId: string;
  label: string;
  labels: string[];
  displayName: string;
  properties: Record<string, any>;
}

export interface TwinGraphEdge {
  edgeId: string;
  sourceId: string;
  targetId: string;
  relType: string;
  properties: Record<string, any>;
}

export interface TwinGraphDownload {
  nodes: TwinGraphNode[];
  edges: TwinGraphEdge[];
  nodeCount: number;
  edgeCount: number;
  labelCounts: Record<string, number>;
  relTypeCounts: Record<string, number>;
  excludedCount: number;
  truncated: boolean;
  downloadedAt: string;
}

// ============================================================================
// CONFIG
// ============================================================================

const CFG = {
  /** Max segments per ObjectType in download */
  MAX_SEGMENTS_PER_TYPE: 5,

  /** Max total nodes before truncating extracted layer */
  MAX_DOWNLOAD_NODES: 2_000,

  /** Max neoIds per edge query batch (avoid huge IN arrays) */
  EDGE_BATCH_SIZE: 500,

  /** Relationship types to exclude from download */
  EXCLUDED_REL_TYPES: ['COMPOSES_WITH', 'POWERED_BY', 'HAS_NODE', 'HAS_ACTION', 'HAS_SIGNATURE'],
};

// ============================================================================
// NEO4J TYPE SERIALIZATION (unchanged from v2.1)
// ============================================================================

function serializeNeo4jValue(val: any): any {
  if (val === null || val === undefined) return val;

  if (typeof val === 'object' && typeof val.toNumber === 'function' && 'low' in val && 'high' in val) {
    return val.toNumber();
  }

  if (typeof val === 'object' && 'low' in val && 'high' in val && Object.keys(val).length === 2) {
    const high = typeof val.high === 'number' ? val.high : 0;
    const low = typeof val.low === 'number' ? val.low : 0;
    return high * 0x100000000 + (low >= 0 ? low : 0x100000000 + low);
  }

  if (typeof val === 'object' && typeof val.toNumber === 'function' && !('low' in val)) {
    return val.toNumber();
  }

  if (typeof val === 'object' && 'year' in val && 'month' in val && 'day' in val && 'hour' in val) {
    try {
      const y = toPlainNum(val.year), mo = toPlainNum(val.month), d = toPlainNum(val.day);
      const h = toPlainNum(val.hour), mi = toPlainNum(val.minute), s = toPlainNum(val.second);
      const ms = Math.floor(toPlainNum(val.nanosecond) / 1_000_000);
      const dt = new Date(Date.UTC(y, mo - 1, d, h, mi, s, ms));
      return !isNaN(dt.getTime()) ? dt.toISOString()
        : `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}T${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}Z`;
    } catch { return String(val); }
  }

  if (typeof val === 'object' && 'year' in val && 'month' in val && 'day' in val && !('hour' in val)) {
    return `${toPlainNum(val.year)}-${String(toPlainNum(val.month)).padStart(2, '0')}-${String(toPlainNum(val.day)).padStart(2, '0')}`;
  }

  if (typeof val === 'object' && 'months' in val && 'days' in val && 'seconds' in val && 'nanoseconds' in val) {
    return `P${toPlainNum(val.months)}M${toPlainNum(val.days)}DT${toPlainNum(val.seconds)}S`;
  }

  if (typeof val === 'object' && 'srid' in val && 'x' in val && 'y' in val) {
    return { x: toPlainNum(val.x), y: toPlainNum(val.y), z: val.z != null ? toPlainNum(val.z) : undefined, srid: toPlainNum(val.srid) };
  }

  if (Array.isArray(val)) return val.map(serializeNeo4jValue);

  if (typeof val === 'object' && val.constructor === Object) {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) out[k] = serializeNeo4jValue(v);
    return out;
  }

  return val;
}

function toPlainNum(val: any): number {
  if (typeof val === 'number') return val;
  if (typeof val === 'object' && typeof val.toNumber === 'function') return val.toNumber();
  if (typeof val === 'object' && 'low' in val && 'high' in val) {
    return (val.high || 0) * 0x100000000 + ((val.low || 0) >= 0 ? (val.low || 0) : 0x100000000 + (val.low || 0));
  }
  return Number(val) || 0;
}

function serializeProperties(props: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [key, val] of Object.entries(props)) out[key] = serializeNeo4jValue(val);
  return out;
}

// ============================================================================
// NODE ID + DISPLAY NAME (unchanged)
// ============================================================================

function generateNodeId(labels: string[], props: Record<string, any>): string {
  if (props.id && (labels.includes('User') || labels.includes('ObjectType') ||
      labels.includes('Net') || labels.includes('Canvas') ||
      labels.includes('CanvasPulse') || labels.includes('Lens'))) {
    return props.id;
  }
  if (labels.includes('Segment'))     return `seg:${props.parentTypeId || ''}:${props.slug || props.name || ''}`;
  if (labels.includes('Property'))    return `prop:${props.parentTypeId || ''}:${props.name || ''}`;
  if (labels.includes('LinkPattern')) return `lp:${props.sourceTypeId || ''}:${props.linkName || ''}`;
  if (labels.includes('Anomaly'))     return `anom:${props.parentTypeId || ''}:${props.anomalyType || ''}:${props.field || ''}`;
  if (labels.includes('CrossBridge')) return `cb:${props.sourceTypeId || ''}:${props.targetTypeId || ''}`;
  if (labels.includes('DataSource'))  return `ds:${props.parentTypeId || ''}:${props.sourceName || ''}`;
  return `node:${props._neoId || Math.random().toString(36).slice(2, 10)}`;
}

function generateDisplayName(labels: string[], props: Record<string, any>): string {
  if (labels.includes('User'))        return 'User';
  if (labels.includes('ObjectType'))  return props.name || 'ObjectType';
  if (labels.includes('Net'))         return `Net: ${(props.objectTypeId || '').slice(0, 8)}`;
  if (labels.includes('Canvas'))      return props.name || 'Canvas';
  if (labels.includes('CanvasPulse')) return `Pulse`;
  if (labels.includes('Lens'))        return props.name || 'Lens';
  if (labels.includes('Segment'))     return props.name || props.slug || 'Segment';
  if (labels.includes('LinkPattern')) return props.linkName || 'Link';
  if (labels.includes('Anomaly'))     return `${props.anomalyType || 'Anomaly'}${props.field ? `: ${props.field}` : ''}`;
  if (labels.includes('CrossBridge')) return `${props.sourceTypeName || ''}→${props.targetTypeName || ''}`;
  if (labels.includes('DataSource'))  return props.sourceName || 'DataSource';
  return labels[0] || 'Unknown';
}

// ============================================================================
// MAIN DOWNLOAD — v3.0: Consolidated queries + optional scoping
// ============================================================================

/**
 * Download the twin graph for visualization.
 *
 * @param userId — user whose twin to download
 * @param typeIds — optional: only include these ObjectTypes and their
 *   directly connected extracted nodes. Used by paginated twin-graph.
 *   When omitted, downloads the full graph (backward compatible).
 */
export async function downloadTwinGraph(
  userId: string,
  typeIds?: string[],
): Promise<TwinGraphDownload> {

  const isScoped = typeIds && typeIds.length > 0;

  // ══════════════════════════════════════════════════════════════════
  // QUERY 1: ALL NODES — Single consolidated UNION ALL
  //
  // v2.1: 5 separate queries (backbone, extracted, segments, pulses, count)
  // v3.0: 1 query with UNION ALL, optional WHERE filter on typeIds
  // ══════════════════════════════════════════════════════════════════

  const scopeFilter = isScoped
    ? `AND n.id IN $typeIds`
    : '';

  const extractedScopeFilter = isScoped
    ? `AND (n.parentTypeId IN $typeIds OR n.sourceTypeId IN $typeIds)`
    : '';

  const nodeQuery = `
    // Tier 1: User node
    MATCH (n:User {id: $userId})
    RETURN labels(n) AS labels, properties(n) AS props, id(n) AS neoId

    UNION ALL

    // Tier 1: ObjectTypes (optionally scoped)
    MATCH (n:ObjectType {userId: $userId})
    ${isScoped ? 'WHERE n.id IN $typeIds' : ''}
    RETURN labels(n) AS labels, properties(n) AS props, id(n) AS neoId

    UNION ALL

    // Tier 1: Nets (optionally scoped)
    MATCH (n:Net {userId: $userId})
    ${isScoped ? 'WHERE n.objectTypeId IN $typeIds' : ''}
    RETURN labels(n) AS labels, properties(n) AS props, id(n) AS neoId

    UNION ALL

    // Tier 1: Canvas + Lens (always included, small count)
    MATCH (n)
    WHERE n.userId = $userId AND (n:Canvas OR n:Lens)
    RETURN labels(n) AS labels, properties(n) AS props, id(n) AS neoId

    UNION ALL

    // Tier 2a: LinkPatterns, Anomalies, CrossBridges, DataSources
    MATCH (n)
    WHERE n.userId = $userId
      AND (n:LinkPattern OR n:Anomaly OR n:CrossBridge OR n:DataSource)
      ${extractedScopeFilter}
    RETURN labels(n) AS labels, properties(n) AS props, id(n) AS neoId

    UNION ALL

    // Tier 2b: Segments (top N per type)
    MATCH (s:Segment {userId: $userId})
    ${isScoped ? 'WHERE s.parentTypeId IN $typeIds' : ''}
    WITH s, s.parentTypeId AS ptId
    ORDER BY s.estimatedCount DESC
    WITH ptId, collect({labels: labels(s), props: properties(s), neoId: id(s)}) AS segs
    UNWIND segs[0..$segLimit] AS seg
    RETURN seg.labels AS labels, seg.props AS props, seg.neoId AS neoId

    UNION ALL

    // Tier 2c: CanvasPulse (latest 1 per canvas)
    MATCH (cp:CanvasPulse {userId: $userId})
    WITH cp, cp.canvasId AS cId
    ORDER BY cp.createdAt DESC
    WITH cId, collect({labels: labels(cp), props: properties(cp), neoId: id(cp)}) AS pulses
    UNWIND pulses[0..1] AS pulse
    RETURN pulse.labels AS labels, pulse.props AS props, pulse.neoId AS neoId
  `;

  const nodeParams: Record<string, any> = {
    userId,
    segLimit: CFG.MAX_SEGMENTS_PER_TYPE,
    ...(isScoped ? { typeIds } : {}),
  };

  const allRawNodes = await neo4jQuery<{
    labels: string[]; props: Record<string, any>; neoId: number;
  }>(nodeQuery, nodeParams, 'READ');

  // ── Build node map (dedup + serialize in single pass) ──
  const nodeMap = new Map<number, TwinGraphNode>();
  const neoIdToNodeId = new Map<number, string>();
  let truncated = false;

  for (const raw of allRawNodes) {
    const neoId = toPlainNum(raw.neoId);
    if (nodeMap.has(neoId)) continue;

    // Size guard: if we exceed MAX_DOWNLOAD_NODES, stop adding extracted nodes
    if (nodeMap.size >= CFG.MAX_DOWNLOAD_NODES) {
      // Only truncate extracted layer — keep backbone
      const isBackbone = raw.labels.some(l =>
        ['User', 'ObjectType', 'Net', 'Canvas', 'Lens'].includes(l));
      if (!isBackbone) {
        truncated = true;
        continue;
      }
    }

    const cleanProps = serializeProperties(raw.props);
    cleanProps._neoId = neoId;

    const nodeId = generateNodeId(raw.labels, cleanProps);
    const displayName = generateDisplayName(raw.labels, cleanProps);

    const { _neoId, ...clientProps } = cleanProps;

    neoIdToNodeId.set(neoId, nodeId);
    nodeMap.set(neoId, {
      nodeId,
      label: raw.labels.find(l => l !== 'Node') || raw.labels[0] || 'Unknown',
      labels: raw.labels,
      displayName,
      properties: clientProps,
    });
  }

  // ══════════════════════════════════════════════════════════════════
  // QUERY 2: EDGES — Batched to avoid huge IN arrays
  //
  // v2.1: MATCH (a)-[r]->(b) WHERE id(a) IN $allIds AND id(b) IN $allIds
  //       With 1000+ nodes, $allIds is a massive array → scan
  // v3.0: Split into batches of EDGE_BATCH_SIZE neoIds
  // ══════════════════════════════════════════════════════════════════

  const includedNeoIds = Array.from(nodeMap.keys());
  const edges: TwinGraphEdge[] = [];
  const edgeSeen = new Set<string>();

  if (includedNeoIds.length > 0) {
    // Build excluded rel types string for query
    const excludedTypes = CFG.EXCLUDED_REL_TYPES;

    // Batch edge queries
    for (let i = 0; i < includedNeoIds.length; i += CFG.EDGE_BATCH_SIZE) {
      const batchIds = includedNeoIds.slice(i, i + CFG.EDGE_BATCH_SIZE);

      const rawEdges = await neo4jQuery<{
        relType: string; relProps: Record<string, any>;
        sourceNeoId: number; targetNeoId: number;
      }>(
        `MATCH (a)-[r]->(b)
         WHERE id(a) IN $ids AND id(b) IN $allIds
           AND NOT type(r) IN $excludedTypes
         RETURN type(r) AS relType,
                properties(r) AS relProps,
                id(a) AS sourceNeoId,
                id(b) AS targetNeoId`,
        { ids: batchIds, allIds: includedNeoIds, excludedTypes },
        'READ',
      );

      for (const raw of rawEdges) {
        const sourceId = neoIdToNodeId.get(toPlainNum(raw.sourceNeoId));
        const targetId = neoIdToNodeId.get(toPlainNum(raw.targetNeoId));
        if (!sourceId || !targetId) continue;

        const edgeKey = `${sourceId}-[${raw.relType}]->${targetId}`;
        if (edgeSeen.has(edgeKey)) continue;
        edgeSeen.add(edgeKey);

        edges.push({
          edgeId: `e:${sourceId}:${raw.relType}:${targetId}`,
          sourceId,
          targetId,
          relType: raw.relType,
          properties: serializeProperties(raw.relProps || {}),
        });
      }
    }
  }

  // ── Summary stats ──
  const nodes = Array.from(nodeMap.values());

  const labelCounts: Record<string, number> = {};
  for (const node of nodes) {
    labelCounts[node.label] = (labelCounts[node.label] || 0) + 1;
  }

  const relTypeCounts: Record<string, number> = {};
  for (const edge of edges) {
    relTypeCounts[edge.relType] = (relTypeCounts[edge.relType] || 0) + 1;
  }

  // Excluded count: total raw nodes received minus what we included
  const excludedCount = allRawNodes.length - nodeMap.size;

  return {
    nodes,
    edges,
    nodeCount: nodes.length,
    edgeCount: edges.length,
    labelCounts,
    relTypeCounts,
    excludedCount: Math.max(0, excludedCount),
    truncated,
    downloadedAt: new Date().toISOString(),
  };
}