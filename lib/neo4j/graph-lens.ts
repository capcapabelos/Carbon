// lib/neo4j/graph-lens.ts
// ═══════════════════════════════════════════════════════════════════
// Graph Lens Engine v1.0 — Live Projections into the Digital Twin
// ═══════════════════════════════════════════════════════════════════
//
// THE BRIDGE BETWEEN THE DIGITAL TWIN AND THE CANVAS
//
// A Lens is NOT a copy of data. It's a LIVE PROJECTION — a
// parametrized window into the subgraph relevant to the user's
// intent. The user doesn't pick nodes; they pick a FOCUS and a
// DEPTH, and the graph auto-expands toward what matters.
//
// THREE DEPTH LEVELS:
//
//   FOCUSED    — The type + its segments, anomalies, properties.
//                For simple actions: "show me my orders by status"
//
//   CONNECTED  — Focus + 1-hop dependencies + FKs + LinkPatterns.
//                For workflows: "automate orders → customers flow"
//
//   ECOSYSTEM  — Full community + cross-bridges + data flow path
//                + cascade impact zone. For strategy: "understand
//                my entire sales cycle"
//
// WHAT MAKES THIS DISRUPTIVE:
//
//   Every Lens comes with COMPUTED INTELLIGENCE from the graph:
//   hubScore, healthScore, riskCategory, influenceScore, contagion,
//   community membership, flow role, cascade impact, segments,
//   anomalies — all live, all fresh from the twin.
//
//   n8n has pipelines. Foundry has datasets. We have CONSCIOUSNESS.
//
// LENS LIFECYCLE:
//
//   1. CREATE  — User picks focus type(s) + depth + optional purpose
//   2. RESOLVE — Engine queries the live twin, auto-expands scope
//   3. PROJECT — Returns structured LensProjection for the canvas
//   4. REFRESH — Re-executes projection (twin may have changed)
//   5. EVOLVE  — User adjusts depth/focus, lens re-resolves
//
// STORAGE:
//
//   :Lens node in Neo4j, connected to its focal ObjectTypes via
//   :LENS_FOCUS edges. Config stored as properties. Projection is
//   computed on-demand (not cached) so it's always fresh.
//
// ═══════════════════════════════════════════════════════════════════

import { getNeo4jSession, neo4jQuery } from '@/lib/db/neo4j';
import { workerLogger } from '@/lib/logger';

// ============================================================================
// TYPES
// ============================================================================

export type LensDepth = 'focused' | 'connected' | 'ecosystem';

export interface LensConfig {
  userId: string;
  name: string;
  description?: string;
  focusTypeIds: string[];         // 1+ ObjectType IDs as focal points
  depth: LensDepth;
  purpose?: string;               // Free text: "automate invoicing", "monitor health"
  canvasId?: string;              // Link to a canvas instance
  filters?: {
    minHealthScore?: number;      // Exclude types below this health
    includeRisksOnly?: boolean;   // Only include types with risk > 0
    maxTypes?: number;            // Cap expansion (default: 20)
  };
}

export interface LensProjection {
  lensId: string;
  name: string;
  depth: LensDepth;
  purpose: string;

  // ── The focal point(s) ──
  focus: LensTypeProjection[];

  // ── Auto-expanded context ──
  context: LensTypeProjection[];

  // ── Cross-cutting intelligence ──
  segments: LensSegment[];
  anomalies: LensAnomaly[];
  connections: LensConnection[];

  // ── Aggregate metrics ──
  metrics: {
    totalTypes: number;
    totalObjects: number;
    totalLinks: number;
    avgHealth: number;
    avgRisk: number;
    communityIds: number[];
    criticalRisks: number;
    totalSegments: number;
    totalAnomalies: number;
  };

  // ── Narrative (from twin synthesis, scoped to this lens) ──
  narrative: string | null;

  // ── Timestamps ──
  projectedAt: string;
  twinGeneratedAt: string | null;
}

export interface LensTypeProjection {
  id: string;
  name: string;
  pluralName: string;
  description: string;
  sourceService: string;
  objectCount: number;
  linkCount: number;

  // Computed metrics from graph engines
  hubScore: number;
  pageRank: number;
  bridgeScore: number;
  healthScore: number;
  riskScore: number;
  riskCategory: string;
  influenceScore: number;
  communityLabel: number;
  flowRole: string;
  flowDepth: number;
  contagionRisk: number;
  clusteringCoeff: number;
  chainLength: number;

  // Relationship to the lens
  role: 'focus' | 'dependency' | 'dependent' | 'sibling' | 'bridge' | 'community_member';
  relationToFocus: string;        // e.g., "DEPENDS_ON", "INFERRED_FK", "same_community"
  hopDistance: number;             // 0 = focus, 1 = direct, 2+ = transitive
}

export interface LensSegment {
  parentTypeName: string;
  parentTypeId: string;
  name: string;
  estimatedCount: number;
  percentage: number;
  description: string;
}

export interface LensAnomaly {
  parentTypeName: string;
  parentTypeId: string;
  anomalyType: string;
  severity: string;
  count: number;
  field: string;
  description: string;
}

export interface LensConnection {
  fromType: string;
  toType: string;
  relType: string;
  weight: number;
  meaning: string;
}

// ============================================================================
// CREATE LENS
// ============================================================================

/**
 * Create a new Lens node in Neo4j connected to its focal ObjectTypes.
 * Returns the lensId.
 */
