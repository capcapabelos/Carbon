// ═══════════════════════════════════════════════════════════════════
// lib/neo4j/canvas-graph.ts — Canvas Organism Engine v1.0
// ═══════════════════════════════════════════════════════════════════
//
// Each canvas instance is a living sub-organism in the graph.
// It does NOT own data — it OBSERVES the digital twin through
// :CANVAS_SCOPE edges that point to real twin nodes.
//
// When the twin evolves (health changes, anomalies appear, segments
// shift), the canvas sees it immediately because scope edges are
// pointers, not copies.
//
// The canvas accumulates its own intelligence:
//   :CanvasPulse — periodic heartbeat with drift detection
//
// ARCHITECTURE:
//
//   (:User)-[:OWNS_CANVAS]->(:Canvas)-[:POWERED_BY]->(:Lens)
//                                  |
//                          [:CANVAS_SCOPE]
//                       /       |        \
//               :ObjectType  :Segment  :Anomaly
//                (twin)       (twin)    (twin)
//                                  |
//                          [:HAS_PULSE]
//                                  |
//                          :CanvasPulse --[:PULSE_PREV]--> :CanvasPulse
//
// SCOPE ROLES on :CANVAS_SCOPE edges:
//   'focus'    — primary ObjectType selected by user
//   'context'  — related ObjectType pulled by lens depth
//   'segment'  — Segment node under a scoped ObjectType
//   'anomaly'  — Anomaly node under a scoped ObjectType
//
// ═══════════════════════════════════════════════════════════════════

import { getNeo4jSession, neo4jQuery } from '@/lib/db/neo4j';
import { logger } from '@/lib/logger';

// ============================================================================
// TYPES
// ============================================================================

export type CanvasStatus = 'alive' | 'dormant' | 'archived';
export type Momentum = 'improving' | 'stable' | 'declining';

export interface CanvasOrganism {
  id: string;
  workflowId: string;
  lensId: string;
  userId: string;
  name: string;
  status: CanvasStatus;
  bornAt: string;
  lastOpenedAt: string;
  sessionCount: number;
  scope: CanvasScopeSnapshot;
  pulse: CanvasPulse;
}

export interface CanvasScopeSnapshot {
  focusTypes: ScopeType[];
  contextTypes: ScopeType[];
  segments: ScopeSegment[];
  anomalies: ScopeAnomaly[];
  totalObjects: number;
  totalConnections: number;
}

export interface ScopeType {
  id: string;
  name: string;
  role: 'focus' | 'context';
  objects: number;
  healthScore: number;
  riskCategory: string;
  hubScore: number;
  flowRole: string;
  communityId: number;
}

export interface ScopeSegment {
  id: string;
  name: string;
  parentTypeName: string;
  percentage: number;
  memberCount: number;
}

export interface ScopeAnomaly {
  id: string;
  anomalyType: string;
  severity: string;
  description: string;
  parentTypeName: string;
}

export interface CanvasPulse {
  id: string;
  canvasId: string;
  health: number;
  risk: number;
  objectCount: number;
  anomalyCount: number;
  segmentCount: number;
  typeCount: number;
  connectionCount: number;
  momentum: Momentum;
  driftScore: number;
  driftEvents: DriftEvent[];
  computedAt: string;
}

export interface DriftEvent {
  type: 'health_change' | 'risk_change' | 'new_anomaly' | 'resolved_anomaly' |
        'objects_change' | 'segment_shift' | 'scope_change';
  entity: string;
  description: string;
  severity: 'info' | 'warning' | 'critical';
  before?: number | string;
  after?: number | string;
}

export interface ScopeDelta {
  added: Array<{ id: string; name: string; label: string; role: string }>;
  removed: Array<{ id: string; name: string; label: string }>;
}

// ============================================================================
// LIFECYCLE: MATERIALIZE
// ============================================================================

/**
 * Birth a canvas organism. Creates :Canvas node, wires :CANVAS_SCOPE
 * edges to all twin nodes in the lens projection, computes first pulse.
 */
