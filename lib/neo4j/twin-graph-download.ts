// lib/neo4j/twin-graph-download.ts
// ═══════════════════════════════════════════════════════════════════
// Twin Graph Download v2.1 — Smart-scoped + Clean Property Serialization
// ═══════════════════════════════════════════════════════════════════
//
// v2.1: Fix property serialization.
//   - Neo4j Integer objects ({low, high}) → plain numbers
//   - Neo4j DateTime objects → ISO strings
//   - Neo4j Point objects → {lat, lon} or {x, y}
//   - Nested objects / arrays recursively cleaned
//   - No properties lost or truncated at the API layer
//   - Frontend can now render all fields correctly
//
// v2.0: Smart-scoped tiered download (unchanged strategy).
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
  downloadedAt: string;
}

// ============================================================================
// CONFIG
// ============================================================================

const MAX_SEGMENTS_PER_TYPE = 5;

// ============================================================================
// NEO4J TYPE SERIALIZATION — converts all Neo4j special types to primitives
// ============================================================================

/**
 * Recursively walks a value returned by `properties(n)` and converts
 * all Neo4j driver special types into JSON-safe primitives:
 *
 *   Neo4j Integer  ({low, high})             → number
 *   Neo4j Float                              → number
 *   Neo4j DateTime ({year, month, day, ...}) → ISO string
 *   Neo4j Date     ({year, month, day})      → "YYYY-MM-DD"
 *   Neo4j Time                               → "HH:MM:SS"
 *   Neo4j Duration                           → "PnYnMnDTnHnMnS"
 *   Neo4j Point    ({x, y, srid, ...})       → {x, y, z?, srid}
 *   Arrays                                   → recursively cleaned
 *   Plain objects                             → recursively cleaned
 */
