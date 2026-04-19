// ═══════════════════════════════════════════════════════════════════
// templates/googlebigquery.ts — Connector template for Google BigQuery
//
// 2 actions on the Record resource — stream insert and SQL query.
// No fields are pre-seeded — the user decides which attributes
// travel in each direction via the "Add custom column" buttons.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const googleBigQueryTemplate: ConnectorTemplate = {
  service: 'bigquery',
  displayName: 'Google BigQuery',
  description: 'Stream-insert rows and run SQL queries against BigQuery — analytical warehouse semantics, not OLTP CRUD',
  category: 'database',
  nodeNameForIcon: 'bigquery',

  actions: [
    // ── 1. Create (Stream Insert) ──────────────────────────
    {
      resource: 'record',
      operation: 'create',
      displayName: 'Create a Row',
      description: 'Stream a row into a BigQuery table via tabledata.insertAll — add input columns for projectId/datasetId/tableId and the row payload. Append-only: no uniqueness check, no upsert semantics',
      direction: 'write',
      fields: [],
    },

    // ── 2. Get Many (SQL Query) ────────────────────────────
    {
      resource: 'record',
      operation: 'getAll',
      displayName: 'Run a SQL Query',
      description: 'Execute a BigQuery SQL query and return rows — add input columns for projectId/sqlQuery/options (dryRun, maximumBytesBilled, location), output columns per projected column. Designate a unique column as the OT\'s primary_key_column; BigQuery will not enforce it for you',
      direction: 'read',
      fields: [],
    },
  ],
};
