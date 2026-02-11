// lib/lifecycle/manager.ts
/**
 * Data Lifecycle Manager — Intelligent Graph Maintenance
 *
 * PHILOSOPHY:
 * "No data is deleted by age alone. Every deletion is justified by context."
 *
 * This module manages the health of the knowledge graph through:
 *
 * 1. VITALITY SCORING — How "alive" is each entity?
 *    - Recency of updates (exponential decay, but floors at 0.3)
 *    - Connectivity (well-connected entities are more important)
 *    - Recent activity (events in last 7 days boost score)
 *    - User access patterns (recently inspected = valued)
 *    - Source verification (is the integration still feeding data?)
 *    - Dependent count (entities that others rely on can't die easily)
 *
 * 2. PROPERTY FRESHNESS — Each property type has a natural refresh rate
 *    - GPS coordinates: stale after 1 hour
 *    - Prices/stock: stale after 4 hours
 *    - Status fields: stale after 8 hours
 *    - Contact info: stale after 30 days
 *    - Identity (name, DOB): NEVER expires
 *
 * 3. RETENTION POLICIES — Per-type rules (not one-size-fits-all)
 *    - Events: can age out (90 days default)
 *    - Resolved patterns: archive after 60 days
 *    - Core entities: NEVER delete by age, only flag by vitality
 *    - Custom per user/ontology type
 *
 * 4. LINEAGE-AWARE ACTIONS — Before touching anything, check dependencies
 *    - What was this entity created from? (source integration, signal, reasoner)
 *    - What depends on this entity? (links, patterns, computed properties)
 *    - Cascade or protect based on policy
 *
 * RUNS AS: Periodic job in pipeline-worker (every 30 min for vitality,
 *          every 6h for policy enforcement, every 24h for cleanup)
 *
 * @module lib/lifecycle/manager
 */

import { workerLogger as logger } from '@/lib/logger';

// We use direct pg for lifecycle operations (not Supabase client)
// to access functions and batch operations efficiently
let pool: any = null;

async function getPool() {
  if (pool) return pool;
  const { Pool } = await import('pg');
  pool = new Pool({
    connectionString: process.env.SUPABASE_DB_URL,
    max: 2,
    application_name: 'lifecycle-manager',
  });
  return pool;
}

async function query(sql: string, params?: any[]) {
  const p = await getPool();
  return p.query(sql, params);
}

// ============================================================================
// TYPES
// ============================================================================

export interface LifecycleReport {
  user_id: string;
  vitality: {
    objects_scored: number;
    flagged_stale: number;
    flagged_dormant: number;
    links_scored: number;
    entities_archived: number;
  };
  properties: {
    stale_detected: number;
  };
  cleanup: {
    events_cleaned: number;
    patterns_archived: number;
    actions_archived: number;
  };
  duration_ms: number;
  timestamp: number;
}

export interface DeletionImpact {
  target_table: string;
  target_id: string;
  dependents: Array<{
    table: string;
    id: string;
    name: string;
    relationship: string;
  }>;
  safe_to_delete: boolean;
  reason: string;
}

// ============================================================================
// CORE: VITALITY REFRESH
// ============================================================================

/**
 * Refresh vitality scores for a user's entities.
 * Processes in batches to avoid locking.
 */
export async function refreshVitality(
  userId: string,
  batchSize = 500,
): Promise<{ scored: number; flagged: number }> {
  const start = Date.now();

  const { rows } = await query(
    `SELECT * FROM refresh_vitality_scores($1, $2)`,
    [userId, batchSize],
  );

  const result = rows[0] || { updated: 0, flagged: 0, archived: 0 };

  logger.info({
    userId,
    scored: result.updated,
    flagged: result.flagged,
    ms: Date.now() - start,
  }, '💚 [Lifecycle] Vitality refresh complete');

  return { scored: result.updated, flagged: result.flagged };
}

// ============================================================================
// CORE: STALE PROPERTY DETECTION
// ============================================================================

/**
 * Detect properties that haven't been refreshed within their expected window.
 * GPS locations stale after 1h, prices after 4h, contacts after 30d, etc.
 */