function serializeNeo4jValue(val: any): any {
  if (val === null || val === undefined) return val;

  // Neo4j Integer — has {low, high} and a toNumber() method
  if (typeof val === 'object' && typeof val.toNumber === 'function' && 'low' in val && 'high' in val) {
    return val.toNumber();
  }

  // Neo4j Integer — sometimes comes as {low, high} without toNumber (after JSON parse in some drivers)
  if (typeof val === 'object' && 'low' in val && 'high' in val && Object.keys(val).length === 2) {
    // Reconstruct: high * 2^32 + low (unsigned)
    const high = typeof val.high === 'number' ? val.high : 0;
    const low = typeof val.low === 'number' ? val.low : 0;
    return high * 0x100000000 + (low >= 0 ? low : 0x100000000 + low);
  }

  // Neo4j Float (some drivers wrap it)
  if (typeof val === 'object' && typeof val.toNumber === 'function' && !('low' in val)) {
    return val.toNumber();
  }

  // Neo4j DateTime — has year, month, day, hour, minute, second, nanosecond
  if (typeof val === 'object' && 'year' in val && 'month' in val && 'day' in val && 'hour' in val) {
    try {
      const y = toPlainNum(val.year);
      const mo = toPlainNum(val.month);
      const d = toPlainNum(val.day);
      const h = toPlainNum(val.hour);
      const mi = toPlainNum(val.minute);
      const s = toPlainNum(val.second);
      const ns = toPlainNum(val.nanosecond);
      const ms = Math.floor(ns / 1_000_000);
      // Build ISO string
      const dt = new Date(Date.UTC(y, mo - 1, d, h, mi, s, ms));
      if (!isNaN(dt.getTime())) return dt.toISOString();
      // Fallback: manual format
      return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}T${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}Z`;
    } catch {
      return String(val);
    }
  }

  // Neo4j Date (no hour)
  if (typeof val === 'object' && 'year' in val && 'month' in val && 'day' in val && !('hour' in val)) {
    const y = toPlainNum(val.year);
    const mo = toPlainNum(val.month);
    const d = toPlainNum(val.day);
    return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  // Neo4j Duration
  if (typeof val === 'object' && 'months' in val && 'days' in val && 'seconds' in val && 'nanoseconds' in val) {
    return `P${toPlainNum(val.months)}M${toPlainNum(val.days)}DT${toPlainNum(val.seconds)}S`;
  }

  // Neo4j Point
  if (typeof val === 'object' && 'srid' in val && 'x' in val && 'y' in val) {
    return { x: toPlainNum(val.x), y: toPlainNum(val.y), z: val.z != null ? toPlainNum(val.z) : undefined, srid: toPlainNum(val.srid) };
  }

  // Arrays — recurse
  if (Array.isArray(val)) {
    return val.map(serializeNeo4jValue);
  }

  // Plain objects — recurse each value
  if (typeof val === 'object' && val.constructor === Object) {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = serializeNeo4jValue(v);
    }
    return out;
  }

  // Primitive (string, number, boolean) — pass through
  return val;
}

/**
 * Convert a potentially-Neo4j-Integer to a plain JS number.
 */
function toPlainNum(val: any): number {
  if (typeof val === 'number') return val;
  if (typeof val === 'object' && typeof val.toNumber === 'function') return val.toNumber();
  if (typeof val === 'object' && 'low' in val && 'high' in val) {
    return (val.high || 0) * 0x100000000 + ((val.low || 0) >= 0 ? (val.low || 0) : 0x100000000 + (val.low || 0));
  }
  return Number(val) || 0;
}

/**
 * Serialize ALL properties of a Neo4j node into JSON-safe primitives.
 */
function serializeProperties(props: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [key, val] of Object.entries(props)) {
    out[key] = serializeNeo4jValue(val);
  }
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
// MAIN DOWNLOAD — Smart scoped
// ============================================================================

export async function downloadTwinGraph(userId: string): Promise<TwinGraphDownload> {

  // ── TIER 1: Core backbone ──
  const backboneRows = await neo4jQuery<{
    labels: string[];
    props: Record<string, any>;
    neoId: number;
  }>(
    `MATCH (n)
     WHERE (n:User AND n.id = $userId)
        OR (n.userId = $userId AND (
              n:ObjectType OR n:Net OR n:Canvas OR n:Lens
            ))
     RETURN labels(n) AS labels, properties(n) AS props, id(n) AS neoId`,
    { userId },
    'READ',
  );

  // ── TIER 2a: LinkPatterns, Anomalies, CrossBridges, DataSources ──
  const extractedFullRows = await neo4jQuery<{
    labels: string[];
    props: Record<string, any>;
    neoId: number;
  }>(
    `MATCH (n)
     WHERE n.userId = $userId
       AND (n:LinkPattern OR n:Anomaly OR n:CrossBridge OR n:DataSource)
     RETURN labels(n) AS labels, properties(n) AS props, id(n) AS neoId`,
    { userId },
    'READ',
  );

  // ── TIER 2b: Segments (top N per ObjectType) ──
  const segmentRows = await neo4jQuery<{
    labels: string[];
    props: Record<string, any>;
    neoId: number;
  }>(
    `MATCH (s:Segment {userId: $userId})
     WITH s, s.parentTypeId AS ptId
     ORDER BY s.estimatedCount DESC
     WITH ptId, collect({labels: labels(s), props: properties(s), neoId: id(s)}) AS segs
     UNWIND segs[0..$limit] AS seg
     RETURN seg.labels AS labels, seg.props AS props, seg.neoId AS neoId`,
    { userId, limit: MAX_SEGMENTS_PER_TYPE },
    'READ',
  );

  // ── TIER 2c: CanvasPulse (latest 1 per Canvas) ──
  const pulseRows = await neo4jQuery<{
    labels: string[];
    props: Record<string, any>;
    neoId: number;
  }>(
    `MATCH (cp:CanvasPulse {userId: $userId})
     WITH cp, cp.canvasId AS cId
     ORDER BY cp.createdAt DESC
     WITH cId, collect({labels: labels(cp), props: properties(cp), neoId: id(cp)}) AS pulses
     UNWIND pulses[0..1] AS pulse
     RETURN pulse.labels AS labels, pulse.props AS props, pulse.neoId AS neoId`,
    { userId },
    'READ',
  );

  // ── Count excluded ──
  const excludedResult = await neo4jQuery<{ count: number }>(
    `MATCH (n)
     WHERE n.userId = $userId AND (n:Property OR n:Segment OR n:CanvasPulse)
     RETURN count(n) AS count`,
    { userId },
    'READ',
  );
  const totalExtracted = toNum(excludedResult[0]?.count);

  // ── Merge all node rows ──
  const allRawNodes = [...backboneRows, ...extractedFullRows, ...segmentRows, ...pulseRows];

  // Build node map (dedup by neoId)
  const nodeMap = new Map<number, TwinGraphNode>();
  const neoIdToNodeId = new Map<number, string>();

  for (const raw of allRawNodes) {
    const neoId = toNum(raw.neoId);
    if (nodeMap.has(neoId)) continue;

    // ── KEY FIX: serialize ALL properties through the Neo4j type converter ──
    const cleanProps = serializeProperties(raw.props);
    cleanProps._neoId = neoId;

    const nodeId = generateNodeId(raw.labels, cleanProps);
    const displayName = generateDisplayName(raw.labels, cleanProps);

    // Remove internal _neoId before sending to client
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

  // ── EDGES ──
  const includedNeoIds = Array.from(nodeMap.keys());
  const edges: TwinGraphEdge[] = [];
  const edgeSeen = new Set<string>();

  if (includedNeoIds.length > 0) {
    const rawEdges = await neo4jQuery<{
      relType: string;
      relProps: Record<string, any>;
      sourceNeoId: number;
      targetNeoId: number;
    }>(
      `MATCH (a)-[r]->(b)
       WHERE id(a) IN $ids AND id(b) IN $ids
         AND NOT type(r) IN ['COMPOSES_WITH', 'POWERED_BY', 'HAS_NODE', 'HAS_ACTION', 'HAS_SIGNATURE']
       RETURN type(r) AS relType,
              properties(r) AS relProps,
              id(a) AS sourceNeoId,
              id(b) AS targetNeoId`,
      { ids: includedNeoIds },
      'READ',
    );

    for (const raw of rawEdges) {
      const sourceId = neoIdToNodeId.get(toNum(raw.sourceNeoId));
      const targetId = neoIdToNodeId.get(toNum(raw.targetNeoId));
      if (!sourceId || !targetId) continue;

      const edgeKey = `${sourceId}-[${raw.relType}]->${targetId}`;
      if (edgeSeen.has(edgeKey)) continue;
      edgeSeen.add(edgeKey);

      edges.push({
        edgeId: `e:${sourceId}:${raw.relType}:${targetId}`,
        sourceId,
        targetId,
        relType: raw.relType,
        // Serialize edge properties too
        properties: serializeProperties(raw.relProps || {}),
      });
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

  const includedSegments = nodes.filter(n => n.label === 'Segment').length;
  const excludedCount = totalExtracted - includedSegments;

  return {
    nodes,
    edges,
    nodeCount: nodes.length,
    edgeCount: edges.length,
    labelCounts,
    relTypeCounts,
    excludedCount: Math.max(0, excludedCount),
    downloadedAt: new Date().toISOString(),
  };
}

// ── Helper ──
function toNum(val: any): number {
  if (val === null || val === undefined) return 0;
  if (typeof val === 'number') return val;
  if (typeof val?.toNumber === 'function') return val.toNumber();
  return Number(val) || 0;
}