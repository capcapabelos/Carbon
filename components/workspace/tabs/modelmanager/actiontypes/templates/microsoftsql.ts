// ═══════════════════════════════════════════════════════════════════
// templates/microsoftsql.ts — Connector template for Microsoft SQL Server
//
// 4 actions: executeQuery, insert, update, delete.  No fields are
// pre-seeded — the user decides which attributes travel in each
// direction via the "Add custom column" buttons.  `resource: ''`
// matches the node's top-level (resource-less) operation shape.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const microsoftSqlTemplate: ConnectorTemplate = {
  service: 'mssql',
  displayName: 'Microsoft SQL Server',
  description: 'Read and write rows in SQL Server tables — relational schema isomorphic to OT entities',
  category: 'database',
  nodeNameForIcon: 'mssql',

  actions: [
    // ── 1. Execute Query ───────────────────────────────────
    {
      resource: '',
      operation: 'executeQuery',
      displayName: 'Execute a Query',
      description: 'Run arbitrary SQL (typically SELECT) against the database — add input columns for the query string and parameters, output columns per result column to feed an OT keyed on the table\'s PK',
      direction: 'read',
      fields: [],
    },

    // ── 2. Insert Rows ─────────────────────────────────────
    {
      resource: '',
      operation: 'insert',
      displayName: 'Insert Rows',
      description: 'Insert one or more rows into a table — add input columns for table/columns/rows. The executor returns a rowcount summary only (no per-row IDENTITY values); when that is needed, chain with a follow-up SELECT',
      direction: 'write',
      fields: [],
    },

    // ── 3. Update Rows ─────────────────────────────────────
    {
      resource: '',
      operation: 'update',
      displayName: 'Update Rows',
      description: 'Update rows by an updateKey (typically the primary key) — add input columns for table/updateKey/columns/rows. Returns a rowcount summary',
      direction: 'write',
      fields: [],
    },

    // ── 4. Delete Rows ─────────────────────────────────────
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