export async function materializeCanvas(
  userId: string,
  workflowId: string,
  lensId: string,
  name?: string,
): Promise<CanvasOrganism> {
  const t0 = Date.now();
  const canvasId = `canvas-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const session = getNeo4jSession('WRITE');
  try {
    // ── Check for existing canvas on this workflow ──
    const existing = await session.run(
      `MATCH (c:Canvas {workflowId: $workflowId, userId: $userId})
       WHERE c.status <> 'archived'
       RETURN c.id AS id`,
      { workflowId, userId },
    );

    if (existing.records.length > 0) {
      const existingId = existing.records[0].get('id');
      logger.info({ canvasId: existingId, workflowId },
        '🟢 [Canvas] Existing canvas found — reactivating');
      session.close();
      return activateCanvas(userId, existingId);
    }

    // ── Create :Canvas node ──
    await session.run(
      `MATCH (u:User {id: $userId})
       MATCH (l:Lens {id: $lensId, userId: $userId})
       CREATE (c:Canvas {
         id: $canvasId,
         workflowId: $workflowId,
         userId: $userId,
         lensId: $lensId,
         name: $name,
         status: 'alive',
         bornAt: datetime(),
         lastOpenedAt: datetime(),
         sessionCount: 1
       })
       CREATE (u)-[:OWNS_CANVAS]->(c)
       CREATE (c)-[:POWERED_BY]->(l)`,
      { userId, lensId, canvasId, workflowId, name: name || 'Canvas' },
    );

    // ── Wire scope from lens ──
    // Focus types
    await session.run(
      `MATCH (c:Canvas {id: $canvasId})
       MATCH (l:Lens {id: $lensId, userId: $userId})-[:LENS_FOCUS]->(ot:ObjectType {userId: $userId})
       CREATE (c)-[:CANVAS_SCOPE {role: 'focus', addedAt: datetime()}]->(ot)`,
      { canvasId, lensId, userId },
    );

    // Context types: depth-dependent expansion
    // Read lens depth to determine context
    const lensResult = await session.run(
      `MATCH (l:Lens {id: $lensId, userId: $userId})
       RETURN l.depth AS depth`,
      { lensId, userId },
    );
    const depth = lensResult.records[0]?.get('depth') || 'connected';

    if (depth === 'connected' || depth === 'ecosystem') {
      // Add types connected via RELATES_TO / DEPENDS_ON / INFERRED_FK (1 hop)
      await session.run(
        `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE]->(focus:ObjectType)
         MATCH (focus)-[:RELATES_TO|DEPENDS_ON|INFERRED_FK]-(related:ObjectType {userId: $userId})
         WHERE NOT (c)-[:CANVAS_SCOPE]->(related)
         CREATE (c)-[:CANVAS_SCOPE {role: 'context', addedAt: datetime()}]->(related)`,
        { canvasId, userId },
      );
    }

    if (depth === 'ecosystem') {
      // Add same-community types (2 hops)
      await session.run(
        `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE {role: 'focus'}]->(focus:ObjectType)
         MATCH (eco:ObjectType {userId: $userId})
         WHERE eco.communityId = focus.communityId
           AND NOT (c)-[:CANVAS_SCOPE]->(eco)
         CREATE (c)-[:CANVAS_SCOPE {role: 'context', addedAt: datetime()}]->(eco)`,
        { canvasId, userId },
      );
    }

    // Expand scope to Segments and Anomalies under scoped ObjectTypes
    await session.run(
      `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE]->(ot:ObjectType)
       OPTIONAL MATCH (seg:Segment {userId: $userId, parentTypeId: ot.id})
       FOREACH (_ IN CASE WHEN seg IS NOT NULL THEN [1] ELSE [] END |
         CREATE (c)-[:CANVAS_SCOPE {role: 'segment', addedAt: datetime()}]->(seg)
       )`,
      { canvasId, userId },
    );

    await session.run(
      `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE]->(ot:ObjectType)
       OPTIONAL MATCH (ano:Anomaly {userId: $userId, parentTypeId: ot.id})
       FOREACH (_ IN CASE WHEN ano IS NOT NULL THEN [1] ELSE [] END |
         CREATE (c)-[:CANVAS_SCOPE {role: 'anomaly', addedAt: datetime()}]->(ano)
       )`,
      { canvasId, userId },
    );

    logger.info({
      canvasId, workflowId, lensId, depth,
      durationMs: Date.now() - t0,
    }, '🟢 [Canvas] Materialized');

  } finally {
    await session.close();
  }

  // ── Compute first pulse ──
  const pulse = await computePulse(userId, canvasId);

  // ── Build and return organism ──
  const scope = await getCanvasScope(userId, canvasId);

  return {
    id: canvasId,
    workflowId,
    lensId,
    userId,
    name: name || 'Canvas',
    status: 'alive',
    bornAt: new Date().toISOString(),
    lastOpenedAt: new Date().toISOString(),
    sessionCount: 1,
    scope,
    pulse,
  };
}

// ============================================================================
// LIFECYCLE: ACTIVATE (user opens an existing canvas)
// ============================================================================

/**
 * Reactivate a dormant canvas. Increments session count, syncs scope
 * with lens (which may have changed), computes fresh pulse with drift.
 */
export async function activateCanvas(
  userId: string,
  canvasId: string,
): Promise<CanvasOrganism> {
  const session = getNeo4jSession('WRITE');
  try {
    const result = await session.run(
      `MATCH (c:Canvas {id: $canvasId, userId: $userId})
       SET c.status = 'alive',
           c.lastOpenedAt = datetime(),
           c.sessionCount = COALESCE(c.sessionCount, 0) + 1
       RETURN c.workflowId AS workflowId,
              c.lensId AS lensId,
              c.name AS name,
              toString(c.bornAt) AS bornAt,
              toString(c.lastOpenedAt) AS lastOpenedAt,
              c.sessionCount AS sessionCount`,
      { canvasId, userId },
    );

    if (result.records.length === 0) {
      throw new Error(`Canvas ${canvasId} not found for user ${userId}`);
    }

    const r = result.records[0];
  } finally {
    await session.close();
  }

  // Sync scope with lens (lens may have changed via Dock)
  await syncCanvasScope(userId, canvasId);

  // Compute fresh pulse with drift detection
  const pulse = await computePulse(userId, canvasId);
  const scope = await getCanvasScope(userId, canvasId);

  // Read canvas metadata
  const meta = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId, userId: $userId})
     RETURN c.workflowId AS workflowId,
            c.lensId AS lensId,
            c.name AS name,
            c.status AS status,
            toString(c.bornAt) AS bornAt,
            toString(c.lastOpenedAt) AS lastOpenedAt,
            c.sessionCount AS sessionCount`,
    { canvasId, userId },
    'READ',
  );

  const m = meta[0];
  return {
    id: canvasId,
    workflowId: m.workflowId,
    lensId: m.lensId,
    userId,
    name: m.name || 'Canvas',
    status: 'alive',
    bornAt: m.bornAt || new Date().toISOString(),
    lastOpenedAt: m.lastOpenedAt || new Date().toISOString(),
    sessionCount: toNum(m.sessionCount),
    scope,
    pulse,
  };
}

// ============================================================================
// LIFECYCLE: DEACTIVATE (user leaves canvas)
// ============================================================================

