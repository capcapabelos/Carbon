// lib/db/neo4j.ts
/**
 * Neo4j Aura Driver v2.0 — Singleton + Schema for Graph Engineering
 *
 * v2.0: Extended schema for Digital Twin graph engineering paradigm.
 * Backbone layer: User, ObjectType, Net
 * Extracted layer: Segment, Property, LinkPattern, Anomaly, CrossBridge, DataSource
 * Computed properties live directly on nodes (hubScore, communityId, etc.)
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
// SCHEMA v2.0 — Backbone + Extracted Layer + Computed Properties
// ============================================================================
//
// GRAPH LAYERS:
//
//   BACKBONE (synced by Neo4jSyncWorker):
//     :User, :ObjectType, :Net
//     :ObjectType -[:RELATES_TO]-> :ObjectType
//     :User -[:OWNS]-> :ObjectType
//
//   EXTRACTED (materialized by GraphExtractionEngine from real facet data):
//     :Segment     — real population segments from populationAnalysis.segments
//     :Property    — key schema properties from schemaAnalysis.columns/properties
//     :LinkPattern — real link patterns from relationshipTopology.linkTypes
//     :Anomaly     — detected anomalies from populationAnalysis.anomalies
//     :CrossBridge — cross-domain connections from crossTypeContext.relatedTypes
//     :DataSource  — data lineage from dataLineage
//
//   COMPUTED (calculated by GraphComputeEngine, pure Cypher, 0 AI):
//     On :ObjectType: hubScore, bridgeScore, communityId, influenceScore,
//                     healthScore, riskScore, clusterDensity
//     On :User:       graphVitals (total metrics)
//
//   LENS (projections for Canvas, managed by GraphLensEngine):
//     :Lens           — live projection config (depth, purpose, filters)
//     :Lens -[:LENS_FOCUS]-> :ObjectType (focal points of the projection)
//
// ============================================================================

export async function ensureNeo4jSchema(): Promise<void> {
  const session = getNeo4jSession('WRITE');
  try {
    // ── BACKBONE CONSTRAINTS ──
    await session.run(
      'CREATE CONSTRAINT user_id_unique IF NOT EXISTS FOR (u:User) REQUIRE u.id IS UNIQUE',
    );
    await session.run(
      'CREATE CONSTRAINT ot_id_unique IF NOT EXISTS FOR (ot:ObjectType) REQUIRE ot.id IS UNIQUE',
    );
    await session.run(
      'CREATE CONSTRAINT net_id_unique IF NOT EXISTS FOR (n:Net) REQUIRE n.id IS UNIQUE',
    );

    // ── BACKBONE INDEXES ──
    await session.run(
      'CREATE INDEX ot_user_idx IF NOT EXISTS FOR (ot:ObjectType) ON (ot.userId)',
    );
    await session.run(
      'CREATE INDEX net_user_idx IF NOT EXISTS FOR (n:Net) ON (n.userId)',
    );

    // ── EXTRACTED LAYER INDEXES ──
    // userId for tenant isolation, parentTypeId for fast traversal to parent ObjectType
    await session.run(
      'CREATE INDEX seg_user_idx IF NOT EXISTS FOR (s:Segment) ON (s.userId)',
    );
    await session.run(
      'CREATE INDEX seg_parent_idx IF NOT EXISTS FOR (s:Segment) ON (s.parentTypeId)',
    );
    await session.run(
      'CREATE INDEX prop_user_idx IF NOT EXISTS FOR (p:Property) ON (p.userId)',
    );
    await session.run(
      'CREATE INDEX prop_parent_idx IF NOT EXISTS FOR (p:Property) ON (p.parentTypeId)',
    );
    await session.run(
      'CREATE INDEX lp_user_idx IF NOT EXISTS FOR (lp:LinkPattern) ON (lp.userId)',
    );
    await session.run(
      'CREATE INDEX anom_user_idx IF NOT EXISTS FOR (a:Anomaly) ON (a.userId)',
    );
    await session.run(
      'CREATE INDEX cb_user_idx IF NOT EXISTS FOR (cb:CrossBridge) ON (cb.userId)',
    );
    await session.run(
      'CREATE INDEX ds_user_idx IF NOT EXISTS FOR (ds:DataSource) ON (ds.userId)',
    );

    // ── COMPUTED PROPERTY INDEXES ──
    // For graph queries: "find hubs", "find my community", "sort by health"
    await session.run(
      'CREATE INDEX ot_community_idx IF NOT EXISTS FOR (ot:ObjectType) ON (ot.communityId)',
    );
    await session.run(
      'CREATE INDEX ot_hub_idx IF NOT EXISTS FOR (ot:ObjectType) ON (ot.hubScore)',
    );

    // ── LENS INDEXES ──
    // For canvas projections: fast lens lookup by user and by id
    await session.run(
      'CREATE INDEX lens_user_idx IF NOT EXISTS FOR (l:Lens) ON (l.userId)',
    );
    await session.run(
      'CREATE CONSTRAINT lens_id_unique IF NOT EXISTS FOR (l:Lens) REQUIRE l.id IS UNIQUE',
    );

    logger.info('🔵 Neo4j schema v2.0 ensured (backbone + extracted + computed + lens)');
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