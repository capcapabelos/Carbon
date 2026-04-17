// ═══════════════════════════════════════════════════════════════════
// templates/airtable.ts — Connector template for Airtable
//
// 7 actions on the Record resource.  Only DATA fields live here —
// connection params (base, table, credentials) and API options
// (typecast, limit, view, sort) are configured in the connection
// step, not in the mapping step.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate, TemplateField } from './types';

// ── Record identifier (structural data — always maps to OT) ─────

const recordIdInput: TemplateField = {
  key: 'recordId',
  displayName: 'Record ID',
  type: 'string',
  required: true,
  direction: 'input',
  description: 'Unique Airtable record identifier',
  placeholder: 'recXXXXXXXXXXXXXX',
  compatibleOntologyTypes: ['text', 'uuid'],
};

const recordIdOutput: TemplateField = {
  key: 'id',
  displayName: 'Record ID',
  type: 'string',
  required: false,
  direction: 'output',
  description: 'The ID returned by Airtable for this record',
  compatibleOntologyTypes: ['text', 'uuid'],
};

const createdTimeOutput: TemplateField = {
  key: 'createdTime',
  displayName: 'Created Time',
  type: 'datetime',
  required: false,
  direction: 'output',
  description: 'Timestamp of record creation',
  compatibleOntologyTypes: ['datetime', 'date'],
  transformHint: 'iso8601_to_datetime',
};

// ── Upsert-specific ─────────────────────────────────────────────

const matchField: TemplateField = {
  key: 'matchField',
  displayName: 'Match Field',
  type: 'string',
  required: true,
  direction: 'input',
  description: 'Airtable column name used to find an existing record',
  placeholder: 'Email',
  compatibleOntologyTypes: ['text'],
};

// ── Search-specific ─────────────────────────────────────────────

const formulaField: TemplateField = {
  key: 'filterByFormula',
  displayName: 'Formula',
  type: 'string',
  required: true,
  direction: 'input',
  description: 'Airtable formula expression to filter records',
  placeholder: "{Name}='Acme Corp'",
  compatibleOntologyTypes: ['text'],
};

// ═════════════════════════════════════════════════════════════════
// TEMPLATE — 7 actions, pure data mapping only
// ═════════════════════════════════════════════════════════════════

export const airtableTemplate: ConnectorTemplate = {
  service: 'airtable',
  displayName: 'Airtable',
  description: 'Read, create, update and delete records in Airtable bases',
  category: 'spreadsheet',
  nodeNameForIcon: 'airtable',

  actions: [
    // ── 1. Create ──────────────────────────────────────────
    // User adds one input field per Airtable column to populate.
    // Output: Airtable returns the new record's id + timestamp.
    {
      resource: 'record',
      operation: 'create',
      displayName: 'Create a Record',
      description: 'Add one input field per Airtable column you want to set',
      direction: 'write',
      fields: [
        recordIdOutput,
        createdTimeOutput,
      ],
      constraints: {
        fixedOutputSchema: true,
      },
    },

    // ── 2. Delete ──────────────────────────────────────────
    // Only needs the Record ID to identify what to delete.
    {
      resource: 'record',
      operation: 'delete',
      displayName: 'Delete a Record',
      description: 'Remove a record — map its ID from an OT property',
      direction: 'write',
      fields: [
        recordIdInput,
      ],
      constraints: {
        fixedInputSchema: true,
        fixedOutputSchema: true,
      },
    },

    // ── 3. Get ─────────────────────────────────────────────
    // Input: record ID. Output: user adds fields to capture.
    {
      resource: 'record',
      operation: 'get',
      displayName: 'Get a Record',
      description: 'Add output fields for each Airtable column to read',
      direction: 'read',
      fields: [
        recordIdInput,
        recordIdOutput,
        createdTimeOutput,
      ],
      constraints: {
        fixedInputSchema: true,
      },
    },

    // ── 4. Get Many ────────────────────────────────────────
    // No structural input — query params are in connection config.
    // Output: user adds columns to read.
    {
      resource: 'record',
      operation: 'getMany',
      displayName: 'Get Many Records',
      description: 'Add output fields for each Airtable column to capture',
      direction: 'read',
      fields: [
        recordIdOutput,
        createdTimeOutput,
      ],
      constraints: {
        fixedInputSchema: true,
      },
    },

    // ── 5. Search ──────────────────────────────────────────
    // Formula is a data input (comes from OT or is composed).
    // Output: user adds columns to read.
    {
      resource: 'record',
      operation: 'search',
      displayName: 'Search Records',
      description: 'Query by formula — add output fields for each column to capture',
      direction: 'read',
      fields: [
        formulaField,
        recordIdOutput,
        createdTimeOutput,
      ],
      constraints: {
        fixedInputSchema: true,
      },
    },

    // ── 6. Update ──────────────────────────────────────────
    // Record ID identifies the target, user adds columns to update.
    {
      resource: 'record',
      operation: 'update',
      displayName: 'Update a Record',
      description: 'Add one input field per column to update',
      direction: 'write',
      fields: [
        recordIdInput,
        recordIdOutput,
        createdTimeOutput,
      ],
      constraints: {
        fixedOutputSchema: true,
      },
    },

    // ── 7. Upsert ──────────────────────────────────────────
    // Match field identifies the key, user adds data columns.
    {
      resource: 'record',
      operation: 'upsert',
      displayName: 'Create or Update a Record',
      description: 'Match by key field — add input fields for each column to set',
      direction: 'readwrite',
      fields: [
        matchField,
        recordIdOutput,
        createdTimeOutput,
      ],
      constraints: {
        fixedOutputSchema: true,
      },
    },
  ],
};