/**
 * Put canvas to sleep. Saves a final pulse snapshot.
 */
export async function deactivateCanvas(
  userId: string,
  canvasId: string,
): Promise<void> {
  // Compute final pulse for this session
  await computePulse(userId, canvasId);

  await neo4jQuery(
    `MATCH (c:Canvas {id: $canvasId, userId: $userId})
     SET c.status = 'dormant',
         c.lastDeactivatedAt = datetime()`,
    { canvasId, userId },
  );

  logger.info({ canvasId }, '💤 [Canvas] Deactivated');
}

// ============================================================================
// LIFECYCLE: ARCHIVE
// ============================================================================

/**
 * Archive canvas. Prune old pulse history (keep last 10).
 */
export async function archiveCanvas(
  userId: string,
  canvasId: string,
): Promise<void> {
  const session = getNeo4jSession('WRITE');
  try {
    // Mark archived
    await session.run(
      `MATCH (c:Canvas {id: $canvasId, userId: $userId})
       SET c.status = 'archived', c.archivedAt = datetime()`,
      { canvasId, userId },
    );

    // Remove CANVAS_SCOPE edges (free the observation pointers)
    await session.run(
      `MATCH (c:Canvas {id: $canvasId})-[r:CANVAS_SCOPE]->()
       DELETE r`,
      { canvasId },
    );

    // Prune pulse history beyond last 5
    await session.run(
      `MATCH (c:Canvas {id: $canvasId})-[:HAS_PULSE]->(head:CanvasPulse)
       MATCH path = (head)-[:PULSE_PREV*5..]->(old:CanvasPulse)
       DETACH DELETE old`,
      { canvasId },
    );

    logger.info({ canvasId }, '📦 [Canvas] Archived');
  } finally {
    await session.close();
  }
}

// ============================================================================
// SCOPE: SYNC WITH LENS
// ============================================================================

/**
 * Re-sync :CANVAS_SCOPE edges with the current lens projection.
 * The lens may have changed (types added/removed via LensDock).
 * Returns what changed.
 */
export async function syncCanvasScope(
  userId: string,
  canvasId: string,
): Promise<ScopeDelta> {
  const session = getNeo4jSession('WRITE');
  const delta: ScopeDelta = { added: [], removed: [] };

  try {
    // ── Get current canvas scope (ObjectTypes only) ──
    const currentScope = await session.run(
      `MATCH (c:Canvas {id: $canvasId})-[r:CANVAS_SCOPE]->(ot:ObjectType)
       RETURN ot.id AS id, ot.name AS name, r.role AS role`,
      { canvasId },
    );
    const currentIds = new Set(currentScope.records.map(r => r.get('id')));

    // ── Get lens scope ──
    const lensScope = await session.run(
      `MATCH (c:Canvas {id: $canvasId})-[:POWERED_BY]->(l:Lens)
       MATCH (l)-[:LENS_FOCUS]->(focus:ObjectType {userId: $userId})
       RETURN focus.id AS id, focus.name AS name, 'focus' AS role
       UNION
       MATCH (c:Canvas {id: $canvasId})-[:POWERED_BY]->(l:Lens)
       MATCH (l)-[:LENS_FOCUS]->(focus:ObjectType)
       MATCH (focus)-[:RELATES_TO|DEPENDS_ON|INFERRED_FK]-(ctx:ObjectType {userId: $userId})
       WHERE NOT (l)-[:LENS_FOCUS]->(ctx)
         AND l.depth IN ['connected', 'ecosystem']
       RETURN ctx.id AS id, ctx.name AS name, 'context' AS role`,
      { canvasId, userId },
    );
    const lensIds = new Map<string, { name: string; role: string }>();
    for (const rec of lensScope.records) {
      lensIds.set(rec.get('id'), { name: rec.get('name'), role: rec.get('role') });
    }

    // ── Remove types no longer in lens ──
    for (const rec of currentScope.records) {
      const id = rec.get('id');
      if (!lensIds.has(id)) {
        await session.run(
          `MATCH (c:Canvas {id: $canvasId})-[r:CANVAS_SCOPE]->(n)
           WHERE n.id = $nodeId
           DELETE r`,
          { canvasId, nodeId: id },
        );
        // Also remove child segments/anomalies
        await session.run(
          `MATCH (c:Canvas {id: $canvasId})-[r:CANVAS_SCOPE]->(n)
           WHERE n.parentTypeId = $typeId
           DELETE r`,
          { canvasId, typeId: id },
        );
        delta.removed.push({ id, name: rec.get('name'), label: 'ObjectType' });
      }
    }

    // ── Add types newly in lens ──
    for (const [id, info] of lensIds) {
      if (!currentIds.has(id)) {
        await session.run(
          `MATCH (c:Canvas {id: $canvasId})
           MATCH (ot:ObjectType {id: $typeId, userId: $userId})
           CREATE (c)-[:CANVAS_SCOPE {role: $role, addedAt: datetime()}]->(ot)`,
          { canvasId, typeId: id, userId, role: info.role },
        );

        // Expand to segments + anomalies
        await session.run(
          `MATCH (c:Canvas {id: $canvasId})
           MATCH (seg:Segment {userId: $userId, parentTypeId: $typeId})
           WHERE NOT (c)-[:CANVAS_SCOPE]->(seg)
           CREATE (c)-[:CANVAS_SCOPE {role: 'segment', addedAt: datetime()}]->(seg)`,
          { canvasId, userId, typeId: id },
        );
        await session.run(
          `MATCH (c:Canvas {id: $canvasId})
           MATCH (ano:Anomaly {userId: $userId, parentTypeId: $typeId})
           WHERE NOT (c)-[:CANVAS_SCOPE]->(ano)
           CREATE (c)-[:CANVAS_SCOPE {role: 'anomaly', addedAt: datetime()}]->(ano)`,
          { canvasId, userId, typeId: id },
        );

        delta.added.push({ id, name: info.name, label: 'ObjectType', role: info.role });
      }
    }

    // ── Refresh segment/anomaly scope for existing types ──
    // New segments or anomalies may have appeared since last sync
    await session.run(
      `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE]->(ot:ObjectType)
       MATCH (seg:Segment {userId: $userId, parentTypeId: ot.id})
       WHERE NOT (c)-[:CANVAS_SCOPE]->(seg)
       CREATE (c)-[:CANVAS_SCOPE {role: 'segment', addedAt: datetime()}]->(seg)`,
      { canvasId, userId },
    );
    await session.run(
      `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE]->(ot:ObjectType)
       MATCH (ano:Anomaly {userId: $userId, parentTypeId: ot.id})
       WHERE NOT (c)-[:CANVAS_SCOPE]->(ano)
       CREATE (c)-[:CANVAS_SCOPE {role: 'anomaly', addedAt: datetime()}]->(ano)`,
      { canvasId, userId },
    );

    if (delta.added.length > 0 || delta.removed.length > 0) {
      logger.info({ canvasId, added: delta.added.length, removed: delta.removed.length },
        '🔄 [Canvas] Scope synced');
    }
  } finally {
    await session.close();
  }

  return delta;
}

