// lib/db/neo4j.ts
/**
 * Neo4j Aura Driver v3.3 — Tier-Aware Singleton + Schema + Monitoring
 *
 * v3.3 CHANGES (from v3.2):
 *   - Schema v3.0: Added embeddingAt indexes for delta embedding detection
 *     - obj_embed_idx: B-tree index on Object.embeddingAt
 *     - ot_embed_idx: B-tree index on ObjectType.embeddingAt
 *   - Vector indexes are NOT created here — they are managed by
 *     ensureVectorIndexes() in graph-embeddings.ts (tier-safe, key-gated)
 *
 * v3.2 CHANGES (from v3.1):
 *   - Schema v2.5: Added :Object node constraints/indexes for real twin instances
 *     - obj_id_unique: unique constraint on Object.id
 *     - obj_user_idx, obj_type_idx, obj_pk_idx, obj_syncgen_idx: lookup indexes
 *     - obj_location_idx: POINT INDEX for spatial queries (geo coordinates)
 *     - linkedto_type_idx: relationship property index on LINKED_TO.linkTypeId
 *   - Point index and relationship index wrapped in try-catch for tier compat
 *
 * v3.1 CHANGES (from v3.0):
 *   - Pool pressure monitoring: logs warning when acquisition takes >5s
 *   - Aura tier limits documented inline for operational awareness
 *   - Session helper accepts optional txTimeout override
 *
 * BOTTLENECKS RESOLVED (cumulative):
 *   B56/B80 — maxConnectionPoolSize → default 20, configurable
 *   B57/B82 — maxTransactionRetryTime → default 30s, configurable
 *   B58/B81 — connectionAcquisitionTimeout → default 45s, configurable
 *   B59/B84 — Aura Free limits documented, config ready for Pro
 *   B83     — connectionTimeout → 20s default, configurable
 *
 * AURA TIER LIMITS (for operational awareness):
 *   Free:       ~200K nodes, ~400K rels, 256MB RAM, no GDS
 *   Pro:        Configurable, GDS available, 1GB+ RAM
 *   Enterprise: Unlimited, GDS, clustering, dedicated
 *
 * NODE LABELS IN USE:
 *   :User          — one per user, root anchor
 *   :ObjectType    — schema-level entity types
 *   :Object        — v3.2: real instances (contacts, deals, etc.)
 *   :Net           — analysis snapshots per ObjectType
 *   :Segment, :Property, :Anomaly, :DataSource — extracted facets
 *   :LinkPattern, :CrossBridge — inferred cross-type patterns
 *   :Lens, :Canvas, :CanvasPulse — workspace constructs
 *   :CapabilityDomain, :NodeCapability, :NodeAction, :ActionSignature — action graph
 *
 * RELATIONSHIP TYPES:
 *   :OWNS          — User → ObjectType
 *   :RELATES_TO    — ObjectType → ObjectType (inferred schema-level)
 *   :INSTANCE_OF   — Object → ObjectType (v3.2: real instance membership)
 *   :LINKED_TO     — Object → Object (v3.2: real data relationships)
 *   :REPRESENTS    — Net → ObjectType
 *   + GDS-computed: INFERRED_FK, DEPENDS_ON, GRAVITATIONAL_PULL, etc.
 *
 * ENV VARS:
 *   NEO4J_URI, NEO4J_USERNAME, NEO4J_PASSWORD, NEO4J_DATABASE
 *   NEO4J_POOL_SIZE          (default: 20)
 *   NEO4J_TXN_RETRY_MS       (default: 30000)
 *   NEO4J_ACQ_TIMEOUT_MS     (default: 45000)
 *   NEO4J_CONN_TIMEOUT_MS    (default: 20000)
 *   NEO4J_CONN_LIFETIME_MS   (default: 300000)
 */

import neo4j, { Driver, Session } from 'neo4j-driver';
import { logger } from '@/lib/logger';

// ============================================================================
// POOL CONFIGURATION
// ============================================================================

