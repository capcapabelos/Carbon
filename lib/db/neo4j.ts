// lib/db/neo4j.ts
/**
 * Neo4j Aura Driver — Singleton Connection Manager
 *
 * Mirrors the redis.ts pattern:
 * - Lazy singleton initialization
 * - Graceful shutdown
 * - Health check
 * - Session factory for transactions
 *
 * ENVIRONMENT VARIABLES:
 *   NEO4J_URI          — bolt+s:// or neo4j+s:// URI
 *   NEO4J_USERNAME      — typically "neo4j"
 *   NEO4J_PASSWORD      — instance password
 *   NEO4J_DATABASE      — typically "neo4j"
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

/**
 * Get a Neo4j session for read/write operations.
 * ALWAYS close the session after use (try/finally).
 */
export function getNeo4jSession(mode: 'READ' | 'WRITE' = 'WRITE'): Session {
  return getDriver().session({
    database: NEO4J_DATABASE,
    defaultAccessMode: mode === 'READ' ? neo4j.session.READ : neo4j.session.WRITE,
  });
}

/**
 * Execute a single Cypher query with automatic session management.
 * For simple one-shot queries — avoids manual session open/close.
 */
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

/**
 * Execute multiple Cypher statements in a single transaction.
 * Rolls back on any failure.
 */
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
// SCHEMA SETUP — Run once on first deploy
// ============================================================================

/**
 * Create constraints and indexes for optimal query performance.
 * Idempotent — safe to call multiple times.
 */
export async function ensureNeo4jSchema(): Promise<void> {
  const session = getNeo4jSession('WRITE');
  try {
    // Unique constraints
    await session.run(
      'CREATE CONSTRAINT user_id_unique IF NOT EXISTS FOR (u:User) REQUIRE u.id IS UNIQUE',
    );
    await session.run(
      'CREATE CONSTRAINT object_type_id_unique IF NOT EXISTS FOR (ot:ObjectType) REQUIRE ot.id IS UNIQUE',
    );
    await session.run(
      'CREATE CONSTRAINT net_id_unique IF NOT EXISTS FOR (n:Net) REQUIRE n.id IS UNIQUE',
    );

    // Indexes for tenant queries
    await session.run(
      'CREATE INDEX object_type_user_idx IF NOT EXISTS FOR (ot:ObjectType) ON (ot.userId)',
    );
    await session.run(
      'CREATE INDEX net_user_idx IF NOT EXISTS FOR (n:Net) ON (n.userId)',
    );

    logger.info('🔵 Neo4j schema constraints ensured');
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