// ============================================================================
// SCOPE: READ (live, not snapshot)
// ============================================================================

/**
 * Traverse :CANVAS_SCOPE edges and return LIVE data from the twin.
 * This is never stale — it reads the actual twin node properties.
 */
export async function getCanvasScope(
  userId: string,
  canvasId: string,
): Promise<CanvasScopeSnapshot> {
  // ── ObjectTypes with live metrics ──
  const types = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId})-[r:CANVAS_SCOPE]->(ot:ObjectType)
     RETURN ot.id AS id, ot.name AS name, r.role AS role,
            COALESCE(ot.totalObjects, 0) AS objects,
            COALESCE(ot.healthScore, 0) AS healthScore,
            COALESCE(ot.riskCategory, 'healthy') AS riskCategory,
            COALESCE(ot.hubScore, 0) AS hubScore,
            COALESCE(ot.flowRole, 'isolated') AS flowRole,
            COALESCE(ot.communityId, 0) AS communityId
     ORDER BY r.role ASC, ot.hubScore DESC`,
    { canvasId },
    'READ',
  );

  // ── Segments ──
  const segments = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE {role: 'segment'}]->(seg:Segment)
     MATCH (ot:ObjectType {id: seg.parentTypeId})
     RETURN seg.id AS id, seg.name AS name, ot.name AS parentTypeName,
            COALESCE(seg.percentage, 0) AS percentage,
            COALESCE(seg.memberCount, 0) AS memberCount
     ORDER BY seg.memberCount DESC`,
    { canvasId },
    'READ',
  );

  // ── Anomalies ──
  const anomalies = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE {role: 'anomaly'}]->(ano:Anomaly)
     MATCH (ot:ObjectType {id: ano.parentTypeId})
     RETURN ano.id AS id, ano.anomalyType AS anomalyType,
            ano.severity AS severity, ano.description AS description,
            ot.name AS parentTypeName
     ORDER BY CASE ano.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1
              WHEN 'medium' THEN 2 ELSE 3 END`,
    { canvasId },
    'READ',
  );

  // ── Connection count between scoped types ──
  const connResult = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE]->(a:ObjectType)
     MATCH (c)-[:CANVAS_SCOPE]->(b:ObjectType)
     WHERE a <> b
     MATCH (a)-[r:RELATES_TO|DEPENDS_ON|INFERRED_FK]-(b)
     RETURN count(DISTINCT r) AS cnt`,
    { canvasId },
    'READ',
  );

  const focusTypes = types.filter((t: any) => t.role === 'focus').map(mapType);
  const contextTypes = types.filter((t: any) => t.role !== 'focus').map(mapType);
  const totalObjects = types.reduce((s: number, t: any) => s + toNum(t.objects), 0);

  return {
    focusTypes,
    contextTypes,
    segments: segments.map((s: any) => ({
      id: s.id,
      name: s.name,
      parentTypeName: s.parentTypeName,
      percentage: toNum(s.percentage),
      memberCount: toNum(s.memberCount),
    })),
    anomalies: anomalies.map((a: any) => ({
      id: a.id,
      anomalyType: a.anomalyType || 'unknown',
      severity: a.severity || 'low',
      description: a.description || '',
      parentTypeName: a.parentTypeName,
    })),
    totalObjects,
    totalConnections: toNum(connResult[0]?.cnt),
  };
}

// ============================================================================
// PULSE: COMPUTE
// ============================================================================

/**
 * Compute a fresh pulse for the canvas. Aggregates health/risk/counts
 * from all nodes in :CANVAS_SCOPE, compares with previous pulse for
 * momentum + drift, chains via :PULSE_PREV.
 */