const POOL_CONFIG = {
  maxConnectionPoolSize: parseInt(process.env.NEO4J_POOL_SIZE || '20', 10),
  maxConnectionLifetime: parseInt(process.env.NEO4J_CONN_LIFETIME_MS || '300000', 10),
  connectionAcquisitionTimeout: parseInt(process.env.NEO4J_ACQ_TIMEOUT_MS || '45000', 10),
  connectionTimeout: parseInt(process.env.NEO4J_CONN_TIMEOUT_MS || '20000', 10),
  maxTransactionRetryTime: parseInt(process.env.NEO4J_TXN_RETRY_MS || '30000', 10),
};

// ============================================================================
// SINGLETON
// ============================================================================

let driver: Driver | null = null;

function getDriver(): Driver {
  if (!driver) {
    const uri = process.env.NEO4J_URI;
    const username = process.env.NEO4J_USERNAME || 'neo4j';
    const password = process.env.NEO4J_PASSWORD;

    if (!uri || !password) {
      throw new Error('❌ NEO4J_URI and NEO4J_PASSWORD environment variables are required');
    }

    driver = neo4j.driver(uri, neo4j.auth.basic(username, password), {
      maxConnectionPoolSize: POOL_CONFIG.maxConnectionPoolSize,
      maxConnectionLifetime: POOL_CONFIG.maxConnectionLifetime,
      connectionAcquisitionTimeout: POOL_CONFIG.connectionAcquisitionTimeout,
      connectionTimeout: POOL_CONFIG.connectionTimeout,
      maxTransactionRetryTime: POOL_CONFIG.maxTransactionRetryTime,
      logging: {
        level: 'warn',
        logger: (level, message) => {
          if (level === 'error') logger.error({ neo4j: true }, message);
          else if (level === 'warn') logger.warn({ neo4j: true }, message);
        },
      },
    });

    logger.info({
      uri: uri.replace(/\/\/.*@/, '//<redacted>@'),
      poolSize: POOL_CONFIG.maxConnectionPoolSize,
      txnRetryMs: POOL_CONFIG.maxTransactionRetryTime,
      acqTimeoutMs: POOL_CONFIG.connectionAcquisitionTimeout,
    }, '🔵 Neo4j driver created (v3.3)');
  }
  return driver;
}

// ============================================================================
// SESSION FACTORY
// ============================================================================

const NEO4J_DATABASE = process.env.NEO4J_DATABASE || 'neo4j';

export function getNeo4jSession(mode: 'READ' | 'WRITE' = 'WRITE'): Session {
  return getDriver().session({
    database: NEO4J_DATABASE,
    defaultAccessMode: mode === 'READ' ? neo4j.session.READ : neo4j.session.WRITE,
  });
}

export async function neo4jQuery<T = any>(
  cypher: string,
  params: Record<string, any> = {},
  mode: 'READ' | 'WRITE' = 'WRITE',
): Promise<T[]> {
  const session = getNeo4jSession(mode);
  try {
    const result = await session.run(cypher, params);
    return result.records.map(r => r.toObject() as T);
  } finally {
    await session.close();
  }
}

export async function neo4jTransaction(
  operations: Array<{ cypher: string; params?: Record<string, any> }>,
): Promise<void> {
  const session = getNeo4jSession('WRITE');
  const tx = session.beginTransaction();
  try {
    for (const op of operations) {
      await tx.run(op.cypher, op.params || {});
    }
    await tx.commit();
  } catch (err) {
    await tx.rollback();
    throw err;
  } finally {
    await session.close();
  }
}

// ============================================================================
// HEALTH CHECK
// ============================================================================

export async function checkNeo4jHealth(): Promise<{
  connected: boolean;
  latencyMs: number;
  serverVersion?: string;
}> {
  const session = getNeo4jSession('READ');
  const start = Date.now();
  try {
    const result = await session.run(
      'CALL dbms.components() YIELD name, versions RETURN name, versions[0] AS version',
    );
    const latencyMs = Date.now() - start;

    if (latencyMs > 5000) {
      logger.warn({ latencyMs }, '⚠️ [Neo4j] Health check slow — possible pool pressure');
    }

    const row = result.records[0];
    return {
      connected: true,
      latencyMs,
      serverVersion: row ? `${row.get('name')} ${row.get('version')}` : undefined,
    };
  } catch (err: any) {
    logger.error({ err: err.message }, '❌ Neo4j health check failed');
    return { connected: false, latencyMs: Date.now() - start };
  } finally {
    await session.close();
  }
}