export async function detectStaleProperties(userId: string): Promise<number> {
  // First, ensure freshness hints are set
  await query(`SELECT set_property_freshness_hints($1)`, [userId]);

  // Then detect stale ones
  const { rows } = await query(
    `SELECT detect_stale_properties($1) as count`,
    [userId],
  );

  const count = rows[0]?.count || 0;

  if (count > 0) {
    logger.info({ userId, staleProperties: count },
      '⏰ [Lifecycle] Stale properties detected');
  }

  return count;
}

// ============================================================================
// CORE: POLICY ENFORCEMENT
// ============================================================================

/**
 * Enforce retention policies — archive/flag data that matches policy rules.
 * This is the "safe" cleanup that respects lineage.
 */
export async function enforcePolicies(userId: string): Promise<{
  eventsCleared: number;
  patternsArchived: number;
  actionsArchived: number;
}> {
  const start = Date.now();

  // Ensure default policies exist
  await query(`SELECT seed_default_retention_policies($1)`, [userId]);

  let eventsCleared = 0;
  let patternsArchived = 0;
  let actionsArchived = 0;

  // ── 1. Clean old graph_events (ephemeral, no dependents) ──
  const eventPolicy = await query(`
    SELECT max_age_days FROM retention_policies
    WHERE user_id = $1 AND target_type = 'event' AND is_active = true AND is_system = true
    LIMIT 1
  `, [userId]);

  if (eventPolicy.rows.length > 0) {
    const maxDays = eventPolicy.rows[0].max_age_days;
    const { rowCount } = await query(`
      DELETE FROM graph_events
      WHERE user_id = $1
        AND created_at < now() - ($2 || ' days')::interval
        AND NOT EXISTS (
          SELECT 1 FROM data_lineage dl
          WHERE dl.source_type = 'signal'
            AND dl.source_id = graph_events.id::text
            AND dl.target_table = 'objects'
        )
    `, [userId, maxDays]);
    eventsCleared = rowCount || 0;
  }

  // ── 2. Archive resolved patterns ──
  const patternPolicy = await query(`
    SELECT max_age_days FROM retention_policies
    WHERE user_id = $1 AND target_type = 'pattern' AND target_type_id IS NULL
      AND is_active = true AND is_system = true
    LIMIT 1
  `, [userId]);

  if (patternPolicy.rows.length > 0) {
    const maxDays = patternPolicy.rows[0].max_age_days;
    const { rowCount } = await query(`
      UPDATE patterns
      SET lifecycle_status = 'expired'
      WHERE user_id = $1
        AND status IN ('resolved', 'dismissed')
        AND lifecycle_status = 'active'
        AND COALESCE(resolved_at, created_at) < now() - ($2 || ' days')::interval
    `, [userId, maxDays]);
    patternsArchived = rowCount || 0;
  }

  // ── 3. Archive stale proposed actions ──
  const actionPolicy = await query(`
    SELECT max_age_days FROM retention_policies
    WHERE user_id = $1 AND target_type = 'pattern' AND target_type_id = 'proposed_action'
      AND is_active = true AND is_system = true
    LIMIT 1
  `, [userId]);

  if (actionPolicy.rows.length > 0) {
    const maxDays = actionPolicy.rows[0].max_age_days;
    const { rowCount } = await query(`
      UPDATE proposed_actions
      SET status = 'expired'
      WHERE user_id = $1
        AND status = 'proposed'
        AND created_at < now() - ($2 || ' days')::interval
    `, [userId, maxDays]);
    actionsArchived = rowCount || 0;
  }

  // ── 4. Clean processed computed property queue ──
  await query(`
    DELETE FROM computed_property_queue
    WHERE processed_at IS NOT NULL
      AND processed_at < now() - interval '7 days'
  `);

  logger.info({
    userId,
    eventsCleared,
    patternsArchived,
    actionsArchived,
    ms: Date.now() - start,
  }, '🧹 [Lifecycle] Policy enforcement complete');

  return { eventsCleared, patternsArchived, actionsArchived };
}

// ============================================================================
// LINEAGE: RECORD DATA ORIGIN
// ============================================================================

/**
 * Record that a piece of data was produced by a specific source.
 * Call this from the reasoner/workers when creating entities.
 */