export async function createLens(config: LensConfig): Promise<string> {
  const lensId = `lens-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const session = getNeo4jSession('WRITE');
  try {
    // Create the Lens node
    await session.run(
      `CREATE (l:Lens {
         id: $lensId,
         userId: $userId,
         name: $name,
         description: $description,
         depth: $depth,
         purpose: $purpose,
         canvasId: $canvasId,
         filterMinHealth: $minHealth,
         filterRisksOnly: $risksOnly,
         filterMaxTypes: $maxTypes,
         createdAt: datetime(),
         updatedAt: datetime(),
         projectionCount: 0
       })`,
      {
        lensId,
        userId: config.userId,
        name: config.name,
        description: config.description || '',
        depth: config.depth,
        purpose: config.purpose || '',
        canvasId: config.canvasId || '',
        minHealth: config.filters?.minHealthScore ?? 0,
        risksOnly: config.filters?.includeRisksOnly ?? false,
        maxTypes: config.filters?.maxTypes ?? 20,
      },
    );

    // Connect to focal ObjectTypes
    for (const typeId of config.focusTypeIds) {
      await session.run(
        `MATCH (l:Lens {id: $lensId, userId: $userId})
         MATCH (ot:ObjectType {id: $typeId, userId: $userId})
         CREATE (l)-[:LENS_FOCUS {
           addedAt: datetime(),
           isPrimary: $isPrimary
         }]->(ot)`,
        {
          lensId,
          userId: config.userId,
          typeId,
          isPrimary: typeId === config.focusTypeIds[0],
        },
      );
    }

    workerLogger.info({
      userId: config.userId, lensId,
      focus: config.focusTypeIds.length,
      depth: config.depth,
    }, '🔎 [Lens] Created');

    return lensId;
  } finally {
    await session.close();
  }
}

// ============================================================================
// PROJECT LENS — The core operation
// ============================================================================

/**
 * Execute the lens projection against the live digital twin.
 * Returns a fresh LensProjection with all computed intelligence.
 *
 * This is the main function the canvas calls. It's always fresh —
 * queries the twin in real-time, never caches stale data.
 */
export async function projectLens(
  userId: string,
  lensId: string,
): Promise<LensProjection> {
  const t0 = Date.now();

  // ── Load lens config ──
  const lensConfig = await loadLensConfig(userId, lensId);
  if (!lensConfig) {
    throw new Error(`Lens not found: ${lensId}`);
  }

  // ── Resolve scope based on depth ──
  const scope = await resolveScope(userId, lensConfig);

  // ── Project: build the full projection ──
  const focusProjections = await projectTypes(userId, lensConfig.focusTypeIds, 'focus', 0);
  const contextProjections = await projectTypes(
    userId,
    scope.contextTypeIds,
    scope.roles,
    scope.hops,
  );

  // ── Gather segments for all types in scope ──
  const allTypeIds = [...lensConfig.focusTypeIds, ...scope.contextTypeIds];
  const segments = await gatherSegments(userId, allTypeIds);
  const anomalies = await gatherAnomalies(userId, allTypeIds);
  const connections = await gatherConnections(userId, allTypeIds);

  // ── Aggregate metrics ──
  const allProjections = [...focusProjections, ...contextProjections];
  const metrics = computeAggregateMetrics(allProjections, segments, anomalies);

  // ── Scoped narrative ──
  const narrative = await getScopedNarrative(userId, lensConfig, allProjections);

  // ── Update projection count ──
  await neo4jQuery(
    `MATCH (l:Lens {id: $lensId, userId: $userId})
     SET l.projectionCount = l.projectionCount + 1,
         l.lastProjectedAt = datetime()`,
    { lensId, userId },
  );

  // ── Get twin timestamp ──
  const twinTs = await neo4jQuery<{ ts: string }>(
    `MATCH (u:User {id: $userId})
     RETURN toString(u.lastTwinAt) AS ts`,
    { userId },
    'READ',
  );

  const projection: LensProjection = {
    lensId,
    name: lensConfig.name,
    depth: lensConfig.depth,
    purpose: lensConfig.purpose,
    focus: focusProjections,
    context: contextProjections,
    segments,
    anomalies,
    connections,
    metrics,
    narrative,
    projectedAt: new Date().toISOString(),
    twinGeneratedAt: twinTs[0]?.ts || null,
  };

  workerLogger.info({
    userId, lensId,
    focusTypes: focusProjections.length,
    contextTypes: contextProjections.length,
    totalSegments: segments.length,
    totalAnomalies: anomalies.length,
    durationMs: Date.now() - t0,
  }, '🔎 [Lens] Projected');

  return projection;
}

// ============================================================================
// RESOLVE SCOPE — Auto-expand based on depth + graph topology
// ============================================================================

interface ResolvedScope {
  contextTypeIds: string[];
  roles: Map<string, 'dependency' | 'dependent' | 'sibling' | 'bridge' | 'community_member'>;
  hops: Map<string, number>;
  relations: Map<string, string>;
}

async function resolveScope(
  userId: string,
  config: {
    focusTypeIds: string[];
    depth: LensDepth;
    maxTypes: number;
    minHealth: number;
    risksOnly: boolean;
  },
): Promise<ResolvedScope> {
  const scope: ResolvedScope = {
    contextTypeIds: [],
    roles: new Map(),
    hops: new Map(),
    relations: new Map(),
  };

  const focusSet = new Set(config.focusTypeIds);

  if (config.depth === 'focused') {
    // Focused: no expansion, just the focus types themselves
    return scope;
  }

  if (config.depth === 'connected' || config.depth === 'ecosystem') {
    // ── 1-hop: Direct dependencies (types this focus DEPENDS ON) ──
    const deps = await neo4jQuery<{ id: string; name: string; rel: string }>(
      `MATCH (focus:ObjectType {userId: $userId})-[r:DEPENDS_ON]->(dep:ObjectType {userId: $userId})
       WHERE focus.id IN $focusIds
         AND NOT dep.id IN $focusIds
       RETURN DISTINCT dep.id AS id, dep.name AS name, 'DEPENDS_ON' AS rel`,
      { userId, focusIds: config.focusTypeIds },
      'READ',
    );
    for (const d of deps) {
      addToScope(scope, d.id, 'dependency', 1, d.rel, focusSet);
    }

    // ── 1-hop: Direct dependents (types that DEPEND ON focus) ──
    const dependents = await neo4jQuery<{ id: string; name: string; rel: string }>(
      `MATCH (dependent:ObjectType {userId: $userId})-[r:DEPENDS_ON]->(focus:ObjectType {userId: $userId})
       WHERE focus.id IN $focusIds
         AND NOT dependent.id IN $focusIds
       RETURN DISTINCT dependent.id AS id, dependent.name AS name, 'DEPENDED_BY' AS rel`,
      { userId, focusIds: config.focusTypeIds },
      'READ',
    );
    for (const d of dependents) {
      addToScope(scope, d.id, 'dependent', 1, d.rel, focusSet);
    }

    // ── 1-hop: FK-inferred relationships ──
    const fks = await neo4jQuery<{ id: string; name: string; rel: string }>(
      `MATCH (focus:ObjectType {userId: $userId})-[r:INFERRED_FK]-(other:ObjectType {userId: $userId})
       WHERE focus.id IN $focusIds
         AND NOT other.id IN $focusIds
       RETURN DISTINCT other.id AS id, other.name AS name,
              'INFERRED_FK(' + COALESCE(r.fkProperty, '') + ')' AS rel`,
      { userId, focusIds: config.focusTypeIds },
      'READ',
    );
    for (const f of fks) {
      addToScope(scope, f.id, 'sibling', 1, f.rel, focusSet);
    }

    // ── 1-hop: RELATES_TO backbone ──
    const relates = await neo4jQuery<{ id: string; name: string; rel: string }>(
      `MATCH (focus:ObjectType {userId: $userId})-[r:RELATES_TO]-(other:ObjectType {userId: $userId})
       WHERE focus.id IN $focusIds
         AND NOT other.id IN $focusIds
       RETURN DISTINCT other.id AS id, other.name AS name,
              'RELATES_TO(' + COALESCE(r.linkType, '') + ')' AS rel`,
      { userId, focusIds: config.focusTypeIds },
      'READ',
    );
    for (const r of relates) {
      addToScope(scope, r.id, 'sibling', 1, r.rel, focusSet);
    }
  }

  if (config.depth === 'ecosystem') {
    // ── Community expansion: all types in the same community ──
    const communityMembers = await neo4jQuery<{ id: string; name: string; commId: string }>(
      `MATCH (focus:ObjectType {userId: $userId})
       WHERE focus.id IN $focusIds
       WITH collect(DISTINCT focus.communityId) AS comms
       UNWIND comms AS comm
       MATCH (member:ObjectType {userId: $userId, communityId: comm})
       WHERE NOT member.id IN $focusIds
       RETURN DISTINCT member.id AS id, member.name AS name, comm AS commId`,
      { userId, focusIds: config.focusTypeIds },
      'READ',
    );
    for (const m of communityMembers) {
      addToScope(scope, m.id, 'community_member', 2, 'community:' + m.commId, focusSet);
    }

    // ── 2-hop dependencies (transitive) ──
    const currentContextIds = [...scope.contextTypeIds];
    const transitive = await neo4jQuery<{ id: string; name: string; rel: string }>(
      `MATCH (ctx:ObjectType {userId: $userId})-[r:DEPENDS_ON]-(hop2:ObjectType {userId: $userId})
       WHERE ctx.id IN $ctxIds
         AND NOT hop2.id IN $focusIds
         AND NOT hop2.id IN $ctxIds
       RETURN DISTINCT hop2.id AS id, hop2.name AS name, 'transitive_dependency' AS rel`,
      { userId, ctxIds: currentContextIds, focusIds: config.focusTypeIds },
      'READ',
    );
    for (const t of transitive) {
      addToScope(scope, t.id, 'dependency', 2, t.rel, focusSet);
    }

    // ── Bridge nodes: types with high bridgeScore connected to scope ──
    const bridges = await neo4jQuery<{ id: string; name: string; bs: number }>(
      `MATCH (b:ObjectType {userId: $userId})
       WHERE b.bridgeScore > 0.3
         AND NOT b.id IN $focusIds
         AND NOT b.id IN $ctxIds
       MATCH (b)-[:RELATES_TO|DEPENDS_ON|INFERRED_FK]-(inScope:ObjectType {userId: $userId})
       WHERE inScope.id IN $focusIds OR inScope.id IN $ctxIds
       RETURN DISTINCT b.id AS id, b.name AS name, b.bridgeScore AS bs
       ORDER BY b.bridgeScore DESC
       LIMIT 3`,
      {
        userId,
        focusIds: config.focusTypeIds,
        ctxIds: currentContextIds,
      },
      'READ',
    );
    for (const b of bridges) {
      addToScope(scope, b.id, 'bridge', 2, 'bridge_node', focusSet);
    }
  }

  // ── Apply filters ──
  if (config.minHealth > 0 || config.risksOnly) {
    const healthCheck = await neo4jQuery<{ id: string; h: number; r: string }>(
      `MATCH (ot:ObjectType {userId: $userId})
       WHERE ot.id IN $ids
       RETURN ot.id AS id, ot.healthScore AS h, ot.riskCategory AS r`,
      { userId, ids: scope.contextTypeIds },
      'READ',
    );
    const healthMap = new Map(healthCheck.map(h => [h.id, { health: toNum(h.h), risk: h.r }]));

    scope.contextTypeIds = scope.contextTypeIds.filter(id => {
      const info = healthMap.get(id);
      if (!info) return true;
      if (config.minHealth > 0 && info.health < config.minHealth) return false;
      if (config.risksOnly && info.risk === 'healthy') return false;
      return true;
    });
  }

  // ── Cap at maxTypes ──
  if (scope.contextTypeIds.length > config.maxTypes) {
    // Prioritize by role: dependency > dependent > sibling > community_member > bridge
    const priority: Record<string, number> = {
      dependency: 0, dependent: 1, sibling: 2, bridge: 3, community_member: 4,
    };
    scope.contextTypeIds.sort((a, b) => {
      const pa = priority[scope.roles.get(a) || 'community_member'] ?? 5;
      const pb = priority[scope.roles.get(b) || 'community_member'] ?? 5;
      if (pa !== pb) return pa - pb;
      return (scope.hops.get(a) || 0) - (scope.hops.get(b) || 0);
    });
    scope.contextTypeIds = scope.contextTypeIds.slice(0, config.maxTypes);
  }

  return scope;
}

function addToScope(
  scope: ResolvedScope,
  id: string,
  role: 'dependency' | 'dependent' | 'sibling' | 'bridge' | 'community_member',
  hop: number,
  relation: string,
  focusSet: Set<string>,
): void {
  if (focusSet.has(id)) return;
  if (!scope.contextTypeIds.includes(id)) {
    scope.contextTypeIds.push(id);
    scope.roles.set(id, role);
    scope.hops.set(id, hop);
    scope.relations.set(id, relation);
  }
  // If already in scope at a higher hop, update to closer hop
  const currentHop = scope.hops.get(id) || Infinity;
  if (hop < currentHop) {
    scope.hops.set(id, hop);
    scope.roles.set(id, role);
    scope.relations.set(id, relation);
  }
}

// ============================================================================
// PROJECT TYPES — Full projection with computed metrics
// ============================================================================

async function projectTypes(
  userId: string,
  typeIds: string[],
  roleOrMap: string | Map<string, string>,
  hopOrMap: number | Map<string, number>,
): Promise<LensTypeProjection[]> {
  if (typeIds.length === 0) return [];

  const types = await neo4jQuery<any>(
    `MATCH (ot:ObjectType {userId: $userId})
     WHERE ot.id IN $ids
     RETURN ot.id AS id,
            ot.name AS name,
            ot.pluralName AS pluralName,
            ot.description AS description,
            ot.sourceService AS sourceService,
            ot.totalObjects AS objectCount,
            ot.totalLinks AS linkCount,
            ot.hubScore AS hubScore,
            ot.pageRank AS pageRank,
            ot.bridgeScore AS bridgeScore,
            ot.healthScore AS healthScore,
            ot.riskScore AS riskScore,
            ot.riskCategory AS riskCategory,
            ot.influenceScore AS influenceScore,
            ot.communityLabel AS communityLabel,
            ot.flowRole AS flowRole,
            ot.flowDepth AS flowDepth,
            ot.contagionRisk AS contagionRisk,
            ot.clusteringCoeff AS clusteringCoeff,
            ot.chainLength AS chainLength`,
    { userId, ids: typeIds },
    'READ',
  );

  return types.map((t: any) => {
    const id = t.id;
    const role = typeof roleOrMap === 'string' ? roleOrMap :
                 (roleOrMap as Map<string, string>).get(id) || 'sibling';
    const hop = typeof hopOrMap === 'number' ? hopOrMap :
                (hopOrMap as Map<string, number>).get(id) || 1;
    const relation = typeof roleOrMap === 'string' ? 'focus' :
                     (roleOrMap as Map<string, string>).get(id) || '';

    return {
      id: t.id,
      name: t.name,
      pluralName: t.pluralName || t.name + 's',
      description: t.description || '',
      sourceService: t.sourceService || '',
      objectCount: toNum(t.objectCount),
      linkCount: toNum(t.linkCount),
      hubScore: toNum(t.hubScore),
      pageRank: toNum(t.pageRank),
      bridgeScore: toNum(t.bridgeScore),
      healthScore: toNum(t.healthScore),
      riskScore: toNum(t.riskScore),
      riskCategory: t.riskCategory || 'healthy',
      influenceScore: toNum(t.influenceScore),
      communityLabel: toNum(t.communityLabel),
      flowRole: t.flowRole || 'isolated',
      flowDepth: toNum(t.flowDepth),
      contagionRisk: toNum(t.contagionRisk),
      clusteringCoeff: toNum(t.clusteringCoeff),
      chainLength: toNum(t.chainLength),
      role,
      relationToFocus: relation,
      hopDistance: hop,
    } as LensTypeProjection;
  });
}

// ============================================================================
// GATHER SEGMENTS, ANOMALIES, CONNECTIONS for scope
// ============================================================================

async function gatherSegments(userId: string, typeIds: string[]): Promise<LensSegment[]> {
  if (typeIds.length === 0) return [];
  const segs = await neo4jQuery<any>(
    `MATCH (s:Segment {userId: $userId})
     WHERE s.parentTypeId IN $ids
     RETURN s.parentTypeName AS parentTypeName,
            s.parentTypeId AS parentTypeId,
            s.name AS name,
            s.estimatedCount AS estimatedCount,
            s.percentage AS percentage,
            s.description AS description
     ORDER BY s.percentage DESC`,
    { userId, ids: typeIds },
    'READ',
  );
  return segs.map((s: any) => ({
    parentTypeName: s.parentTypeName || '',
    parentTypeId: s.parentTypeId || '',
    name: s.name || '',
    estimatedCount: toNum(s.estimatedCount),
    percentage: toNum(s.percentage),
    description: s.description || '',
  }));
}

async function gatherAnomalies(userId: string, typeIds: string[]): Promise<LensAnomaly[]> {
  if (typeIds.length === 0) return [];
  const anoms = await neo4jQuery<any>(
    `MATCH (a:Anomaly {userId: $userId})
     WHERE a.parentTypeId IN $ids
     RETURN a.parentTypeName AS parentTypeName,
            a.parentTypeId AS parentTypeId,
            a.anomalyType AS anomalyType,
            a.severity AS severity,
            a.count AS count,
            a.field AS field,
            a.description AS description
     ORDER BY a.weight DESC`,
    { userId, ids: typeIds },
    'READ',
  );
  return anoms.map((a: any) => ({
    parentTypeName: a.parentTypeName || '',
    parentTypeId: a.parentTypeId || '',
    anomalyType: a.anomalyType || '',
    severity: a.severity || 'medium',
    count: toNum(a.count),
    field: a.field || '',
    description: a.description || '',
  }));
}

async function gatherConnections(userId: string, typeIds: string[]): Promise<LensConnection[]> {
  if (typeIds.length === 0) return [];
  const conns = await neo4jQuery<any>(
    `MATCH (a:ObjectType {userId: $userId})-[r]->(b:ObjectType {userId: $userId})
     WHERE a.id IN $ids AND b.id IN $ids
       AND type(r) IN [
         'RELATES_TO', 'DEPENDS_ON', 'INFERRED_FK', 'SHARED_KEY',
         'GRAVITATIONAL_PULL', 'TEMPORAL_COHORT', 'STRUCTURALLY_SIMILAR'
       ]
     RETURN a.name AS fromType,
            b.name AS toType,
            type(r) AS relType,
            COALESCE(r.weight, 0.5) AS weight,
            COALESCE(r.meaning,
              COALESCE(r.fkProperty,
                COALESCE(r.reason, type(r))
              )
            ) AS meaning`,
    { userId, ids: typeIds },
    'READ',
  );
  return conns.map((c: any) => ({
    fromType: c.fromType,
    toType: c.toType,
    relType: c.relType,
    weight: toNum(c.weight),
    meaning: c.meaning || c.relType,
  }));
}

// ============================================================================
// AGGREGATE METRICS
// ============================================================================

function computeAggregateMetrics(
  types: LensTypeProjection[],
  segments: LensSegment[],
  anomalies: LensAnomaly[],
): LensProjection['metrics'] {
  const communities = new Set(types.map(t => t.communityLabel));
  return {
    totalTypes: types.length,
    totalObjects: types.reduce((s, t) => s + t.objectCount, 0),
    totalLinks: types.reduce((s, t) => s + t.linkCount, 0),
    avgHealth: types.length > 0
      ? types.reduce((s, t) => s + t.healthScore, 0) / types.length
      : 0,
    avgRisk: types.length > 0
      ? types.reduce((s, t) => s + t.riskScore, 0) / types.length
      : 0,
    communityIds: [...communities],
    criticalRisks: types.filter(t => t.riskCategory === 'critical').length,
    totalSegments: segments.length,
    totalAnomalies: anomalies.length,
  };
}

// ============================================================================
// SCOPED NARRATIVE — Build a depth-proportional intelligence briefing
// ============================================================================
//
// This is NOT the global twin synthesis. This is a LENS-SCOPED narrative
// built from the actual graph data in scope. The depth determines richness:
//
//   FOCUSED    → Type profile: identity, health, segments, anomalies
//   CONNECTED  → + Relationship map, dependency analysis, data flow role
//   ECOSYSTEM  → + Community position, cross-type patterns, strategic view
//

async function getScopedNarrative(
  userId: string,
  config: { focusTypeIds: string[]; name: string; depth: LensDepth; purpose: string },
  types: LensTypeProjection[],
): Promise<string | null> {
  if (types.length === 0) return null;

  const focusTypes = types.filter(t => config.focusTypeIds.includes(t.id));
  const contextTypes = types.filter(t => !config.focusTypeIds.includes(t.id));
  const depth = config.depth;

  // ── Gather enrichment data from Neo4j ──
  const enrichment = await neo4jQuery<any>(
    `MATCH (ot:ObjectType {userId: $userId})
     WHERE ot.id IN $typeIds
     OPTIONAL MATCH (ot)-[dep:DEPENDS_ON]->(target:ObjectType {userId: $userId})
     OPTIONAL MATCH (ot)<-[depBy:DEPENDS_ON]-(source:ObjectType {userId: $userId})
     OPTIONAL MATCH (seg:Segment {userId: $userId, parentTypeId: ot.id})
     OPTIONAL MATCH (ano:Anomaly {userId: $userId, parentTypeId: ot.id})
     RETURN ot.id AS id, ot.name AS name,
            ot.totalObjects AS objects,
            ot.healthScore AS health,
            ot.riskCategory AS risk,
            ot.hubScore AS hub,
            ot.influenceScore AS influence,
            ot.pageRank AS pageRank,
            ot.bridgeScore AS bridge,
            ot.flowRole AS flowRole,
            ot.flowDepth AS flowDepth,
            ot.communityId AS communityId,
            ot.communityLabel AS communityLabel,
            ot.cascadeImpact AS cascade,
            ot.contagionRisk AS contagion,
            collect(DISTINCT {name: seg.name, pct: seg.percentage, count: seg.memberCount}) AS segments,
            collect(DISTINCT {type: ano.anomalyType, sev: ano.severity, desc: ano.description}) AS anomalies,
            collect(DISTINCT target.name) AS dependsOn,
            collect(DISTINCT source.name) AS dependedBy`,
    { userId, typeIds: types.map(t => t.id) },
    'READ',
  );

  const typeMap = new Map(enrichment.map((e: any) => [e.id, e]));

  // ── Build narrative sections ──
  const sections: string[] = [];

  // ── FOCUSED: Type profiles ──
  for (const ft of focusTypes) {
    const e = typeMap.get(ft.id);
    if (!e) continue;

    const healthPct = (toNum(e.health) * 100).toFixed(0);
    const objCount = toNum(e.objects);
    const risk = e.risk || 'healthy';

    let profile = `${e.name} contains ${objCount.toLocaleString()} objects with ${healthPct}% health (${risk}).`;

    // Hub / influence
    const hub = toNum(e.hub);
    const influence = toNum(e.influence);
    if (hub > 0.7) {
      profile += ` It is a central hub (hubScore ${hub.toFixed(2)}, influence ${influence.toFixed(1)}) in the data ecosystem.`;
    } else if (hub > 0.3) {
      profile += ` It has moderate connectivity (hubScore ${hub.toFixed(2)}).`;
    } else {
      profile += ` It operates relatively independently (hubScore ${hub.toFixed(2)}).`;
    }

    // Flow role
    if (e.flowRole && e.flowRole !== 'isolated') {
      profile += ` Its role in data flow is "${e.flowRole}" at depth ${toNum(e.flowDepth)}.`;
    }

    // Segments
    const segs = (e.segments || []).filter((s: any) => s.name);
    if (segs.length > 0) {
      const segList = segs.map((s: any) =>
        `"${s.name}" (${s.count ? s.count + ' members' : (toNum(s.pct) * 100).toFixed(0) + '%'})`
      ).join(', ');
      profile += ` Population segments: ${segList}.`;
    }

    // Anomalies
    const anos = (e.anomalies || []).filter((a: any) => a.type);
    if (anos.length > 0) {
      const critical = anos.filter((a: any) => a.sev === 'critical' || a.sev === 'high');
      if (critical.length > 0) {
        profile += ` ⚠ ${critical.length} critical anomal${critical.length === 1 ? 'y' : 'ies'}: ${critical.map((a: any) => a.desc || a.type).join('; ')}.`;
      }
      const others = anos.filter((a: any) => a.sev !== 'critical' && a.sev !== 'high');
      if (others.length > 0) {
        profile += ` ${others.length} additional anomal${others.length === 1 ? 'y' : 'ies'} detected.`;
      }
    }

    sections.push(profile);
  }

  // ── CONNECTED: Relationship context ──
  if (depth === 'connected' || depth === 'ecosystem') {
    const relSections: string[] = [];

    for (const ft of focusTypes) {
      const e = typeMap.get(ft.id);
      if (!e) continue;

      const depsOn = (e.dependsOn || []).filter(Boolean);
      const depsBy = (e.dependedBy || []).filter(Boolean);

      if (depsOn.length > 0) {
        relSections.push(`${e.name} depends on: ${depsOn.join(', ')}.`);
      }
      if (depsBy.length > 0) {
        relSections.push(`${depsBy.join(', ')} depend${depsBy.length === 1 ? 's' : ''} on ${e.name}.`);
      }

      // Cascade / contagion
      const cascade = toNum(e.cascade);
      const contagion = toNum(e.contagion);
      if (cascade > 0.5 || contagion > 0.5) {
        relSections.push(`${e.name} has ${cascade > 0.5 ? 'high cascade impact (' + (cascade * 100).toFixed(0) + '%)' : ''}${cascade > 0.5 && contagion > 0.5 ? ' and ' : ''}${contagion > 0.5 ? 'elevated contagion risk (' + (contagion * 100).toFixed(0) + '%)' : ''} — changes here propagate through the graph.`);
      }
    }

    // Context types summary
    if (contextTypes.length > 0) {
      const ctxSummary = contextTypes.map(ct => {
        const e = typeMap.get(ct.id);
        if (!e) return `${ct.name}`;
        return `${ct.name} (${(toNum(e.health) * 100).toFixed(0)}% health, ${toNum(e.objects)} objects)`;
      }).join(', ');
      relSections.push(`Connected context includes: ${ctxSummary}.`);
    }

    if (relSections.length > 0) {
      sections.push(relSections.join(' '));
    }
  }

  // ── ECOSYSTEM: Strategic view ──
  if (depth === 'ecosystem') {
    const ecoSections: string[] = [];

    // Community analysis
    const communities = new Map<number, string[]>();
    for (const t of types) {
      const e = typeMap.get(t.id);
      if (!e || !e.communityId) continue;
      const cid = toNum(e.communityId);
      if (!communities.has(cid)) communities.set(cid, []);
      communities.get(cid)!.push(e.name);
    }
    if (communities.size > 1) {
      ecoSections.push(`The scope spans ${communities.size} communities: ${[...communities.entries()].map(([id, names]) => `community ${id} (${names.join(', ')})`).join('; ')}.`);
    }

    // Bridge nodes
    const bridges = types.filter(t => {
      const e = typeMap.get(t.id);
      return e && toNum(e.bridge) > 0.3;
    });
    if (bridges.length > 0) {
      const bridgeNames = bridges.map(b => {
        const e = typeMap.get(b.id);
        return `${b.name} (bridge score: ${(toNum(e?.bridge) * 100).toFixed(0)}%)`;
      }).join(', ');
      ecoSections.push(`Structural bridges: ${bridgeNames}. These types connect otherwise separate communities.`);
    }

    // Overall health assessment
    const healths = types.map(t => toNum(typeMap.get(t.id)?.health));
    const avgH = healths.reduce((s, h) => s + h, 0) / (healths.length || 1);
    const minH = Math.min(...healths);
    const weakest = types.find(t => toNum(typeMap.get(t.id)?.health) === minH);
    if (avgH < 0.6) {
      ecoSections.push(`Ecosystem health is concerning at ${(avgH * 100).toFixed(0)}% average. ${weakest ? `Weakest point: ${weakest.name} at ${(minH * 100).toFixed(0)}%.` : ''}`);
    }

    // Purpose tie-in
    if (config.purpose) {
      ecoSections.push(`This lens was configured for: "${config.purpose}". The scope captures ${types.length} types and the full dependency chain relevant to this objective.`);
    }

    if (ecoSections.length > 0) {
      sections.push(ecoSections.join(' '));
    }
  }

  // ── Also include the global twin synthesis as background context ──
  const globalResult = await neo4jQuery<{ s: string }>(
    `MATCH (u:User {id: $userId})
     RETURN u.twinSynthesis AS s`,
    { userId },
    'READ',
  );
  const globalSynthesis = globalResult[0]?.s;
  if (globalSynthesis) {
    sections.push(`[Global twin context] ${globalSynthesis}`);
  }

  return sections.join('\n\n') || null;
}

// ============================================================================
// LOAD LENS CONFIG FROM NEO4J
// ============================================================================

async function loadLensConfig(
  userId: string,
  lensId: string,
): Promise<{
  focusTypeIds: string[];
  depth: LensDepth;
  name: string;
  purpose: string;
  maxTypes: number;
  minHealth: number;
  risksOnly: boolean;
} | null> {
  const lensResult = await neo4jQuery<any>(
    `MATCH (l:Lens {id: $lensId, userId: $userId})
     OPTIONAL MATCH (l)-[:LENS_FOCUS]->(ot:ObjectType {userId: $userId})
     RETURN l.name AS name,
            l.depth AS depth,
            l.purpose AS purpose,
            l.filterMaxTypes AS maxTypes,
            l.filterMinHealth AS minHealth,
            l.filterRisksOnly AS risksOnly,
            collect(ot.id) AS focusTypeIds`,
    { lensId, userId },
    'READ',
  );

  const l = lensResult[0];
  if (!l || !l.focusTypeIds || l.focusTypeIds.length === 0) return null;

  return {
    focusTypeIds: l.focusTypeIds.filter(Boolean),
    depth: (l.depth as LensDepth) || 'connected',
    name: l.name || 'Untitled Lens',
    purpose: l.purpose || '',
    maxTypes: toNum(l.maxTypes) || 20,
    minHealth: toNum(l.minHealth),
    risksOnly: l.risksOnly === true,
  };
}

// ============================================================================
// UPDATE LENS
// ============================================================================

/**
 * Update a lens configuration (depth, name, focus types, filters).
 * The next projection will reflect the changes.
 */
export async function updateLens(
  userId: string,
  lensId: string,
  updates: {
    name?: string;
    depth?: LensDepth;
    purpose?: string;
    addFocusTypeIds?: string[];
    removeFocusTypeIds?: string[];
    filters?: LensConfig['filters'];
  },
): Promise<void> {
  const session = getNeo4jSession('WRITE');
  try {
    // Update scalar properties
    const setClause: string[] = ['l.updatedAt = datetime()'];
    const params: Record<string, any> = { lensId, userId };

    if (updates.name !== undefined) {
      setClause.push('l.name = $name');
      params.name = updates.name;
    }
    if (updates.depth !== undefined) {
      setClause.push('l.depth = $depth');
      params.depth = updates.depth;
    }
    if (updates.purpose !== undefined) {
      setClause.push('l.purpose = $purpose');
      params.purpose = updates.purpose;
    }
    if (updates.filters?.minHealthScore !== undefined) {
      setClause.push('l.filterMinHealth = $minHealth');
      params.minHealth = updates.filters.minHealthScore;
    }
    if (updates.filters?.includeRisksOnly !== undefined) {
      setClause.push('l.filterRisksOnly = $risksOnly');
      params.risksOnly = updates.filters.includeRisksOnly;
    }
    if (updates.filters?.maxTypes !== undefined) {
      setClause.push('l.filterMaxTypes = $maxTypes');
      params.maxTypes = updates.filters.maxTypes;
    }

    await session.run(
      `MATCH (l:Lens {id: $lensId, userId: $userId})
       SET ${setClause.join(', ')}`,
      params,
    );

    // Add new focus types
    if (updates.addFocusTypeIds?.length) {
      for (const typeId of updates.addFocusTypeIds) {
        await session.run(
          `MATCH (l:Lens {id: $lensId, userId: $userId})
           MATCH (ot:ObjectType {id: $typeId, userId: $userId})
           WHERE NOT (l)-[:LENS_FOCUS]->(ot)
           CREATE (l)-[:LENS_FOCUS {addedAt: datetime(), isPrimary: false}]->(ot)`,
          { lensId, userId, typeId },
        );
      }
    }

    // Remove focus types
    if (updates.removeFocusTypeIds?.length) {
      await session.run(
        `MATCH (l:Lens {id: $lensId, userId: $userId})-[r:LENS_FOCUS]->(ot:ObjectType)
         WHERE ot.id IN $removeIds
         DELETE r`,
        { lensId, userId, removeIds: updates.removeFocusTypeIds },
      );
    }
  } finally {
    await session.close();
  }
}

// ============================================================================
// DELETE LENS
// ============================================================================

export async function deleteLens(userId: string, lensId: string): Promise<boolean> {
  const result = await neo4jQuery<{ deleted: number }>(
    `MATCH (l:Lens {id: $lensId, userId: $userId})
     DETACH DELETE l
     RETURN 1 AS deleted`,
    { lensId, userId },
  );
  return result.length > 0;
}

// ============================================================================
// LIST LENSES
// ============================================================================

export async function listLenses(userId: string): Promise<Array<{
  id: string;
  name: string;
  depth: string;
  purpose: string;
  focusTypes: string[];
  projectionCount: number;
  createdAt: string;
  lastProjectedAt: string | null;
}>> {
  const result = await neo4jQuery<any>(
    `MATCH (l:Lens {userId: $userId})
     OPTIONAL MATCH (l)-[:LENS_FOCUS]->(ot:ObjectType {userId: $userId})
     RETURN l.id AS id,
            l.name AS name,
            l.depth AS depth,
            l.purpose AS purpose,
            collect(ot.name) AS focusTypes,
            l.projectionCount AS projectionCount,
            toString(l.createdAt) AS createdAt,
            toString(l.lastProjectedAt) AS lastProjectedAt
     ORDER BY l.updatedAt DESC`,
    { userId },
    'READ',
  );

  return result.map((r: any) => ({
    id: r.id,
    name: r.name || '',
    depth: r.depth || 'connected',
    purpose: r.purpose || '',
    focusTypes: r.focusTypes || [],
    projectionCount: toNum(r.projectionCount),
    createdAt: r.createdAt || '',
    lastProjectedAt: r.lastProjectedAt || null,
  }));
}

// ============================================================================
// QUICK LENS — Create and project in one call (for canvas UX)
// ============================================================================

/**
 * The canvas's primary entry point. User picks a type and depth,
 * this creates a lens and immediately projects it.
 * Returns the full projection + lensId for future refreshes.
 */
export async function quickLens(
  userId: string,
  focusTypeId: string,
  depth: LensDepth = 'connected',
  purpose?: string,
): Promise<LensProjection & { lensId: string }> {
  // Resolve type name for the lens name
  const typeResult = await neo4jQuery<{ name: string }>(
    `MATCH (ot:ObjectType {id: $id, userId: $userId})
     RETURN ot.name AS name`,
    { id: focusTypeId, userId },
    'READ',
  );
  const typeName = typeResult[0]?.name || 'Unknown';

  const lensId = await createLens({
    userId,
    name: `${typeName} — ${depth}`,
    focusTypeIds: [focusTypeId],
    depth,
    purpose,
  });

  const projection = await projectLens(userId, lensId);
  return { ...projection, lensId };
}

// ============================================================================
// SUGGEST LENSES — AI-free lens recommendations based on graph topology
// ============================================================================

/**
 * Suggests optimal lenses based on the graph's computed properties.
 * No AI — pure graph analysis. Returns lens configs the user can adopt.
 */
export async function suggestLenses(userId: string): Promise<Array<{
  suggestion: string;
  focusTypeId: string;
  focusTypeName: string;
  depth: LensDepth;
  reason: string;
}>> {
  const suggestions: Array<{
    suggestion: string;
    focusTypeId: string;
    focusTypeName: string;
    depth: LensDepth;
    reason: string;
  }> = [];

  // ── Suggest hub focus (highest influence) ──
  const hub = await neo4jQuery<any>(
    `MATCH (ot:ObjectType {userId: $userId})
     RETURN ot.id AS id, ot.name AS name,
            ot.hubScore AS hs, ot.influenceScore AS inf
     ORDER BY ot.influenceScore DESC LIMIT 1`,
    { userId },
    'READ',
  );
  if (hub[0]) {
    suggestions.push({
      suggestion: `Central Hub: ${hub[0].name}`,
      focusTypeId: hub[0].id,
      focusTypeName: hub[0].name,
      depth: 'ecosystem',
      reason: `Highest influence (${toNum(hub[0].inf).toFixed(0)}), hubScore ${toNum(hub[0].hs).toFixed(2)} — controls the most data flow`,
    });
  }

  // ── Suggest risk focus (highest risk type) ──
  const risk = await neo4jQuery<any>(
    `MATCH (ot:ObjectType {userId: $userId})
     WHERE ot.riskCategory IN ['critical', 'warning']
     RETURN ot.id AS id, ot.name AS name,
            ot.riskScore AS rs, ot.riskCategory AS cat
     ORDER BY ot.riskScore DESC LIMIT 1`,
    { userId },
    'READ',
  );
  if (risk[0]) {
    suggestions.push({
      suggestion: `Risk Monitor: ${risk[0].name}`,
      focusTypeId: risk[0].id,
      focusTypeName: risk[0].name,
      depth: 'connected',
      reason: `${risk[0].cat} risk (${(toNum(risk[0].rs) * 100).toFixed(0)}%) — needs attention and may cascade`,
    });
  }

  // ── Suggest bridge focus (structural holes) ──
  const bridge = await neo4jQuery<any>(
    `MATCH (ot:ObjectType {userId: $userId})
     WHERE ot.bridgeScore > 0.3
     RETURN ot.id AS id, ot.name AS name, ot.bridgeScore AS bs
     ORDER BY ot.bridgeScore DESC LIMIT 1`,
    { userId },
    'READ',
  );
  if (bridge[0] && bridge[0].id !== hub[0]?.id) {
    suggestions.push({
      suggestion: `Bridge Explorer: ${bridge[0].name}`,
      focusTypeId: bridge[0].id,
      focusTypeName: bridge[0].name,
      depth: 'ecosystem',
      reason: `Bridges ${(toNum(bridge[0].bs) * 100).toFixed(0)}% of communities — key integration point`,
    });
  }

  // ── Suggest data source focus (flow sources) ──
  const source = await neo4jQuery<any>(
    `MATCH (ot:ObjectType {userId: $userId})
     WHERE ot.flowRole = 'source'
     RETURN ot.id AS id, ot.name AS name
     LIMIT 1`,
    { userId },
    'READ',
  );
  if (source[0] && !suggestions.some(s => s.focusTypeId === source[0].id)) {
    suggestions.push({
      suggestion: `Data Source: ${source[0].name}`,
      focusTypeId: source[0].id,
      focusTypeName: source[0].name,
      depth: 'connected',
      reason: `Data source — everything downstream depends on this type's integrity`,
    });
  }

  return suggestions;
}

