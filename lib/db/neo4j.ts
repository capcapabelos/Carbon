// lib/db/neo4j.ts
/**
 * Neo4j Aura Driver v2.2 — Singleton + Schema for Graph Engineering
 *
 * GRAPH LAYERS:
 *
 *   BACKBONE:    :User, :ObjectType, :Net
 *   EXTRACTED:   :Segment, :Property, :LinkPattern, :Anomaly, :CrossBridge, :DataSource
 *   COMPUTED:    hubScore, bridgeScore, communityId, healthScore, etc.
 *   LENS:        :Lens -[:LENS_FOCUS]-> :ObjectType
 *   CANVAS (v2.2):
 *     :Canvas          — living sub-organism per workflow
 *     :CanvasPulse     — periodic heartbeat snapshot
 *     :CANVAS_SCOPE    — observation edges (not copies — pointers to twin)
 *     :PULSE_PREV      — linked list for pulse history
 *
 * ENVIRONMENT VARIABLES:
 *   NEO4J_URI, NEO4J_USERNAME, NEO4J_PASSWORD, NEO4J_DATABASE
 */

import neo4j, { Driver, Session, SessionMode } from 'neo4j-driver';
import { logger } from '@/lib/logger';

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
  maxConnectionPoolSize: 10,
  maxConnectionLifetime: 3 * 60 * 1000,    
  connectionAcquisitionTimeout: 30_000,
  connectionTimeout: 20_000,
  maxTransactionRetryTime: 15_000,
      logging: {
        level: 'warn',
        logger: (level, message) => {
          if (level === 'error') logger.error({ neo4j: true }, message);
          else if (level === 'warn') logger.warn({ neo4j: true }, message);
        },
      },
    });

    logger.info({ uri: uri.replace(/\/\/.*@/, '//<redacted>@') }, '🔵 Neo4j driver created');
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
// SCHEMA v2.4 — Full Graph Engineering + Canvas Organism + Capability Organism
// ============================================================================
//
// CAPABILITY ORGANISM (v2.4):
//   The AI's knowledge of WHAT IT CAN DO, stored as a navigable graph.
//   Indexed automatically from INodeTypeDescription definitions.
//
//   :CapabilityDomain { name, intent, description, patterns[] }
//      ↓ :HAS_NODE
//   :NodeCapability { name, displayName, version, category, isInSuite, patterns[], credentialType }
//      ↓ :HAS_ACTION
//   :NodeAction { name, displayName, type, intent, resource, sideEffect, complexity }
//      ↓ :HAS_SIGNATURE
//   :ActionSignature { solves[], requires[], produces[], composableWith[] }
//
//   Cross-edges:
//     (:NodeAction)-[:COMPOSES_WITH]->(:NodeAction)   — learned composition patterns
//     (:NodeCapability)-[:POWERED_BY]->(:Canvas)       — in-suite nodes powered by organism
//
// ============================================================================