export async function computePulse(
  userId: string,
  canvasId: string,
): Promise<CanvasPulse> {
  const pulseId = `pulse-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  // ── Aggregate metrics from scoped twin nodes ──
  const metrics = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE]->(ot:ObjectType)
     WITH c,
          avg(COALESCE(ot.healthScore, 0)) AS avgHealth,
          avg(COALESCE(ot.riskScore, 0)) AS avgRisk,
          sum(COALESCE(ot.totalObjects, 0)) AS totalObjects,
          count(DISTINCT ot) AS typeCount
     OPTIONAL MATCH (c)-[:CANVAS_SCOPE {role: 'anomaly'}]->(ano:Anomaly)
     WITH c, avgHealth, avgRisk, totalObjects, typeCount,
          count(DISTINCT ano) AS anomalyCount
     OPTIONAL MATCH (c)-[:CANVAS_SCOPE {role: 'segment'}]->(seg:Segment)
     WITH c, avgHealth, avgRisk, totalObjects, typeCount, anomalyCount,
          count(DISTINCT seg) AS segmentCount
     OPTIONAL MATCH (c)-[:CANVAS_SCOPE]->(a:ObjectType)
     OPTIONAL MATCH (c)-[:CANVAS_SCOPE]->(b:ObjectType)
     WHERE a <> b
     OPTIONAL MATCH (a)-[r:RELATES_TO|DEPENDS_ON|INFERRED_FK]-(b)
     RETURN avgHealth, avgRisk, totalObjects, typeCount,
            anomalyCount, segmentCount,
            count(DISTINCT r) AS connectionCount`,
    { canvasId },
    'READ',
  );

  const m = metrics[0] || {};
  const health = toNum(m.avgHealth);
  const risk = toNum(m.avgRisk);
  const objectCount = toNum(m.totalObjects);
  const anomalyCount = toNum(m.anomalyCount);
  const segmentCount = toNum(m.segmentCount);
  const typeCount = toNum(m.typeCount);
  const connectionCount = toNum(m.connectionCount);

  // ── Get previous pulse for drift detection ──
  const prevResult = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId})-[:HAS_PULSE]->(prev:CanvasPulse)
     RETURN prev.id AS id,
            prev.health AS health, prev.risk AS risk,
            prev.objectCount AS objectCount, prev.anomalyCount AS anomalyCount,
            prev.segmentCount AS segmentCount, prev.typeCount AS typeCount,
            toString(prev.computedAt) AS computedAt`,
    { canvasId },
    'READ',
  );

  const prev = prevResult[0];
  const driftEvents: DriftEvent[] = [];
  let momentum: Momentum = 'stable';

  if (prev) {
    const prevHealth = toNum(prev.health);
    const prevRisk = toNum(prev.risk);
    const prevObjects = toNum(prev.objectCount);
    const prevAnomalies = toNum(prev.anomalyCount);
    const prevTypes = toNum(prev.typeCount);

    // Health drift
    const healthDelta = health - prevHealth;
    if (Math.abs(healthDelta) > 0.05) {
      driftEvents.push({
        type: 'health_change',
        entity: 'scope',
        description: `Avg health ${healthDelta > 0 ? 'improved' : 'declined'}: ${(prevHealth * 100).toFixed(0)}% → ${(health * 100).toFixed(0)}%`,
        severity: healthDelta < -0.15 ? 'critical' : healthDelta < -0.05 ? 'warning' : 'info',
        before: prevHealth,
        after: health,
      });
    }

    // Risk drift
    const riskDelta = risk - prevRisk;
    if (Math.abs(riskDelta) > 0.05) {
      driftEvents.push({
        type: 'risk_change',
        entity: 'scope',
        description: `Risk ${riskDelta > 0 ? 'increased' : 'decreased'}: ${(prevRisk * 100).toFixed(0)}% → ${(risk * 100).toFixed(0)}%`,
        severity: riskDelta > 0.15 ? 'critical' : riskDelta > 0.05 ? 'warning' : 'info',
        before: prevRisk,
        after: risk,
      });
    }

    // New anomalies
    if (anomalyCount > prevAnomalies) {
      driftEvents.push({
        type: 'new_anomaly',
        entity: 'scope',
        description: `${anomalyCount - prevAnomalies} new anomal${anomalyCount - prevAnomalies === 1 ? 'y' : 'ies'} detected`,
        severity: 'warning',
        before: prevAnomalies,
        after: anomalyCount,
      });
    } else if (anomalyCount < prevAnomalies) {
      driftEvents.push({
        type: 'resolved_anomaly',
        entity: 'scope',
        description: `${prevAnomalies - anomalyCount} anomal${prevAnomalies - anomalyCount === 1 ? 'y' : 'ies'} resolved`,
        severity: 'info',
        before: prevAnomalies,
        after: anomalyCount,
      });
    }

    // Object count drift
    if (Math.abs(objectCount - prevObjects) > 0) {
      const pctChange = prevObjects > 0 ? ((objectCount - prevObjects) / prevObjects) * 100 : 0;
      if (Math.abs(pctChange) > 5 || Math.abs(objectCount - prevObjects) >= 1) {
        driftEvents.push({
          type: 'objects_change',
          entity: 'scope',
          description: `Object count: ${prevObjects} → ${objectCount} (${pctChange > 0 ? '+' : ''}${pctChange.toFixed(1)}%)`,
          severity: Math.abs(pctChange) > 20 ? 'warning' : 'info',
          before: prevObjects,
          after: objectCount,
        });
      }
    }

    // Scope change (type count)
    if (typeCount !== prevTypes) {
      driftEvents.push({
        type: 'scope_change',
        entity: 'scope',
        description: `Scope changed: ${prevTypes} → ${typeCount} types`,
        severity: 'info',
        before: prevTypes,
        after: typeCount,
      });
    }

    // Momentum: based on health trend
    if (healthDelta > 0.03) momentum = 'improving';
    else if (healthDelta < -0.03) momentum = 'declining';
  }

  // Drift score: 0-1 based on severity of events
  const driftScore = Math.min(1, driftEvents.reduce((s, e) => {
    if (e.severity === 'critical') return s + 0.4;
    if (e.severity === 'warning') return s + 0.2;
    return s + 0.05;
  }, 0));

  // ── Write pulse node ──
  const session = getNeo4jSession('WRITE');
  try {
    // Create new pulse
    await session.run(
      `CREATE (p:CanvasPulse {
         id: $pulseId,
         canvasId: $canvasId,
         userId: $userId,
         health: $health,
         risk: $risk,
         objectCount: $objectCount,
         anomalyCount: $anomalyCount,
         segmentCount: $segmentCount,
         typeCount: $typeCount,
         connectionCount: $connectionCount,
         momentum: $momentum,
         driftScore: $driftScore,
         driftEvents: $driftEventsJson,
         computedAt: datetime()
       })`,
      {
        pulseId, canvasId, userId,
        health, risk, objectCount, anomalyCount,
        segmentCount, typeCount, connectionCount,
        momentum, driftScore,
        driftEventsJson: JSON.stringify(driftEvents),
      },
    );

    // Wire HAS_PULSE → new pulse, chain old pulse via PULSE_PREV
    if (prev) {
      await session.run(
        `MATCH (c:Canvas {id: $canvasId})-[oldRel:HAS_PULSE]->(oldPulse:CanvasPulse)
         MATCH (newPulse:CanvasPulse {id: $pulseId})
         DELETE oldRel
         CREATE (c)-[:HAS_PULSE]->(newPulse)
         CREATE (newPulse)-[:PULSE_PREV]->(oldPulse)`,
        { canvasId, pulseId },
      );
    } else {
      await session.run(
        `MATCH (c:Canvas {id: $canvasId})
         MATCH (p:CanvasPulse {id: $pulseId})
         CREATE (c)-[:HAS_PULSE]->(p)`,
        { canvasId, pulseId },
      );
    }
  } finally {
    await session.close();
  }

  const pulse: CanvasPulse = {
    id: pulseId,
    canvasId,
    health, risk, objectCount, anomalyCount,
    segmentCount, typeCount, connectionCount,
    momentum, driftScore, driftEvents,
    computedAt: new Date().toISOString(),
  };

  if (driftEvents.length > 0) {
    logger.info({ canvasId, driftScore, events: driftEvents.length, momentum },
      '💓 [Canvas] Pulse computed with drift');
  }

  return pulse;
}

// ============================================================================
// PULSE: HISTORY
// ============================================================================

/**
 * Traverse :PULSE_PREV linked list to get pulse history.
 */
export async function getPulseHistory(
  userId: string,
  canvasId: string,
  limit: number = 10,
): Promise<CanvasPulse[]> {
  const result = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId, userId: $userId})-[:HAS_PULSE]->(head:CanvasPulse)
     OPTIONAL MATCH path = (head)-[:PULSE_PREV*0..${Math.max(1, limit - 1)}]->(p:CanvasPulse)
     WITH p ORDER BY p.computedAt DESC
     RETURN p.id AS id, p.canvasId AS canvasId,
            p.health AS health, p.risk AS risk,
            p.objectCount AS objectCount, p.anomalyCount AS anomalyCount,
            p.segmentCount AS segmentCount, p.typeCount AS typeCount,
            p.connectionCount AS connectionCount,
            p.momentum AS momentum, p.driftScore AS driftScore,
            p.driftEvents AS driftEventsJson,
            toString(p.computedAt) AS computedAt
     LIMIT $limit`,
    { canvasId, userId, limit },
    'READ',
  );

  return result.map((r: any) => ({
    id: r.id,
    canvasId: r.canvasId,
    health: toNum(r.health),
    risk: toNum(r.risk),
    objectCount: toNum(r.objectCount),
    anomalyCount: toNum(r.anomalyCount),
    segmentCount: toNum(r.segmentCount),
    typeCount: toNum(r.typeCount),
    connectionCount: toNum(r.connectionCount),
    momentum: r.momentum || 'stable',
    driftScore: toNum(r.driftScore),
    driftEvents: safeParse(r.driftEventsJson, []),
    computedAt: r.computedAt || new Date().toISOString(),
  }));
}