// ============================================================================
// PATCH LENS — Granular operations without full re-projection
// ============================================================================

export type LensPatchOp =
  | { op: 'addFocus'; typeId: string; depth?: LensDepth }
  | { op: 'removeFocus'; typeId: string }
  | { op: 'setDepth'; depth: LensDepth }
  | { op: 'setFocusDepth'; typeId: string; depth: LensDepth | null }
  | { op: 'setPurpose'; purpose: string }
  | { op: 'pinType'; typeId: string }
  | { op: 'unpinType'; typeId: string };

/**
 * Apply one or more granular patches to a lens and return a fresh projection.
 * This is the Dock's primary backend call — lightweight, atomic, responsive.
 */
export async function patchLens(
  userId: string,
  lensId: string,
  patches: LensPatchOp[],
): Promise<LensProjection> {
  const session = getNeo4jSession('WRITE');
  try {
    for (const patch of patches) {
      switch (patch.op) {
        case 'addFocus':
          await session.run(
            `MATCH (l:Lens {id: $lensId, userId: $userId})
             MATCH (ot:ObjectType {id: $typeId, userId: $userId})
             WHERE NOT (l)-[:LENS_FOCUS]->(ot)
             CREATE (l)-[:LENS_FOCUS {addedAt: datetime(), isPrimary: false, pinned: false, depth: $depth}]->(ot)
             SET l.updatedAt = datetime()`,
            { lensId, userId, typeId: patch.typeId, depth: patch.depth || null },
          );
          break;

        case 'removeFocus':
          await session.run(
            `MATCH (l:Lens {id: $lensId, userId: $userId})-[r:LENS_FOCUS]->(ot:ObjectType {id: $typeId})
             DELETE r
             WITH l SET l.updatedAt = datetime()`,
            { lensId, userId, typeId: patch.typeId },
          );
          break;

        case 'setDepth':
          await session.run(
            `MATCH (l:Lens {id: $lensId, userId: $userId})
             SET l.depth = $depth, l.updatedAt = datetime()`,
            { lensId, userId, depth: patch.depth },
          );
          break;

        case 'setFocusDepth':
          await session.run(
            `MATCH (l:Lens {id: $lensId, userId: $userId})-[r:LENS_FOCUS]->(ot:ObjectType {id: $typeId})
             SET r.depth = $depth`,
            { lensId, userId, typeId: patch.typeId, depth: patch.depth },
          );
          break;

        case 'setPurpose':
          await session.run(
            `MATCH (l:Lens {id: $lensId, userId: $userId})
             SET l.purpose = $purpose, l.updatedAt = datetime()`,
            { lensId, userId, purpose: patch.purpose },
          );
          break;

        case 'pinType':
          await session.run(
            `MATCH (l:Lens {id: $lensId, userId: $userId})-[r:LENS_FOCUS]->(ot:ObjectType {id: $typeId})
             SET r.pinned = true`,
            { lensId, userId, typeId: patch.typeId },
          );
          break;

        case 'unpinType':
          await session.run(
            `MATCH (l:Lens {id: $lensId, userId: $userId})-[r:LENS_FOCUS]->(ot:ObjectType {id: $typeId})
             SET r.pinned = false`,
            { lensId, userId, typeId: patch.typeId },
          );
          break;
      }
    }
  } finally {
    await session.close();
  }

  // Return fresh projection after patches
  return projectLens(userId, lensId);
}

