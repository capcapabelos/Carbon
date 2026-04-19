// ═══════════════════════════════════════════════════════════════════
// templates/oracle.ts — Connector template for Oracle Database
//
// 7 actions: executeQuery, select, insert, update, delete, upsert,
// callProcedure.  No fields are pre-seeded — the user decides which
// attributes travel in each direction via the "Add custom column"
// buttons.  `resource: ''` matches the node's top-level
// (resource-less) operation shape.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const oracleTemplate: ConnectorTemplate = {
  service: 'oracle',
  displayName: 'Oracle Database',
  description: 'Read and write rows in Oracle tables with native MERGE upsert and PL/SQL stored-procedure invocation — the enterprise-legacy RDBMS bridge',
  category: 'database',
  nodeNameForIcon: 'oracle',

  actions: [
    // ── 1. Execute Query (raw SQL + bind vars) ─────────────
    {
      resource: '',
      operation: 'executeQuery',
      displayName: 'Execute a Query',
      description: 'Run arbitrary SQL with Oracle `:param` bind variables — the power-user path for JOINs, analytical functions and multi-table queries. Add input columns for query + parameters',
      direction: 'read',
      fields: [],
    },

    // ── 2. Select (builder) ────────────────────────────────
    {
      resource: '',
      operation: 'select',
      displayName: 'Select Rows',
      description: 'Fetch rows without writing SQL — add input columns for schema/table/where/orderBy/limit, output columns per projected column. Friendliest read surface for OT inventory',
      direction: 'read',
      fields: [],
    },

    // ── 3. Insert Rows ─────────────────────────────────────
    {
      resource: '',
      operation: 'insert',
      displayName: 'Insert Rows',
      description: 'Insert rows into a table — add input columns for schema/table and row data (JSON object). Returns a rowcount summary (autoCommit toggle controls transactional behaviour)',
      direction: 'write',
      fields: [],
    },

    // ── 4. Update Rows ─────────────────────────────────────
    {
      resource: '',
      operation: 'update',
      displayName: 'Update Rows',
      description: 'Update rows in a table (WHERE conditions required) — add input columns for schema/table/where/data. Returns a rowcount summary',
      direction: 'write',
      fields: [],
    },

    // ── 5. Delete Rows ─────────────────────────────────────
    {
      resource: '',
      operation: 'delete',
      displayName: 'Delete Rows',
      description: 'Delete rows from a table (WHERE conditions required) — add input columns for schema/table/where. Returns a rowcount summary',
      direction: 'write',
      fields: [],
    },

    // ── 6. Upsert (native MERGE) ───────────────────────────
    {
      resource: '',
      operation: 'upsert',
      displayName: 'Upsert Rows',
      description: 'Atomic match-or-insert via Oracle native MERGE — add input columns for schema/table/matchColumns/data. The cleanest bidirectional-sync surface in the database catalogue (no INSERT-ON-DUPLICATE-KEY workaround)',
      direction: 'write',
      fields: [],
    },

    // ── 7. Call Procedure (PL/SQL) ─────────────────────────
    {
      resource: '',
      operation: 'callProcedure',
      displayName: 'Call a Stored Procedure',
      description: 'Invoke a PL/SQL stored procedure — add input columns for procedureName + args, output columns to capture OUT bind variables (server-computed values). The natural bridge to decades of enterprise PL/SQL business logic',
      direction: 'readwrite',
      fields: [],
    },
  ],
};