// ============================================================================
// FIND CANVAS BY WORKFLOW
// ============================================================================

/**
 * Find the active canvas for a workflow. Returns null if none exists.
 */
export async function findCanvasByWorkflow(
  userId: string,
  workflowId: string,
): Promise<{ canvasId: string; lensId: string; status: CanvasStatus } | null> {
  const result = await neo4jQuery<any>(
    `MATCH (c:Canvas {workflowId: $workflowId, userId: $userId})
     WHERE c.status <> 'archived'
     RETURN c.id AS canvasId, c.lensId AS lensId, c.status AS status
     ORDER BY c.bornAt DESC LIMIT 1`,
    { workflowId, userId },
    'READ',
  );

  if (result.length === 0) return null;
  return {
    canvasId: result[0].canvasId,
    lensId: result[0].lensId,
    status: result[0].status,
  };
}

// ============================================================================
// GET CANVAS ORGANISM (full read)
// ============================================================================

/**
 * Load the full canvas organism: metadata + scope + pulse.
 * Does not modify anything — pure read.
 */
export async function getCanvasOrganism(
  userId: string,
  canvasId: string,
): Promise<CanvasOrganism | null> {
  const meta = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId, userId: $userId})
     RETURN c.workflowId AS workflowId,
            c.lensId AS lensId,
            c.name AS name,
            c.status AS status,
            toString(c.bornAt) AS bornAt,
            toString(c.lastOpenedAt) AS lastOpenedAt,
            c.sessionCount AS sessionCount`,
    { canvasId, userId },
    'READ',
  );

  if (meta.length === 0) return null;
  const m = meta[0];

  const scope = await getCanvasScope(userId, canvasId);

  // Get current pulse
  const pulseResult = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId})-[:HAS_PULSE]->(p:CanvasPulse)
     RETURN p.id AS id, p.health AS health, p.risk AS risk,
            p.objectCount AS objectCount, p.anomalyCount AS anomalyCount,
            p.segmentCount AS segmentCount, p.typeCount AS typeCount,
            p.connectionCount AS connectionCount,
            p.momentum AS momentum, p.driftScore AS driftScore,
            p.driftEvents AS driftEventsJson,
            toString(p.computedAt) AS computedAt`,
    { canvasId },
    'READ',
  );

  const p = pulseResult[0];
  const pulse: CanvasPulse = p ? {
    id: p.id,
    canvasId,
    health: toNum(p.health),
    risk: toNum(p.risk),
    objectCount: toNum(p.objectCount),
    anomalyCount: toNum(p.anomalyCount),
    segmentCount: toNum(p.segmentCount),
    typeCount: toNum(p.typeCount),
    connectionCount: toNum(p.connectionCount),
    momentum: p.momentum || 'stable',
    driftScore: toNum(p.driftScore),
    driftEvents: safeParse(p.driftEventsJson, []),
    computedAt: p.computedAt || '',
  } : {
    id: '', canvasId, health: 0, risk: 0,
    objectCount: 0, anomalyCount: 0, segmentCount: 0,
    typeCount: 0, connectionCount: 0,
    momentum: 'stable', driftScore: 0, driftEvents: [],
    computedAt: '',
  };

  return {
    id: canvasId,
    workflowId: m.workflowId,
    lensId: m.lensId,
    userId,
    name: m.name || 'Canvas',
    status: m.status || 'dormant',
    bornAt: m.bornAt || '',
    lastOpenedAt: m.lastOpenedAt || '',
    sessionCount: toNum(m.sessionCount),
    scope,
    pulse,
  };
}

