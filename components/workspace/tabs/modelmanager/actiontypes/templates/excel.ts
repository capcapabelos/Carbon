// ═══════════════════════════════════════════════════════════════════
// templates/excel.ts — Connector template for Microsoft Excel 365
//
// 16 actions across three resources — Workbook, Worksheet and
// Table — via Microsoft Graph.  Tables are Excel's schema-aware
// ranges and the preferred OT binding surface (closer to a database
// table than a plain Worksheet range).  No fields are pre-seeded —
// the user decides which attributes travel in each direction via
// the "Add custom column" buttons.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const excelTemplate: ConnectorTemplate = {
  service: 'excel',
  displayName: 'Microsoft Excel 365',
  description: 'Read, append, update and upsert rows in Excel workbooks — prefer Tables (schema-aware) over plain Worksheet ranges for ontology bindings',
  category: 'spreadsheet',
  nodeNameForIcon: 'excel',

  actions: [
    // ─────────────────────────────────────────────────────────
    // WORKBOOK
    // ─────────────────────────────────────────────────────────

    // ── 1. Add Worksheet ───────────────────────────────────
    {
      resource: 'workbook',
      operation: 'addWorksheet',
      displayName: 'Add a Worksheet',
      description: 'Create a new worksheet tab in a workbook — add input columns for workbookId/name, output columns to capture the returned worksheet id',
      direction: 'readwrite',
      fields: [],
    },

    // ── 2. Get Many Workbooks ──────────────────────────────
    {
      resource: 'workbook',
      operation: 'getAll',
      displayName: 'Get Many Workbooks',
      description: 'List Excel (`.xlsx`) files in the user\'s OneDrive — add output columns per workbook field to feed an inventory OT keyed on driveItem id',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // WORKSHEET — plain range ops (no schema)
    // ─────────────────────────────────────────────────────────

    // ── 3. Append Rows ─────────────────────────────────────
    {
      resource: 'worksheet',
      operation: 'append',
      displayName: 'Append Rows to a Worksheet',
      description: 'Append rows at the end of a worksheet (position auto-calculated from usedRange) — add input columns for workbookId/worksheet/values, output columns to capture the written range',
      direction: 'readwrite',
      fields: [],
    },

    // ── 4. Clear Worksheet ─────────────────────────────────
    {
      resource: 'worksheet',
      operation: 'clear',
      displayName: 'Clear a Worksheet',
      description: 'Clear an entire worksheet or a specific A1 range — add input columns to drive workbookId/worksheet/range from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 5. Delete Worksheet ────────────────────────────────
    {
      resource: 'worksheet',
      operation: 'delete',
      displayName: 'Delete a Worksheet',
      description: 'Remove a worksheet from a workbook — add input columns to drive workbookId/worksheet from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 6. Get Many Worksheets ─────────────────────────────
    {
      resource: 'worksheet',
      operation: 'getAll',
      displayName: 'Get Many Worksheets',
      description: 'List worksheets in a workbook — add output columns per worksheet field to feed a catalog OT',
      direction: 'read',
      fields: [],
    },

    // ── 7. Read Rows ───────────────────────────────────────
    {
      resource: 'worksheet',
      operation: 'readRows',
      displayName: 'Read Rows from a Worksheet',
      description: 'Fetch rows as header-keyed objects — add output columns per header field. If the sheet has a Table, prefer `table:getRows` instead for schema fidelity',
      direction: 'read',
      fields: [],
    },

    // ── 8. Update Rows ─────────────────────────────────────
    {
      resource: 'worksheet',
      operation: 'update',
      displayName: 'Update Rows in a Worksheet',
      description: 'Match a row by column value and overwrite its cells — add input columns for match+values, output columns to capture the refreshed range',
      direction: 'readwrite',
      fields: [],
    },

    // ── 9. Upsert Row ──────────────────────────────────────
    {
      resource: 'worksheet',
      operation: 'upsert',
      displayName: 'Append or Update a Row',
      description: 'Match by a user-designated ID column — update if found, append if not. Natural bridge between an OT `primary_key_column` and worksheet identity (same pattern as Google Sheets `appendOrUpdate`)',
      direction: 'readwrite',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // TABLE — schema-aware, preferred for OT bindings
    // ─────────────────────────────────────────────────────────

    // ── 10. Add Row to Table ───────────────────────────────
    {
      resource: 'table',
      operation: 'addRow',
      displayName: 'Add a Row to a Table',
      description: 'Append a row to an Excel Table — add input columns for table/values, output columns to capture the returned row values and index',
      direction: 'readwrite',
      fields: [],
    },

    // ── 11. Convert Table to Range ─────────────────────────
    {
      resource: 'table',
      operation: 'convertToRange',
      displayName: 'Convert a Table to a Range',
      description: 'Demote a Table to a plain range (loses structure and schema metadata — irreversible via this op). Add input columns to drive the table identifier from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 12. Delete Row from Table ──────────────────────────
    {
      resource: 'table',
      operation: 'deleteRow',
      displayName: 'Delete a Row from a Table',
      description: 'Remove a row by positional index within a Table — add input columns for table/rowIndex',
      direction: 'write',
      fields: [],
    },

    // ── 13. Get Many Tables ────────────────────────────────
    {
      resource: 'table',
      operation: 'getAll',
      displayName: 'Get Many Tables',
      description: 'List Tables in a worksheet — add output columns per Table field to feed a table-catalog OT',
      direction: 'read',
      fields: [],
    },

    // ── 14. Get Table Columns ──────────────────────────────
    {
      resource: 'table',
      operation: 'getColumns',
      displayName: 'Get Table Columns',
      description: 'Fetch the column definitions (names + types) of a Table — use the returned schema to drive dynamic field mapping on addRow / lookup',
      direction: 'read',
      fields: [],
    },

    // ── 15. Get Table Rows ─────────────────────────────────
    {
      resource: 'table',
      operation: 'getRows',
      displayName: 'Get Table Rows',
      description: 'Fetch rows from a Table — this is the canonical ontology-sync action for Excel structured data. Add output columns per Table column; PK = user-designated ID column',
      direction: 'read',
      fields: [],
    },

    // ── 16. Lookup Rows in Table ───────────────────────────
    {
      resource: 'table',
      operation: 'lookup',
      displayName: 'Lookup Rows in a Table',
      description: 'Find rows matching a column value (single or multi-match) — add input columns for the match criteria, output columns per Table column',
      direction: 'read',
      fields: [],
    },
  ],
};