// ============================================================================
// DIFF LENS — Detect changes since last projection
// ============================================================================

export interface LensDiff {
  lensId: string;
  hasChanges: boolean;
  changes: Array<{
    type: 'health_change' | 'new_anomaly' | 'resolved_anomaly' |
          'segment_shift' | 'new_connection' | 'risk_change' | 'objects_change';
    typeName: string;
    typeId: string;
    description: string;
    severity: 'info' | 'warning' | 'critical';
    before?: number | string;
    after?: number | string;
  }>;
  twinLastUpdated: string | null;
  lensLastProjected: string | null;
}

/**
 * Compare a lens's last-known state with the live twin.
 * Detects health changes, new anomalies, segment shifts, etc.
 * The "What changed?" feature for the Dock.
 */
export async function diffLens(
  userId: string,
  lensId: string,
): Promise<LensDiff> {
  const diff: LensDiff = {
    lensId,
    hasChanges: false,
    changes: [],
    twinLastUpdated: null,
    lensLastProjected: null,
  };

  // Get lens + twin timestamps
  const timestamps = await neo4jQuery<{ twinAt: string; lensAt: string }>(
    `MATCH (u:User {id: $userId})
     OPTIONAL MATCH (l:Lens {id: $lensId, userId: $userId})
     RETURN toString(u.lastTwinAt) AS twinAt,
            toString(l.lastProjectedAt) AS lensAt`,
    { userId, lensId },
    'READ',
  );
  diff.twinLastUpdated = timestamps[0]?.twinAt || null;
  diff.lensLastProjected = timestamps[0]?.lensAt || null;

  // Get all focus type IDs for this lens
  const focusTypes = await neo4jQuery<{ id: string; name: string }>(
    `MATCH (l:Lens {id: $lensId, userId: $userId})-[:LENS_FOCUS]->(ot:ObjectType)
     RETURN ot.id AS id, ot.name AS name`,
    { lensId, userId },
    'READ',
  );
  if (focusTypes.length === 0) return diff;
  const typeIds = focusTypes.map(t => t.id);

  // ── Health changes: compare stored snapshot vs live ──
  const healthChanges = await neo4jQuery<any>(
    `MATCH (ot:ObjectType {userId: $userId})
     WHERE ot.id IN $ids
     RETURN ot.id AS id, ot.name AS name,
            ot.healthScore AS health,
            ot.riskCategory AS risk,
            ot.totalObjects AS objects`,
    { userId, ids: typeIds },
    'READ',
  );

  // Check for stored projection snapshots on LENS_FOCUS edges
  const snapshots = await neo4jQuery<any>(
    `MATCH (l:Lens {id: $lensId, userId: $userId})-[r:LENS_FOCUS]->(ot:ObjectType)
     WHERE ot.id IN $ids
     RETURN ot.id AS id,
            r.snapshotHealth AS prevHealth,
            r.snapshotRisk AS prevRisk,
            r.snapshotObjects AS prevObjects`,
    { lensId, userId, ids: typeIds },
    'READ',
  );
  const snapMap = new Map(snapshots.map((s: any) => [s.id, s]));

  for (const t of healthChanges) {
    const snap = snapMap.get(t.id);
    if (!snap || snap.prevHealth === null) continue;

    const prevH = toNum(snap.prevHealth);
    const nowH = toNum(t.health);
    const delta = nowH - prevH;

    if (Math.abs(delta) >= 0.05) {
      diff.changes.push({
        type: 'health_change',
        typeName: t.name,
        typeId: t.id,
        description: `Health ${delta > 0 ? 'improved' : 'dropped'} from ${(prevH * 100).toFixed(0)}% to ${(nowH * 100).toFixed(0)}%`,
        severity: nowH < 0.4 ? 'critical' : delta < -0.1 ? 'warning' : 'info',
        before: prevH,
        after: nowH,
      });
    }

    if (snap.prevRisk && snap.prevRisk !== t.risk) {
      diff.changes.push({
        type: 'risk_change',
        typeName: t.name,
        typeId: t.id,
        description: `Risk category changed from ${snap.prevRisk} to ${t.risk}`,
        severity: t.risk === 'critical' ? 'critical' : 'warning',
        before: snap.prevRisk,
        after: t.risk,
      });
    }

    const prevO = toNum(snap.prevObjects);
    const nowO = toNum(t.objects);
    if (prevO > 0 && Math.abs(nowO - prevO) / prevO > 0.1) {
      diff.changes.push({
        type: 'objects_change',
        typeName: t.name,
        typeId: t.id,
        description: `Object count changed from ${prevO.toLocaleString()} to ${nowO.toLocaleString()}`,
        severity: 'info',
        before: prevO,
        after: nowO,
      });
    }
  }

  // ── New anomalies since last projection ──
  const newAnomalies = await neo4jQuery<any>(
    `MATCH (a:Anomaly {userId: $userId})
     WHERE a.parentTypeId IN $ids
       AND (a.detectedAt > datetime($lensAt) OR $lensAt IS NULL)
     RETURN a.parentTypeName AS typeName, a.parentTypeId AS typeId,
            a.anomalyType AS aType, a.severity AS sev`,
    { userId, ids: typeIds, lensAt: diff.lensLastProjected || '2000-01-01' },
    'READ',
  );
  for (const a of newAnomalies) {
    diff.changes.push({
      type: 'new_anomaly',
      typeName: a.typeName,
      typeId: a.typeId,
      description: `New ${a.sev} anomaly: ${a.aType}`,
      severity: a.sev === 'critical' ? 'critical' : 'warning',
    });
  }

  diff.hasChanges = diff.changes.length > 0;
  return diff;
}

