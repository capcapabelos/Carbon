// ═══════════════════════════════════════════════════════════════════
// templates/supabase.ts — Connector template for Supabase
//
// 5 actions on the Row resource: create, delete, get, getAll, update.
// Connection config (schema, tableId, filter type, pagination) is
// configured in the connection step — this template is pure data
// mapping between OT properties and table rows.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate, TemplateField } from './types';

// ── Row identifier (structural data — always maps to an OT property) ──

const rowIdInput: TemplateField = {
  key: 'rowId',
  displayName: 'Row ID',
  type: 'string',
  required: true,
  direction: 'input',
  description: 'Primary key value used to locate the row',
  placeholder: 'e.g. OT primary key',
  compatibleOntologyTypes: ['text', 'uuid', 'number'],
};

const rowIdOutput: TemplateField = {
  key: 'id',
  displayName: 'Row ID',
  type: 'string',
  required: false,
  direction: 'output',
  description: 'The primary key of the row returned by Supabase',
  compatibleOntologyTypes: ['text', 'uuid', 'number'],
};

// ═════════════════════════════════════════════════════════════════
// TEMPLATE — 5 actions, pure data mapping only
// ═════════════════════════════════════════════════════════════════

export const supabaseTemplate: ConnectorTemplate = {
  service: 'supabase',
  displayName: 'Supabase',
  description: 'Read, create, update and delete rows in Supabase tables',
  category: 'database',
  nodeNameForIcon: 'supabase',

  actions: [
    // ── 1. Create ──────────────────────────────────────────
    // User adds one input field per table column to populate.
    // Output: the row's primary key — user can also add more columns
    // to capture via custom output fields.
    {
      resource: 'row',
      operation: 'create',
      displayName: 'Create a Row',
      description: 'Insert a new row — add one input field per column you want to set',
      direction: 'write',
      fields: [
        rowIdOutput,
      ],
    },

    // ── 2. Delete ──────────────────────────────────────────
    // Only needs the row identifier.  Output is fixed (confirmation).
    {
      resource: 'row',
      operation: 'delete',
      displayName: 'Delete a Row',
      description: 'Remove a row — map its primary key from an OT property',
      direction: 'write',
      fields: [
        rowIdInput,
      ],
      constraints: {
        fixedInputSchema: true,
        fixedOutputSchema: true,
      },
    },

    // ── 3. Get ─────────────────────────────────────────────
    // Input: row identifier. Output: user adds columns to capture.
    {
      resource: 'row',
      operation: 'get',
      displayName: 'Get a Row',
      description: 'Fetch a single row — add output fields for each column to read',
      direction: 'read',
      fields: [
        rowIdInput,
        rowIdOutput,
      ],
      constraints: {
        fixedInputSchema: true,
      },
    },

    // ── 4. Get Many ────────────────────────────────────────
    // No structural input — filters / pagination live in connection
    // config. User adds output fields for each column to capture.
    {
      resource: 'row',
      operation: 'getAll',
      displayName: 'Get Many Rows',
      description: 'List rows — add output fields for each column to capture',
      direction: 'read',
      fields: [
        rowIdOutput,
      ],
      constraints: {
        fixedInputSchema: true,
      },
    },

    // ── 5. Update ──────────────────────────────────────────
    // Input: row identifier + user adds columns to modify.
    // Output: the row's primary key echo + any custom columns.
    {
      resource: 'row',
      operation: 'update',
      displayName: 'Update a Row',
      description: 'Modify an existing row — add one input field per column to update',
      direction: 'write',
      fields: [
        rowIdInput,
        rowIdOutput,
      ],
    },
  ],
};
