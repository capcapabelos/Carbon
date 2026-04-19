// ═══════════════════════════════════════════════════════════════════
// templates/googlesheets.ts — Connector template for Google Sheets
//
// 10 actions across two resources — Document (spreadsheet-level) and
// Sheet (tab/row-level).  No fields are pre-seeded — the user
// decides which attributes travel in each direction via the
// "Add custom column" buttons.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const googleSheetsTemplate: ConnectorTemplate = {
  service: 'sheets',
  displayName: 'Google Sheets',
  description: 'Read, append, update and upsert rows in Google Sheets; manage spreadsheets and tabs',
  category: 'spreadsheet',
  nodeNameForIcon: 'sheets',

  actions: [
    // ─────────────────────────────────────────────────────────
    // DOCUMENT (spreadsheet)
    // ─────────────────────────────────────────────────────────

    // ── 1. Create Spreadsheet ──────────────────────────────
    {
      resource: 'document',
      operation: 'create',
      displayName: 'Create a Spreadsheet',
      description: 'Create a new spreadsheet — add input columns for title/locale, output columns to capture the returned spreadsheetId and url',
      direction: 'readwrite',
      fields: [],
    },

    // ── 2. Delete Spreadsheet ──────────────────────────────
    {
      resource: 'document',
      operation: 'delete',
      displayName: 'Delete a Spreadsheet',
      description: 'Remove a spreadsheet by documentId — add input columns to drive the id from upstream data',
      direction: 'write',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // SHEET (tab / rows)
    // ─────────────────────────────────────────────────────────

    // ── 3. Append Row ──────────────────────────────────────
    {
      resource: 'sheet',
      operation: 'append',
      displayName: 'Append a Row',
      description: 'Append a row to the end of a sheet — add input columns for documentId/sheetName and row values, output columns to capture the updated range',
      direction: 'readwrite',
      fields: [],
    },

    // ── 4. Append or Update Row ────────────────────────────
    {
      resource: 'sheet',
      operation: 'appendOrUpdate',
      displayName: 'Append or Update a Row',
      description: 'Upsert a row using matchColumn — add input columns for matchColumn and row values. This is the natural bridge between an OT primary_key_column and sheet identity',
      direction: 'readwrite',
      fields: [],
    },

    // ── 5. Update Row ──────────────────────────────────────
    {
      resource: 'sheet',
      operation: 'update',
      displayName: 'Update a Row',
      description: 'Overwrite a specific range or row — add input columns for documentId/sheetName/range and the new values',
      direction: 'readwrite',
      fields: [],
    },

    // ── 6. Read Sheet ──────────────────────────────────────
    {
      resource: 'sheet',
      operation: 'read',
      displayName: 'Read a Sheet',
      description: 'Fetch rows from a sheet as header-keyed objects — add output columns for each header field to feed an inventory OT',
      direction: 'read',
      fields: [],
    },

    // ── 7. Clear Sheet ─────────────────────────────────────
    {
      resource: 'sheet',
      operation: 'clear',
      displayName: 'Clear a Sheet',
      description: 'Blank all values in a sheet — add input columns to drive documentId/sheetName/range from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 8. Create Sheet (Tab) ──────────────────────────────
    {
      resource: 'sheet',
      operation: 'create',
      displayName: 'Create a Sheet',
      description: 'Add a new tab to a spreadsheet — add input columns for documentId/title, output columns to capture the returned sheetId',
      direction: 'readwrite',
      fields: [],
    },

    // ── 9. Delete Sheet (Tab) ──────────────────────────────
    {
      resource: 'sheet',
      operation: 'delete',
      displayName: 'Delete a Sheet',
      description: 'Remove a tab from a spreadsheet — add input columns to drive documentId/sheetName from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 10. Remove Rows / Columns ──────────────────────────
    {
      resource: 'sheet',
      operation: 'remove',
      displayName: 'Remove Rows or Columns',
      description: 'Delete a row or column index range within a sheet — add input columns for documentId/sheetName/dimension/startIndex/endIndex',
      direction: 'write',
      fields: [],
    },
  ],
};
