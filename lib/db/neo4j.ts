// lib/db/neo4j.ts
// ═══════════════════════════════════════════════════════════════════
// Neo4j Stub — v12.0: No-op shim for legacy engines
// ═══════════════════════════════════════════════════════════════════
//
// Neo4j has been removed from the data pipeline. This stub keeps
// legacy engine files (lib/neo4j/graph-*.ts) from crashing at import
// time. All functions log a warning and return empty results.
//
// These engines will be refactored or removed in future iterations.
// ═══════════════════════════════════════════════════════════════════

const WARN = '[neo4j-stub] Neo4j has been removed. This call is a no-op.';

/** No-op query — returns empty array */
export async function neo4jQuery<T = any>(
  _query: string,
  _params?: Record<string, any>,
  _mode?: 'READ' | 'WRITE',
): Promise<T[]> {
  console.warn(WARN);
  return [] as unknown as T[];
}

/** No-op transaction */
export async function neo4jTransaction(
  _queries: Array<{ query?: string; cypher?: string; params?: Record<string, any> }>,
): Promise<void> {
  console.warn(WARN);
}

/** No-op session — returns a mock with run() and close() */
export function getNeo4jSession(_mode?: 'READ' | 'WRITE'): any {
  return {
    run: async () => ({ records: [] }),
    close: async () => {},
    beginTransaction: () => ({
      run: async () => ({ records: [], summary: {} }),
      commit: async () => {},
      rollback: async () => {},
    }),
  };
}

/** No-op driver close */
export async function closeNeo4jDriver(): Promise<void> {}

/** No-op health check */
export async function neo4jHealthCheck(): Promise<boolean> {
  return false;
}
