// lib/triggers/adapters/postgres.adapter.ts
// ============================================================================
// Postgres Trigger Adapter — polls for row changes via SQL query
// Supports two modes:
//   - createTrigger: SELECT * FROM {table} WHERE {timestamp_col} > {lastCheck}
//   - listenTrigger: Not supported via polling (needs persistent connection)
// ============================================================================

import type { TriggerAdapter } from '../types';

export const postgresTriggerAdapter: TriggerAdapter = {
  name: 'Postgres',
  mode: 'polling',
  serviceType: 'postgres',
  pollingInterval: 60_000, // 1 minute

  async poll({ credentials, nodeParams, lastPollState }) {
    const host = credentials.host || 'localhost';
    const port = credentials.port || 5432;
    const database = credentials.database || 'postgres';
    const user = credentials.user || 'postgres';
    const password = credentials.password || '';
    const ssl = credentials.ssl || 'disable';

    const triggerMode = nodeParams.triggerMode || 'createTrigger';

    // listenTrigger mode requires persistent connection — not supported via polling
    if (triggerMode === 'listenTrigger') {
      return {
        items: [],
        pollState: {
          ...lastPollState,
          note: 'LISTEN/NOTIFY mode requires persistent connection. Use createTrigger mode for polling.',
        },
      };
    }

    // createTrigger mode — poll for new/updated rows
    const schema = nodeParams.schema || 'public';
    const tableName = nodeParams.tableName || '';
    const firesOn = nodeParams.firesOn || 'INSERT';

    if (!tableName) {
      return { items: [], pollState: lastPollState };
    }

    // Build connection string for the internal API
    const lastCheckTime = lastPollState?.lastCheckTime || new Date(Date.now() - 120_000).toISOString();

    // Determine the timestamp column to filter by
    // Common conventions: created_at (INSERT), updated_at (UPDATE), deleted_at (DELETE)
    const timestampCol = firesOn === 'INSERT' ? 'created_at'
      : firesOn === 'DELETE' ? 'deleted_at'
      : 'updated_at';

    try {
      // Use our internal execute API to run the SQL query
      // This goes through the postgres executor which already handles connections
      const res = await fetch(`${getInternalUrl()}/api/integrations/execute`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-User-Id': credentials._userId || 'system',
        },
        body: JSON.stringify({
          nodeType: 'postgres',
          resource: 'database',
          operation: 'executeQuery',
          parameters: {
            operation: 'executeQuery',
            query: `SELECT * FROM "${schema}"."${tableName}" WHERE "${timestampCol}" > '${lastCheckTime}' ORDER BY "${timestampCol}" DESC LIMIT 100`,
          },
        }),
      });

      if (!res.ok) {
        const err = await res.text();
        console.error(`[postgres-trigger] Query failed: ${err}`);
        return { items: [], pollState: { lastCheckTime: new Date().toISOString() } };
      }

      const result = await res.json();
      const rows = Array.isArray(result.data) ? result.data : [];

      return {
        items: rows,
        pollState: { lastCheckTime: new Date().toISOString() },
      };
    } catch (err: any) {
      console.error(`[postgres-trigger] Poll error: ${err.message}`);
      return { items: [], pollState: { lastCheckTime: new Date().toISOString() } };
    }
  },
};

function getInternalUrl(): string {
  if (process.env.NEXT_PUBLIC_APP_URL) return process.env.NEXT_PUBLIC_APP_URL;
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return 'http://localhost:3000';
}