export async function recordLineage(
  userId: string,
  sourceType: 'integration' | 'signal' | 'reasoner' | 'user' | 'computed',
  sourceId: string,
  targetTable: string,
  targetId: string,
  operation: 'created' | 'updated' | 'enriched' | 'derived' | 'merged',
): Promise<void> {
  try {
    await query(`
      INSERT INTO data_lineage (user_id, source_type, source_id, target_table, target_id, operation)
      VALUES ($1, $2, $3, $4, $5::uuid, $6)
      ON CONFLICT (source_type, source_id, target_table, target_id, operation) DO NOTHING
    `, [userId, sourceType, sourceId, targetTable, targetId, operation]);
  } catch (err: any) {
    // Non-critical — don't fail the main operation
    logger.debug({ error: err.message }, '[Lifecycle] Lineage record failed');
  }
}

// ============================================================================
// LINEAGE: CHECK DELETION IMPACT
// ============================================================================

/**
 * Before deleting something, check what depends on it.
 * Returns impact analysis with safety recommendation.
 */
export async function checkDeletionImpact(
  targetTable: string,
  targetId: string,
): Promise<DeletionImpact> {
  const { rows } = await query(
    `SELECT * FROM check_deletion_impact($1, $2::uuid)`,
    [targetTable, targetId],
  );

  const dependents = rows.map((r: any) => ({
    table: r.dependent_table,
    id: r.dependent_id,
    name: r.dependent_name,
    relationship: r.relationship,
  }));

  const hasActiveDependents = dependents.length > 0;
  const hasCriticalDependents = dependents.some(
    (d: any) => d.table === 'objects' || d.relationship === 'derived',
  );

  return {
    target_table: targetTable,
    target_id: targetId,
    dependents,
    safe_to_delete: !hasCriticalDependents,
    reason: hasCriticalDependents
      ? `Cannot delete: ${dependents.length} dependents including critical entities`
      : hasActiveDependents
        ? `Caution: ${dependents.length} non-critical dependents will be orphaned`
        : 'Safe: no dependents found',
  };
}

// ============================================================================
// FULL LIFECYCLE CYCLE
// ============================================================================

/**
 * Run a complete lifecycle cycle for a user.
 * Called by the pipeline worker periodically.
 */
export async function runLifecycleCycle(userId: string): Promise<LifecycleReport> {
  const start = Date.now();

  logger.info({ userId }, '♻️ [Lifecycle] Starting lifecycle cycle');

  // 1. Vitality scoring (objects)
  const vitality = await refreshVitality(userId);

  // 2. Link vitality
  const linkCount = await refreshLinkVitality(userId);

  // 3. Stale property detection
  const staleProps = await detectStaleProperties(userId);

  // 4. Policy enforcement
  const cleanup = await enforcePolicies(userId);

  // 5. Archive long-dormant entities (conservative: max 50 per cycle)
  const archived = await archiveDormantEntities(userId, 50);

  const report: LifecycleReport = {
    user_id: userId,
    vitality: {
      objects_scored: vitality.scored,
      flagged_stale: vitality.flagged,
      flagged_dormant: 0,
      links_scored: linkCount,
      entities_archived: archived,
    },
    properties: {
      stale_detected: staleProps,
    },
    cleanup: {
      events_cleaned: cleanup.eventsCleared,
      patterns_archived: cleanup.patternsArchived,
      actions_archived: cleanup.actionsArchived,
    },
    duration_ms: Date.now() - start,
    timestamp: Date.now(),
  };

  logger.info({
    userId,
    ...report.vitality,
    ...report.cleanup,
    staleProps: report.properties.stale_detected,
    ms: report.duration_ms,
  }, '♻️ [Lifecycle] Cycle complete');

  return report;
}

// ============================================================================
// LINK VITALITY
// ============================================================================

/**
 * Refresh vitality scores for links.
 * A link's vitality depends on its own age AND the vitality of its endpoints.
 */
export async function refreshLinkVitality(
  userId: string,
  batchSize = 1000,
): Promise<number> {
  const { rows } = await query(
    `SELECT refresh_link_vitality($1, $2) as count`,
    [userId, batchSize],
  );
  return rows[0]?.count || 0;
}

// ============================================================================
// ARCHIVAL
// ============================================================================

/**
 * Archive entities that have been dormant for 30+ days with vitality < 0.1.
 * Properties are compacted into a JSONB snapshot on the object row.
 * The entity stays for lineage — only properties are removed.
 */
