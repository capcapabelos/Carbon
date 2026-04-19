// ═══════════════════════════════════════════════════════════════════
// templates/postgres.ts — Connector template for PostgreSQL
//
// 6 actions: executeQuery, select, insert, update, delete, upsert.
// No fields are pre-seeded — the user decides which attributes
// travel in each direction via the "Add custom column" buttons.
// `resource: ''` matches the node's top-level (resource-less)
// operation shape.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const postgresTemplate: ConnectorTemplate = {
  service: 'postgres',
  displayName: 'PostgreSQL',
  description: 'Read and write rows in PostgreSQL — native ON CONFLICT upsert, JSONB support and enforced schema make it the cleanest OT mirror in the RDBMS catalogue',
  category: 'database',
  nodeNameForIcon: 'postgres',

  actions: [
    // ── 1. Execute Query (raw SQL + parameterized) ─────────
    {
      resource: '',
      operation: 'executeQuery',
      displayName: 'Execute a Query',
      description: 'Run arbitrary SQL with `$1, $2` parameterized placeholders — the power-user path for CTEs, window functions, JSONB operators (`@>`, `->>`), array operators (`ANY`, `@>`) and recursive queries',
      direction: 'read',
      fields: [],
    },

    // ── 2. Select (builder) ────────────────────────────────
    {
      resource: '',
      operation: 'select',
      displayName: 'Select Rows',
      description: 'Fetch rows without writing SQL — add input columns for schema/table/where/orderBy/limit, output columns per projected column. The friendliest read surface for OT inventory',
      direction: 'read',
      fields: [],
    },

    // ── 3. Insert Rows ─────────────────────────────────────
    {
      resource: '',
      operation: 'insert',
      displayName: 'Insert Rows',
      description: 'Insert one or many rows into a table — add input columns for schema/table and row data. Returns a rowcount summary today; a future executor enhancement to use `INSERT ... RETURNING *` would upgrade this to readwrite and capture server-generated ids, timestamps and computed columns',
      direction: 'write',
      fields: [],
    },

    // ── 4. Update Rows ─────────────────────────────────────
    {
      resource: '',
      operation: 'update',
      displayName: 'Update Rows',
      description: 'Update rows by WHERE clause — add input columns for schema/table/where/data. Returns a rowcount summary',
      direction: 'write',
      fields: [],
    },

    // ── 5. Delete Rows ─────────────────────────────────────
    {
      resource: '',
      operation: 'delete',
      displayName: 'Delete Rows',
      description: 'Delete rows by WHERE clause — add input columns for schema/table/where. Returns a rowcount summary',
      direction: 'write',
      fields: [],
    },

    // ── 6. Upsert (native ON CONFLICT) ─────────────────────
    {
      resource: '',
      operation: 'upsert',
      displayName: 'Upsert Rows',
      description: 'Atomic match-or-insert via Postgres `INSERT ... ON CONFLICT DO UPDATE` — the cleanest native upsert primitive in the catalogue. Add input columns for schema/table/conflictColumns/data',
      direction: 'write',
      fields: [],
    },
  ],
};