// ============================================================================
// HELPERS
// ============================================================================

function toNum(val: any): number {
  if (val == null) return 0;
  if (typeof val === 'number') return val;
  if (typeof val === 'object' && typeof val.toNumber === 'function') return val.toNumber();
  const n = Number(val);
  return isNaN(n) ? 0 : n;
}

// ============================================================================
// GRAPH: Full topology for visualization
// ============================================================================

/**
 * Returns nodes + edges for the Graph tab in the command center.
 * Queries all scoped ObjectTypes, Segments, Anomalies AND their
 * inter-relationships (RELATES_TO, DEPENDS_ON, INFERRED_FK, etc).
 */
export async function getCanvasGraph(
  userId: string,
  canvasId: string,
): Promise<{ nodes: any[]; edges: any[] }> {
  // ── ObjectType nodes ──
  const types = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId})-[sc:CANVAS_SCOPE]->(ot:ObjectType)
     RETURN ot.id AS id, ot.name AS name, 'ObjectType' AS type,
            sc.role AS role,
            COALESCE(ot.totalObjects, 0) AS objectCount,
            COALESCE(ot.healthScore, 0) AS healthScore,
            COALESCE(ot.riskCategory, 'healthy') AS riskCategory,
            COALESCE(ot.hubScore, 0) AS hubScore,
            COALESCE(ot.flowRole, 'isolated') AS flowRole`,
    { canvasId },
    'READ',
  );

  // ── Segment nodes ──
  const segments = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE {role: 'segment'}]->(seg:Segment)
     RETURN seg.id AS id, seg.name AS name, 'Segment' AS type,
            seg.parentTypeId AS parentTypeId,
            COALESCE(seg.memberCount, 0) AS objectCount,
            COALESCE(seg.healthScore, 0) AS healthScore`,
    { canvasId },
    'READ',
  );

  // ── Anomaly nodes ──
  const anomalies = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE {role: 'anomaly'}]->(ano:Anomaly)
     RETURN ano.id AS id,
            COALESCE(ano.anomalyType, 'unknown') AS name,
            'Anomaly' AS type,
            ano.parentTypeId AS parentTypeId,
            COALESCE(ano.severity, 'low') AS riskCategory,
            0.2 AS healthScore`,
    { canvasId },
    'READ',
  );

  // ── Edges between ObjectTypes ──
  const typeEdges = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE]->(a:ObjectType)
     MATCH (c)-[:CANVAS_SCOPE]->(b:ObjectType)
     WHERE a.id < b.id
     MATCH (a)-[r:RELATES_TO|DEPENDS_ON|INFERRED_FK|LINKED_VIA]-(b)
     RETURN DISTINCT a.id AS source, b.id AS target,
            type(r) AS type,
            COALESCE(r.weight, 1) AS weight`,
    { canvasId },
    'READ',
  );

  // ── LinkPattern nodes (if present) ──
  const linkPatterns = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE]->(ot:ObjectType)
     MATCH (lp:LinkPattern {userId: $userId})
     WHERE lp.sourceTypeId = ot.id OR lp.targetTypeId = ot.id
     MATCH (srcOt:ObjectType {id: lp.sourceTypeId})
     MATCH (tgtOt:ObjectType {id: lp.targetTypeId})
     WHERE (c)-[:CANVAS_SCOPE]->(srcOt) AND (c)-[:CANVAS_SCOPE]->(tgtOt)
     RETURN DISTINCT lp.id AS id, lp.name AS name, 'LinkPattern' AS type,
            lp.sourceTypeId AS sourceTypeId,
            lp.targetTypeId AS targetTypeId,
            COALESCE(lp.matchedCount, 0) AS objectCount`,
    { canvasId, userId },
    'READ',
  );

  // ── DataSource nodes connected to scoped types ──
  const dataSources = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE]->(ot:ObjectType)
     MATCH (ds:DataSource {userId: $userId})-[:PROVIDES]->(ot)
     RETURN DISTINCT ds.id AS id, ds.name AS name, 'DataSource' AS type,
            ot.id AS connectedTypeId`,
    { canvasId, userId },
    'READ',
  );

  // ── Build nodes list ──
  const nodes: any[] = [];
  const nodeIds = new Set<string>();

  for (const t of types) {
    if (nodeIds.has(t.id)) continue;
    nodeIds.add(t.id);
    nodes.push({
      id: t.id,
      label: t.name,
      type: t.type,
      isPrimary: t.role === 'focus',
      objectCount: toNum(t.objectCount),
      healthScore: toNum(t.healthScore),
      riskCategory: t.riskCategory,
      hubScore: toNum(t.hubScore),
      flowRole: t.flowRole,
    });
  }

  for (const s of segments) {
    if (nodeIds.has(s.id)) continue;
    nodeIds.add(s.id);
    nodes.push({
      id: s.id,
      label: s.name || 'Segment',
      type: 'Segment',
      objectCount: toNum(s.objectCount),
      healthScore: toNum(s.healthScore),
    });
  }

  for (const a of anomalies) {
    if (nodeIds.has(a.id)) continue;
    nodeIds.add(a.id);
    nodes.push({
      id: a.id,
      label: a.name,
      type: 'Anomaly',
      healthScore: toNum(a.healthScore),
      riskCategory: a.riskCategory,
    });
  }

  for (const lp of linkPatterns) {
    if (nodeIds.has(lp.id)) continue;
    nodeIds.add(lp.id);
    nodes.push({
      id: lp.id,
      label: lp.name || 'LinkPattern',
      type: 'LinkPattern',
      objectCount: toNum(lp.objectCount),
    });
  }

  for (const ds of dataSources) {
    if (nodeIds.has(ds.id)) continue;
    nodeIds.add(ds.id);
    nodes.push({
      id: ds.id,
      label: ds.name || 'DataSource',
      type: 'DataSource',
    });
  }

  // ── Build edges list ──
  const edges: any[] = [];
  const edgeSet = new Set<string>();

  // Type-to-Type edges
  for (const e of typeEdges) {
    const key = `${e.source}-${e.type}-${e.target}`;
    if (edgeSet.has(key)) continue;
    edgeSet.add(key);
    edges.push({
      id: key,
      source: e.source,
      target: e.target,
      type: e.type,
      label: e.type.replace(/_/g, ' ').toLowerCase(),
      weight: toNum(e.weight),
    });
  }

  // Segment → parent type edges
  for (const s of segments) {
    if (s.parentTypeId && nodeIds.has(s.parentTypeId)) {
      const key = `${s.parentTypeId}-HAS_SEGMENT-${s.id}`;
      if (!edgeSet.has(key)) {
        edgeSet.add(key);
        edges.push({
          id: key,
          source: s.parentTypeId,
          target: s.id,
          type: 'HAS_SEGMENT',
          label: 'segment',
        });
      }
    }
  }

  // Anomaly → parent type edges
  for (const a of anomalies) {
    if (a.parentTypeId && nodeIds.has(a.parentTypeId)) {
      const key = `${a.parentTypeId}-HAS_ANOMALY-${a.id}`;
      if (!edgeSet.has(key)) {
        edgeSet.add(key);
        edges.push({
          id: key,
          source: a.parentTypeId,
          target: a.id,
          type: 'HAS_ANOMALY',
          label: 'anomaly',
        });
      }
    }
  }

  // LinkPattern → source/target type edges
  for (const lp of linkPatterns) {
    if (lp.sourceTypeId && nodeIds.has(lp.sourceTypeId)) {
      const key = `${lp.sourceTypeId}-LINK_SRC-${lp.id}`;
      if (!edgeSet.has(key)) {
        edgeSet.add(key);
        edges.push({ id: key, source: lp.sourceTypeId, target: lp.id, type: 'LINK_SOURCE', label: 'source' });
      }
    }
    if (lp.targetTypeId && nodeIds.has(lp.targetTypeId)) {
      const key = `${lp.id}-LINK_TGT-${lp.targetTypeId}`;
      if (!edgeSet.has(key)) {
        edgeSet.add(key);
        edges.push({ id: key, source: lp.id, target: lp.targetTypeId, type: 'LINK_TARGET', label: 'target' });
      }
    }
  }

  // DataSource → type edges
  for (const ds of dataSources) {
    if (ds.connectedTypeId && nodeIds.has(ds.connectedTypeId)) {
      const key = `${ds.id}-PROVIDES-${ds.connectedTypeId}`;
      if (!edgeSet.has(key)) {
        edgeSet.add(key);
        edges.push({ id: key, source: ds.id, target: ds.connectedTypeId, type: 'PROVIDES', label: 'provides' });
      }
    }
  }

  return { nodes, edges };
}

// ============================================================================
// HELPERS (internal)
// ============================================================================

function safeParse(json: string | null | undefined, fallback: any): any {
  if (!json) return fallback;
  try { return JSON.parse(json); } catch { return fallback; }
}

function mapType(t: any): ScopeType {
  return {
    id: t.id,
    name: t.name,
    role: t.role || 'context',
    objects: toNum(t.objects),
    healthScore: toNum(t.healthScore),
    riskCategory: t.riskCategory || 'healthy',
    hubScore: toNum(t.hubScore),
    flowRole: t.flowRole || 'isolated',
    communityId: toNum(t.communityId),
  };
}