export async function archiveDormantEntities(
  userId: string,
  maxEntities = 100,
): Promise<number> {
  const { rows } = await query(
    `SELECT archive_dormant_entities($1, $2) as count`,
    [userId, maxEntities],
  );
  const count = rows[0]?.count || 0;
  if (count > 0) {
    logger.info({ userId, archived: count }, '📦 [Lifecycle] Entities archived');
  }
  return count;
}

/**
 * Restore a previously archived entity.
 * Unpacks the JSONB snapshot back into individual property rows.
 */
export async function restoreArchivedEntity(objectId: string): Promise<boolean> {
  const { rows } = await query(
    `SELECT restore_archived_entity($1::uuid) as success`,
    [objectId],
  );
  return rows[0]?.success || false;
}

// ============================================================================
// SOURCE TRACKING
// ============================================================================

/**
 * Mark all entities from an integration as recently synced.
 * Call this after a successful polling cycle.
 */
export async function markSourceSynced(
  userId: string,
  integrationId: string,
): Promise<number> {
  const { rows } = await query(
    `SELECT mark_source_synced($1, $2) as count`,
    [userId, integrationId],
  );
  return rows[0]?.count || 0;
}

/**
 * Handle integration disconnect — flag entities for review.
 * Does NOT mark them stale (data may still be valid, source is just offline).
 */
export async function onIntegrationDisconnect(
  userId: string,
  integrationId: string,
): Promise<number> {
  const { rows } = await query(
    `SELECT handle_integration_disconnect($1, $2) as count`,
    [userId, integrationId],
  );
  const count = rows[0]?.count || 0;
  logger.warn({ userId, integrationId, flagged: count },
    '⚠️ [Lifecycle] Integration disconnected — entities flagged for review');
  return count;
}

/**
 * Handle integration reconnect — restore flagged entities.
 */
export async function onIntegrationReconnect(
  userId: string,
  integrationId: string,
): Promise<number> {
  const { rows } = await query(
    `SELECT handle_integration_reconnect($1, $2) as count`,
    [userId, integrationId],
  );
  const count = rows[0]?.count || 0;
  if (count > 0) {
    logger.info({ userId, integrationId, restored: count },
      '✅ [Lifecycle] Integration reconnected — entities restored');
  }
  return count;
}

// ============================================================================
// PATTERN LIFECYCLE
// ============================================================================

/**
 * Mark a pattern as superseded by a newer one.
 * Tracks lineage so we know the evolution chain.
 */
export async function supersedePattern(
  oldPatternId: string,
  newPatternId: string,
  reason?: string,
): Promise<void> {
  await query(
    `SELECT supersede_pattern($1::uuid, $2::uuid, $3)`,
    [oldPatternId, newPatternId, reason || 'New pattern detected with updated data'],
  );
}

// ============================================================================
// ORPHAN DETECTION
// ============================================================================

/**
 * Find entities with no connections and low vitality.
 * These are candidates for user review or cleanup.
 */
export async function detectOrphans(userId: string): Promise<Array<{
  id: string;
  name: string;
  type_id: string;
  vitality: number;
  created_at: string;
  has_links: boolean;
  has_lineage: boolean;
  has_properties: boolean;
}>> {
  const { rows } = await query(
    `SELECT * FROM detect_orphan_entities($1)`,
    [userId],
  );
  return rows.map((r: any) => ({
    id: r.object_id,
    name: r.object_name,
    type_id: r.type_id,
    vitality: parseFloat(r.vitality_score),
    created_at: r.created_at,
    has_links: r.has_links,
    has_lineage: r.has_lineage,
    has_properties: r.has_properties,
  }));
}

// ============================================================================
// DASHBOARD API
// ============================================================================

/**
 * Get comprehensive lifecycle health data for the Nerve Center.
 * Returns formatted JSON ready for the Vitals panel.
 */
export async function getLifecycleVitals(userId: string): Promise<any> {
  const { rows } = await query(
    `SELECT get_lifecycle_vitals($1) as vitals`,
    [userId],
  );
  return rows[0]?.vitals || null;
}

// ============================================================================
// SHUTDOWN
// ============================================================================

export async function shutdownLifecycle(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}