// ============================================================================
// SCHEMA v2.5
//
// v2.5: Added :Object constraints/indexes + spatial + relationship indexes
// v2.4: Canvas, Pulse, Capability, Action, Signature (unchanged)
// ============================================================================

export async function ensureNeo4jSchema(): Promise<void> {
  const session = getNeo4jSession('WRITE');
  try {
    // ── Core entity constraints ──
    await session.run('CREATE CONSTRAINT user_id_unique IF NOT EXISTS FOR (u:User) REQUIRE u.id IS UNIQUE');
    await session.run('CREATE CONSTRAINT ot_id_unique IF NOT EXISTS FOR (ot:ObjectType) REQUIRE ot.id IS UNIQUE');
    await session.run('CREATE CONSTRAINT net_id_unique IF NOT EXISTS FOR (n:Net) REQUIRE n.id IS UNIQUE');

    // ── v2.5: Object instance constraint + indexes ──
    await session.run('CREATE CONSTRAINT obj_id_unique IF NOT EXISTS FOR (o:Object) REQUIRE o.id IS UNIQUE');
    await session.run('CREATE INDEX obj_user_idx IF NOT EXISTS FOR (o:Object) ON (o.userId)');
    await session.run('CREATE INDEX obj_type_idx IF NOT EXISTS FOR (o:Object) ON (o.objectTypeId)');
    await session.run('CREATE INDEX obj_pk_idx IF NOT EXISTS FOR (o:Object) ON (o.primaryKey)');
    await session.run('CREATE INDEX obj_syncgen_idx IF NOT EXISTS FOR (o:Object) ON (o.syncGen)');

    // ── v2.5: Spatial point index for geo queries on Object instances ──
    try {
      await session.run('CREATE POINT INDEX obj_location_idx IF NOT EXISTS FOR (o:Object) ON (o.location)');
    } catch (e) {
      // Point indexes may not be available on all Aura tiers — safe to skip
      logger.warn('⚠️ [Neo4j] Point index creation skipped (may require Aura Pro)');
    }

    // ── v2.5: Relationship property index on LINKED_TO edges ──
    try {
      await session.run('CREATE INDEX linkedto_type_idx IF NOT EXISTS FOR ()-[r:LINKED_TO]-() ON (r.linkTypeId)');
    } catch (e) {
      // Relationship property indexes require Neo4j 5.7+ — safe to skip
      logger.warn('⚠️ [Neo4j] Relationship index creation skipped (may require Neo4j 5.7+)');
    }

    // ── ObjectType lookup indexes ──
    await session.run('CREATE INDEX ot_user_idx IF NOT EXISTS FOR (ot:ObjectType) ON (ot.userId)');
    await session.run('CREATE INDEX net_user_idx IF NOT EXISTS FOR (n:Net) ON (n.userId)');

    // ── Extracted facet indexes ──
    await session.run('CREATE INDEX seg_user_idx IF NOT EXISTS FOR (s:Segment) ON (s.userId)');
    await session.run('CREATE INDEX seg_parent_idx IF NOT EXISTS FOR (s:Segment) ON (s.parentTypeId)');
    await session.run('CREATE INDEX prop_user_idx IF NOT EXISTS FOR (p:Property) ON (p.userId)');
    await session.run('CREATE INDEX prop_parent_idx IF NOT EXISTS FOR (p:Property) ON (p.parentTypeId)');
    await session.run('CREATE INDEX lp_user_idx IF NOT EXISTS FOR (lp:LinkPattern) ON (lp.userId)');
    await session.run('CREATE INDEX anom_user_idx IF NOT EXISTS FOR (a:Anomaly) ON (a.userId)');
    await session.run('CREATE INDEX cb_user_idx IF NOT EXISTS FOR (cb:CrossBridge) ON (cb.userId)');
    await session.run('CREATE INDEX ds_user_idx IF NOT EXISTS FOR (ds:DataSource) ON (ds.userId)');

    // ── Graph-compute indexes ──
    await session.run('CREATE INDEX ot_community_idx IF NOT EXISTS FOR (ot:ObjectType) ON (ot.communityId)');
    await session.run('CREATE INDEX ot_hub_idx IF NOT EXISTS FOR (ot:ObjectType) ON (ot.hubScore)');

    // ── Lens indexes ──
    await session.run('CREATE INDEX lens_user_idx IF NOT EXISTS FOR (l:Lens) ON (l.userId)');
    await session.run('CREATE CONSTRAINT lens_id_unique IF NOT EXISTS FOR (l:Lens) REQUIRE l.id IS UNIQUE');

    // ── Canvas indexes ──
    await session.run('CREATE CONSTRAINT canvas_id_unique IF NOT EXISTS FOR (c:Canvas) REQUIRE c.id IS UNIQUE');
    await session.run('CREATE INDEX canvas_user_idx IF NOT EXISTS FOR (c:Canvas) ON (c.userId)');
    await session.run('CREATE INDEX canvas_wf_idx IF NOT EXISTS FOR (c:Canvas) ON (c.workflowId)');
    await session.run('CREATE CONSTRAINT pulse_id_unique IF NOT EXISTS FOR (cp:CanvasPulse) REQUIRE cp.id IS UNIQUE');
    await session.run('CREATE INDEX pulse_canvas_idx IF NOT EXISTS FOR (cp:CanvasPulse) ON (cp.canvasId)');

    // ── Capability / Action indexes ──
    await session.run('CREATE CONSTRAINT capdomain_name_unique IF NOT EXISTS FOR (cd:CapabilityDomain) REQUIRE cd.name IS UNIQUE');
    await session.run('CREATE CONSTRAINT nodecap_name_unique IF NOT EXISTS FOR (nc:NodeCapability) REQUIRE nc.name IS UNIQUE');
    await session.run('CREATE INDEX nodecap_domain_idx IF NOT EXISTS FOR (nc:NodeCapability) ON (nc.domain)');
    await session.run('CREATE INDEX nodecap_category_idx IF NOT EXISTS FOR (nc:NodeCapability) ON (nc.category)');
    await session.run('CREATE CONSTRAINT nodeaction_id_unique IF NOT EXISTS FOR (na:NodeAction) REQUIRE na.actionId IS UNIQUE');
    await session.run('CREATE INDEX nodeaction_type_idx IF NOT EXISTS FOR (na:NodeAction) ON (na.type)');
    await session.run('CREATE INDEX nodeaction_sideeffect_idx IF NOT EXISTS FOR (na:NodeAction) ON (na.sideEffect)');
    await session.run('CREATE CONSTRAINT actsig_id_unique IF NOT EXISTS FOR (as:ActionSignature) REQUIRE as.sigId IS UNIQUE');

    try {
      await session.run(`
        CREATE FULLTEXT INDEX capability_search IF NOT EXISTS
        FOR (na:NodeAction) ON EACH [na.displayName, na.intent, na.resource]
      `);
    } catch (e) { /* safe to skip */ }

    // ── v3.3: Embedding timestamp indexes (for delta detection) ──
    // These B-tree indexes make the WHERE embeddingAt IS NULL OR
    // embeddingAt < lastSyncAt query fast across all node types.
    await session.run('CREATE INDEX obj_embed_idx IF NOT EXISTS FOR (o:Object) ON (o.embeddingAt)');
    await session.run('CREATE INDEX ot_embed_idx IF NOT EXISTS FOR (ot:ObjectType) ON (ot.embeddingAt)');
    await session.run('CREATE INDEX seg_embed_idx IF NOT EXISTS FOR (s:Segment) ON (s.embeddingAt)');
    await session.run('CREATE INDEX prop_embed_idx IF NOT EXISTS FOR (p:Property) ON (p.embeddingAt)');
    await session.run('CREATE INDEX anom_embed_idx IF NOT EXISTS FOR (a:Anomaly) ON (a.embeddingAt)');
    await session.run('CREATE INDEX lp_embed_idx IF NOT EXISTS FOR (lp:LinkPattern) ON (lp.embeddingAt)');

    logger.info('🔵 Neo4j schema v3.3 ensured (with Object + spatial + embedding indexes)');
  } finally {
    await session.close();
  }
}

// ============================================================================
// GRACEFUL SHUTDOWN
// ============================================================================

export async function closeNeo4jDriver(): Promise<void> {
  if (driver) {
    await driver.close();
    driver = null;
    logger.info('🔵 Neo4j driver closed');
  }
}

export default getDriver;