export async function ensureNeo4jSchema(): Promise<void> {
  const session = getNeo4jSession('WRITE');
  try {
    // ── BACKBONE ──
    await session.run('CREATE CONSTRAINT user_id_unique IF NOT EXISTS FOR (u:User) REQUIRE u.id IS UNIQUE');
    await session.run('CREATE CONSTRAINT ot_id_unique IF NOT EXISTS FOR (ot:ObjectType) REQUIRE ot.id IS UNIQUE');
    await session.run('CREATE CONSTRAINT net_id_unique IF NOT EXISTS FOR (n:Net) REQUIRE n.id IS UNIQUE');
    await session.run('CREATE INDEX ot_user_idx IF NOT EXISTS FOR (ot:ObjectType) ON (ot.userId)');
    await session.run('CREATE INDEX net_user_idx IF NOT EXISTS FOR (n:Net) ON (n.userId)');

    // ── EXTRACTED ──
    await session.run('CREATE INDEX seg_user_idx IF NOT EXISTS FOR (s:Segment) ON (s.userId)');
    await session.run('CREATE INDEX seg_parent_idx IF NOT EXISTS FOR (s:Segment) ON (s.parentTypeId)');
    await session.run('CREATE INDEX prop_user_idx IF NOT EXISTS FOR (p:Property) ON (p.userId)');
    await session.run('CREATE INDEX prop_parent_idx IF NOT EXISTS FOR (p:Property) ON (p.parentTypeId)');
    await session.run('CREATE INDEX lp_user_idx IF NOT EXISTS FOR (lp:LinkPattern) ON (lp.userId)');
    await session.run('CREATE INDEX anom_user_idx IF NOT EXISTS FOR (a:Anomaly) ON (a.userId)');
    await session.run('CREATE INDEX cb_user_idx IF NOT EXISTS FOR (cb:CrossBridge) ON (cb.userId)');
    await session.run('CREATE INDEX ds_user_idx IF NOT EXISTS FOR (ds:DataSource) ON (ds.userId)');

    // ── COMPUTED ──
    await session.run('CREATE INDEX ot_community_idx IF NOT EXISTS FOR (ot:ObjectType) ON (ot.communityId)');
    await session.run('CREATE INDEX ot_hub_idx IF NOT EXISTS FOR (ot:ObjectType) ON (ot.hubScore)');

    // ── LENS ──
    await session.run('CREATE INDEX lens_user_idx IF NOT EXISTS FOR (l:Lens) ON (l.userId)');
    await session.run('CREATE CONSTRAINT lens_id_unique IF NOT EXISTS FOR (l:Lens) REQUIRE l.id IS UNIQUE');

    // ── CANVAS ORGANISM (v2.2) ──
    await session.run('CREATE CONSTRAINT canvas_id_unique IF NOT EXISTS FOR (c:Canvas) REQUIRE c.id IS UNIQUE');
    await session.run('CREATE INDEX canvas_user_idx IF NOT EXISTS FOR (c:Canvas) ON (c.userId)');
    await session.run('CREATE INDEX canvas_wf_idx IF NOT EXISTS FOR (c:Canvas) ON (c.workflowId)');
    await session.run('CREATE CONSTRAINT pulse_id_unique IF NOT EXISTS FOR (cp:CanvasPulse) REQUIRE cp.id IS UNIQUE');
    await session.run('CREATE INDEX pulse_canvas_idx IF NOT EXISTS FOR (cp:CanvasPulse) ON (cp.canvasId)');

    // ── CAPABILITY ORGANISM (v2.4) ──
    // Domains: ~8 high-level capability clusters
    await session.run('CREATE CONSTRAINT capdomain_name_unique IF NOT EXISTS FOR (cd:CapabilityDomain) REQUIRE cd.name IS UNIQUE');

    // NodeCapability: one per INodeTypeDescription (89 nodes)
    await session.run('CREATE CONSTRAINT nodecap_name_unique IF NOT EXISTS FOR (nc:NodeCapability) REQUIRE nc.name IS UNIQUE');
    await session.run('CREATE INDEX nodecap_domain_idx IF NOT EXISTS FOR (nc:NodeCapability) ON (nc.domain)');
    await session.run('CREATE INDEX nodecap_category_idx IF NOT EXISTS FOR (nc:NodeCapability) ON (nc.category)');

    // NodeAction: one per resource×operation combo (hundreds)
    await session.run('CREATE CONSTRAINT nodeaction_id_unique IF NOT EXISTS FOR (na:NodeAction) REQUIRE na.actionId IS UNIQUE');
    await session.run('CREATE INDEX nodeaction_type_idx IF NOT EXISTS FOR (na:NodeAction) ON (na.type)');
    await session.run('CREATE INDEX nodeaction_sideeffect_idx IF NOT EXISTS FOR (na:NodeAction) ON (na.sideEffect)');

    // ActionSignature: capability metadata for AI traversal
    await session.run('CREATE CONSTRAINT actsig_id_unique IF NOT EXISTS FOR (as:ActionSignature) REQUIRE as.sigId IS UNIQUE');

    // Full-text index for AI semantic search across capabilities
    // This lets AI search "send notification" and find relevant actions across all domains
    try {
      await session.run(`
        CREATE FULLTEXT INDEX capability_search IF NOT EXISTS
        FOR (na:NodeAction) ON EACH [na.displayName, na.intent, na.resource]
      `);
    } catch (e) {
      // Fulltext index may already exist with different config — safe to skip
    }

    logger.info('🔵 Neo4j schema v2.4 ensured (backbone + extracted + computed + lens + canvas + capability)');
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