/**
 * Save a snapshot of the current state on LENS_FOCUS edges.
 * Called after each projection so diffLens can compare.
 */
export async function saveLensSnapshot(
  userId: string,
  lensId: string,
): Promise<void> {
  await neo4jQuery(
    `MATCH (l:Lens {id: $lensId, userId: $userId})-[r:LENS_FOCUS]->(ot:ObjectType)
     SET r.snapshotHealth = ot.healthScore,
         r.snapshotRisk = ot.riskCategory,
         r.snapshotObjects = ot.totalObjects,
         r.snapshotAt = datetime()`,
    { lensId, userId },
  );
}

// ============================================================================
// SUGGEST EXPANSION — What's missing from this lens?
// ============================================================================

export interface ExpansionSuggestion {
  typeId: string;
  typeName: string;
  reason: string;
  strength: number;            // 0-1 confidence
  relationType: string;        // How it connects to the lens
  sourceTypeName: string;      // Which in-scope type it connects from
  metrics: {
    objects: number;
    healthScore: number;
    hubScore: number;
    riskCategory: string;
  };
}

/**
 * Given an existing lens, find types NOT in the lens that should be.
 * Pure graph topology — no AI. The "What's missing?" feature.
 */
export async function suggestExpansion(
  userId: string,
  lensId: string,
): Promise<ExpansionSuggestion[]> {
  const suggestions: ExpansionSuggestion[] = [];
  const seen = new Set<string>();

  // Get current lens scope
  const focusTypes = await neo4jQuery<{ id: string }>(
    `MATCH (l:Lens {id: $lensId, userId: $userId})-[:LENS_FOCUS]->(ot:ObjectType)
     RETURN ot.id AS id`,
    { lensId, userId },
    'READ',
  );
  const inScope = new Set(focusTypes.map(t => t.id));

  // ── 1. Direct dependencies not in lens ──
  const deps = await neo4jQuery<any>(
    `MATCH (inScope:ObjectType {userId: $userId})-[r:DEPENDS_ON]->(dep:ObjectType {userId: $userId})
     WHERE inScope.id IN $ids AND NOT dep.id IN $ids
     RETURN dep.id AS id, dep.name AS name, inScope.name AS source,
            dep.totalObjects AS objects, dep.healthScore AS health,
            dep.hubScore AS hub, dep.riskCategory AS risk,
            r.weight AS w, r.reason AS reason`,
    { userId, ids: [...inScope] },
    'READ',
  );
  for (const d of deps) {
    if (seen.has(d.id)) continue;
    seen.add(d.id);
    suggestions.push({
      typeId: d.id,
      typeName: d.name,
      reason: `${d.source} depends on this type (${d.reason || 'dependency'})`,
      strength: Math.min(1, toNum(d.w) + 0.3),
      relationType: 'DEPENDS_ON',
      sourceTypeName: d.source,
      metrics: {
        objects: toNum(d.objects),
        healthScore: toNum(d.health),
        hubScore: toNum(d.hub),
        riskCategory: d.risk || 'healthy',
      },
    });
  }

  // ── 2. FK-inferred connections not in lens ──
  const fks = await neo4jQuery<any>(
    `MATCH (inScope:ObjectType {userId: $userId})-[r:INFERRED_FK]-(other:ObjectType {userId: $userId})
     WHERE inScope.id IN $ids AND NOT other.id IN $ids
     RETURN other.id AS id, other.name AS name, inScope.name AS source,
            other.totalObjects AS objects, other.healthScore AS health,
            other.hubScore AS hub, other.riskCategory AS risk,
            r.fkProperty AS fk, r.confidence AS conf`,
    { userId, ids: [...inScope] },
    'READ',
  );
  for (const f of fks) {
    if (seen.has(f.id)) continue;
    seen.add(f.id);
    suggestions.push({
      typeId: f.id,
      typeName: f.name,
      reason: `Connected via foreign key: ${f.fk || 'inferred FK'} from ${f.source}`,
      strength: toNum(f.conf) || 0.7,
      relationType: 'INFERRED_FK',
      sourceTypeName: f.source,
      metrics: {
        objects: toNum(f.objects),
        healthScore: toNum(f.health),
        hubScore: toNum(f.hub),
        riskCategory: f.risk || 'healthy',
      },
    });
  }

  // ── 3. Same-community types not in lens ──
  const community = await neo4jQuery<any>(
    `MATCH (inScope:ObjectType {userId: $userId})
     WHERE inScope.id IN $ids
     WITH collect(DISTINCT inScope.communityId) AS comms
     UNWIND comms AS comm
     MATCH (other:ObjectType {userId: $userId, communityId: comm})
     WHERE NOT other.id IN $ids
     RETURN DISTINCT other.id AS id, other.name AS name,
            other.totalObjects AS objects, other.healthScore AS health,
            other.hubScore AS hub, other.riskCategory AS risk,
            comm AS community`,
    { userId, ids: [...inScope] },
    'READ',
  );
  for (const c of community) {
    if (seen.has(c.id)) continue;
    seen.add(c.id);
    suggestions.push({
      typeId: c.id,
      typeName: c.name,
      reason: `Same community (${c.community}) — likely related operationally`,
      strength: 0.5,
      relationType: 'community',
      sourceTypeName: 'community',
      metrics: {
        objects: toNum(c.objects),
        healthScore: toNum(c.health),
        hubScore: toNum(c.hub),
        riskCategory: c.risk || 'healthy',
      },
    });
  }

  // ── 4. High-bridge types connected to scope ──
  const bridges = await neo4jQuery<any>(
    `MATCH (bridge:ObjectType {userId: $userId})
     WHERE bridge.bridgeScore > 0.25 AND NOT bridge.id IN $ids
     MATCH (bridge)-[:RELATES_TO|DEPENDS_ON|INFERRED_FK]-(inScope:ObjectType {userId: $userId})
     WHERE inScope.id IN $ids
     RETURN DISTINCT bridge.id AS id, bridge.name AS name,
            bridge.totalObjects AS objects, bridge.healthScore AS health,
            bridge.hubScore AS hub, bridge.riskCategory AS risk,
            bridge.bridgeScore AS bs, inScope.name AS source`,
    { userId, ids: [...inScope] },
    'READ',
  );
  for (const b of bridges) {
    if (seen.has(b.id)) continue;
    seen.add(b.id);
    suggestions.push({
      typeId: b.id,
      typeName: b.name,
      reason: `Bridge node (score: ${(toNum(b.bs) * 100).toFixed(0)}%) — connects ${b.source} to other communities`,
      strength: toNum(b.bs),
      relationType: 'bridge',
      sourceTypeName: b.source,
      metrics: {
        objects: toNum(b.objects),
        healthScore: toNum(b.health),
        hubScore: toNum(b.hub),
        riskCategory: b.risk || 'healthy',
      },
    });
  }

  // Sort by strength descending
  suggestions.sort((a, b) => b.strength - a.strength);

  return suggestions;
}

