// lib/neo4j/twin-graph-download.ts
// ═══════════════════════════════════════════════════════════════════
// Twin Graph Download v4.0 — REAL TWIN: Instances + Links
// ═══════════════════════════════════════════════════════════════════
//
// v4.0 CHANGES (from v3.0):
// ─────────────────────────────────────────────────────────────────
// ADDED:
//   - includeInstances option: when true, downloads :Object nodes
//     and [:LINKED_TO] / [:INSTANCE_OF] edges alongside the schema graph.
//   - Tier 3 in node UNION ALL: :Object nodes, optionally scoped by typeIds.
//     Limited to MAX_INSTANCES_PER_TYPE per ObjectType to avoid
//     downloading 50K nodes for visualization.
//   - Edge query includes LINKED_TO and INSTANCE_OF rel types.
//   - generateNodeId / generateDisplayName extended for :Object label.
//   - TwinGraphDownload now includes instanceNodeCount in response.
//   - Options interface: TwinGraphOptions { typeIds?, includeInstances? }
//
// UNCHANGED:
//   - Tiers 1-2 (ObjectType, Net, Canvas, Lens, extracted nodes)
//   - Consolidation strategy (UNION ALL + batched edges)
//   - Size guard, serialization, ID generation for all other labels
//   - Edge batching, EXCLUDED_REL_TYPES
//   - Backward compatible: omitting includeInstances = v3.0 behavior
//
// v3.0 (retained): Consolidated queries, pagination support, size guard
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
  /** v4.0: How many of nodeCount are :Object instance nodes */
  instanceNodeCount: number;
  labelCounts: Record<string, number>;
  relTypeCounts: Record<string, number>;
  excludedCount: number;
  truncated: boolean;
  downloadedAt: string;
}

/** v4.0: Options for downloadTwinGraph */
export interface TwinGraphOptions {
  /** Scope to specific ObjectType IDs (for pagination) */
  typeIds?: string[];
  /** Include :Object instance nodes and LINKED_TO edges */
  includeInstances?: boolean;
}

// ============================================================================
// CONFIG
// ============================================================================

const CFG = {
  /** Max segments per ObjectType in download */
  MAX_SEGMENTS_PER_TYPE: 5,

  /** Max total nodes before truncating extracted layer */
  MAX_DOWNLOAD_NODES: 2_000,

  /** Max neoIds per edge query batch */
  EDGE_BATCH_SIZE: 500,

  /** v4.0: Max :Object instances per ObjectType in download.
   *  Prevents downloading 50K contacts for a graph visualization.
   *  Top instances by degree are prioritized. */
  MAX_INSTANCES_PER_TYPE: 50,

  /** v4.0: Absolute max instance nodes in a single download */
  MAX_TOTAL_INSTANCES: 500,

  /** Relationship types to exclude from download */
  EXCLUDED_REL_TYPES: ['COMPOSES_WITH', 'POWERED_BY', 'HAS_NODE', 'HAS_ACTION', 'HAS_SIGNATURE'],
};

// ============================================================================
// NEO4J TYPE SERIALIZATION (unchanged from v3.0)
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
// NODE ID + DISPLAY NAME — v4.0: Extended for :Object
// ============================================================================

