// ═══════════════════════════════════════════════════════════════════
// templates/mysql.ts — Connector template for MySQL
//
// 5 actions: executeQuery, select, insert, update, delete.  No
// fields are pre-seeded — the user decides which attributes travel
// in each direction via the "Add custom column" buttons.
// `resource: ''` matches the node's top-level (resource-less)
// operation shape.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const mysqlTemplate: ConnectorTemplate = {
  service: 'mysql',
  displayName: 'MySQL',
  description: 'Read and write rows in MySQL tables — enforced schema, auto-increment PKs and ACID transactions map directly onto OT entities',
  category: 'database',
  nodeNameForIcon: 'mysql',

  actions: [
    // ── 1. Execute Query (raw SQL) ─────────────────────────
    {
      resource: '',
      operation: 'executeQuery',
      displayName: 'Execute a Query',
      description: 'Run arbitrary SQL with `?` placeholders — the power-user path for JOINs, window functions and aggregations. Add input columns for query + parameters, output columns per result column',
      direction: 'read',
      fields: [],
    },

    // ── 2. Select (builder) ────────────────────────────────
    {
      resource: '',
      operation: 'select',
      displayName: 'Select Rows',
      description: 'Fetch rows from a table without writing SQL — add input columns for table/columns/where/orderBy/limit, output columns per projected column. The friendliest read surface for OT inventory mapping',
      direction: 'read',
      fields: [],
    },

    // ── 3. Insert Rows ─────────────────────────────────────
    {
      resource: '',
      operation: 'insert',
      displayName: 'Insert Rows',
      description: 'Insert one or many rows into a table — batch-capable with optional IGNORE duplicates and LOW/HIGH priority. The executor returns a rowcount summary; for per-row auto-increment IDs, chain a follow-up SELECT',
      direction: 'write',
      fields: [],
    },

    // ── 4. Update Rows ─────────────────────────────────────
    {
      resource: '',
      operation: 'update',
      displayName: 'Update Rows',
      description: 'Update rows by an updateKey (typically the primary key) — add input columns for table/updateKey/columns/rows. Returns a rowcount summary',
      direction: 'write',
      fields: [],
    },

    // ── 5. Delete Rows ─────────────────────────────────────
    {
      resource: '',
      operation: 'delete',
      displayName: 'Delete Rows',
      description: 'Delete rows by a deleteKey (typically the primary key) — add input columns for table/deleteKey/rows. Returns a rowcount summary',
      direction: 'write',
      fields: [],
    },
  ],
};