// ============================================================================
// GET LENS SCOPE — Lightweight: just the types in the current lens
// ============================================================================

/**
 * Returns just the types currently in the lens focus (no full projection).
 * Fast call for the Dock to know what's in scope.
 */
export async function getLensScope(
  userId: string,
  lensId: string,
): Promise<{
  lensId: string;
  name: string;
  depth: string;
  purpose: string;
  types: Array<{
    id: string;
    name: string;
    isPrimary: boolean;
    pinned: boolean;
    depth: string | null;
    healthScore: number;
    riskCategory: string;
    objectCount: number;
    hubScore: number;
    flowRole: string;
  }>;
}> {
  const result = await neo4jQuery<any>(
    `MATCH (l:Lens {id: $lensId, userId: $userId})-[r:LENS_FOCUS]->(ot:ObjectType)
     RETURN l.name AS lensName, l.depth AS depth, l.purpose AS purpose,
            ot.id AS id, ot.name AS name,
            r.isPrimary AS isPrimary, COALESCE(r.pinned, false) AS pinned,
            r.depth AS focusDepth,
            ot.healthScore AS health, ot.riskCategory AS risk,
            ot.totalObjects AS objects, ot.hubScore AS hub,
            ot.flowRole AS flowRole`,
    { lensId, userId },
    'READ',
  );

  if (result.length === 0) {
    return { lensId, name: '', depth: '', purpose: '', types: [] };
  }

  return {
    lensId,
    name: result[0].lensName || '',
    depth: result[0].depth || 'connected',
    purpose: result[0].purpose || '',
    types: result.map((r: any) => ({
      id: r.id,
      name: r.name,
      isPrimary: r.isPrimary === true,
      pinned: r.pinned === true,
      depth: r.focusDepth || null,
      healthScore: toNum(r.health),
      riskCategory: r.risk || 'healthy',
      objectCount: toNum(r.objects),
      hubScore: toNum(r.hub),
      flowRole: r.flowRole || 'isolated',
    })),
  };
}

// ============================================================================
// HELPERS
// ============================================================================

function toNum(val: any): number {
  if (val === null || val === undefined) return 0;
  if (typeof val === 'number') return val;
  if (typeof val?.toNumber === 'function') return val.toNumber();
  return Number(val) || 0;
}