function generateNodeId(labels: string[], props: Record<string, any>): string {
  if (props.id && (labels.includes('User') || labels.includes('ObjectType') ||
      labels.includes('Net') || labels.includes('Canvas') ||
      labels.includes('CanvasPulse') || labels.includes('Lens'))) {
    return props.id;
  }
  // v4.0: Object instances use their Supabase UUID
  if (labels.includes('Object') && props.id)   return `obj:${props.id}`;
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
  if (labels.includes('Object'))      return props.name || 'Instance';  // v4.0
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
// MAIN DOWNLOAD — v4.0: +includeInstances
// ============================================================================

/**
 * Download the twin graph for visualization.
 *
 * @param userId — user whose twin to download
 * @param typeIdsOrOptions — backward compatible:
 *   - string[] → typeIds only (v3.0 compat)
 *   - TwinGraphOptions → full options (v4.0)
 *   - undefined → full download
 */
export async function downloadTwinGraph(
  userId: string,
  typeIdsOrOptions?: string[] | TwinGraphOptions,
): Promise<TwinGraphDownload> {

  // ── Parse options (backward compatible) ──
  let typeIds: string[] | undefined;
  let includeInstances = false;

  if (Array.isArray(typeIdsOrOptions)) {
    typeIds = typeIdsOrOptions;
  } else if (typeIdsOrOptions && typeof typeIdsOrOptions === 'object') {
    typeIds = typeIdsOrOptions.typeIds;
    includeInstances = typeIdsOrOptions.includeInstances ?? false;
  }

  const isScoped = typeIds && typeIds.length > 0;

  const extractedScopeFilter = isScoped
    ? `AND (n.parentTypeId IN $typeIds OR n.sourceTypeId IN $typeIds)`
    : '';

  // ══════════════════════════════════════════════════════════════════
  // QUERY 1: ALL NODES — Tiers 1-2 + optional Tier 3 (instances)
  // ══════════════════════════════════════════════════════════════════

  let nodeQuery = `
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

  // ── v4.0: Tier 3 — Object instances (optional) ──
  if (includeInstances) {
    nodeQuery += `

    UNION ALL

    // Tier 3: Object instances (top N per type by degree, capped globally)
    MATCH (o:Object {userId: $userId})
    ${isScoped ? 'WHERE o.objectTypeId IN $typeIds' : ''}
    WITH o, o.objectTypeId AS otId
    ORDER BY COALESCE(o.degree, 0) DESC
    WITH otId, collect({labels: labels(o), props: properties(o), neoId: id(o)}) AS instances
    UNWIND instances[0..$instanceLimit] AS inst
    RETURN inst.labels AS labels, inst.props AS props, inst.neoId AS neoId
    `;
  }

  const nodeParams: Record<string, any> = {
    userId,
    segLimit: CFG.MAX_SEGMENTS_PER_TYPE,
    instanceLimit: CFG.MAX_INSTANCES_PER_TYPE,
    ...(isScoped ? { typeIds } : {}),
  };

  const allRawNodes = await neo4jQuery<{
    labels: string[]; props: Record<string, any>; neoId: number;
  }>(nodeQuery, nodeParams, 'READ');

  // ── Build node map (dedup + serialize in single pass) ──
  const nodeMap = new Map<number, TwinGraphNode>();
  const neoIdToNodeId = new Map<number, string>();
  let truncated = false;
  let instanceNodeCount = 0;
  let instanceNodesSeen = 0;

  for (const raw of allRawNodes) {
    const neoId = toPlainNum(raw.neoId);
    if (nodeMap.has(neoId)) continue;

    const isInstance = raw.labels.includes('Object');

    // v4.0: Global instance cap
    if (isInstance) {
      instanceNodesSeen++;
      if (instanceNodesSeen > CFG.MAX_TOTAL_INSTANCES) {
        truncated = true;
        continue;
      }
    }

    // Size guard: if we exceed MAX_DOWNLOAD_NODES, stop adding extracted nodes
    if (nodeMap.size >= CFG.MAX_DOWNLOAD_NODES) {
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

    // v4.0: Object nodes — parse propertiesJson into real properties,
    // remove internal Neo4j metadata that users don't need to see
    if (isInstance) {
      // Parse the real object properties from the JSON string
      if (clientProps.propertiesJson) {
        try {
          const realProps = typeof clientProps.propertiesJson === 'string'
            ? JSON.parse(clientProps.propertiesJson)
            : clientProps.propertiesJson;
          if (realProps && typeof realProps === 'object') {
            // Merge real properties into the node, prefixed for clarity
            for (const [k, v] of Object.entries(realProps)) {
              if (v !== null && v !== undefined && v !== '') {
                clientProps[k] = v;
              }
            }
          }
        } catch { /* malformed JSON — skip */ }
      }
      // Remove internal graph metadata — users want to see their data, not ours
      // Keep objectTypeId — needed by the frontend to inherit ObjectType color
      delete clientProps.propertiesJson;
      delete clientProps.syncGen;
      delete clientProps.userId;
      delete clientProps.lastSyncAt;
      delete clientProps.createdAt;
      instanceNodeCount++;
    }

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
  // QUERY 2: EDGES — Batched, v4.0: +LINKED_TO, +INSTANCE_OF
  // ══════════════════════════════════════════════════════════════════

  const includedNeoIds = Array.from(nodeMap.keys());
  const edges: TwinGraphEdge[] = [];
  const edgeSeen = new Set<string>();

  if (includedNeoIds.length > 0) {
    const excludedTypes = CFG.EXCLUDED_REL_TYPES;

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

  const excludedCount = allRawNodes.length - nodeMap.size;

  return {
    nodes,
    edges,
    nodeCount: nodes.length,
    edgeCount: edges.length,
    instanceNodeCount,
    labelCounts,
    relTypeCounts,
    excludedCount: Math.max(0, excludedCount),
    truncated,
    downloadedAt: new Date().toISOString(),
  };
}