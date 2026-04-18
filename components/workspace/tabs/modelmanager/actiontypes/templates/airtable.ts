// ═══════════════════════════════════════════════════════════════════
// templates/airtable.ts — Connector template for Airtable
//
// 7 actions on the Record resource.  No fields are pre-seeded —
// the user decides which columns travel in each direction via the
// "Add custom column" buttons.  Service-level connection + options
// live in the connection step, not the mapping.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const airtableTemplate: ConnectorTemplate = {
  service: 'airtable',
  displayName: 'Airtable',
  description: 'Read, create, update and delete records in Airtable bases',
  category: 'spreadsheet',
  nodeNameForIcon: 'airtable',

  actions: [
    // ── 1. Create ──────────────────────────────────────────
    {
      resource: 'record',
      operation: 'create',
      displayName: 'Create a Record',
      description: 'Insert a new record — add input columns for what to send, output columns for what to read back',
      direction: 'readwrite',
      fields: [],
    },

    // ── 2. Delete ──────────────────────────────────────────
    {
      resource: 'record',
      operation: 'delete',
      displayName: 'Delete a Record',
      description: 'Remove a record — add input columns if you need to drive the identifier from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 3. Get ─────────────────────────────────────────────
    {
      resource: 'record',
      operation: 'get',
      displayName: 'Get a Record',
      description: 'Retrieve one record — add output columns for each field to capture',
      direction: 'read',
      fields: [],
    },

    // ── 4. Get Many ────────────────────────────────────────
    {
      resource: 'record',
      operation: 'getMany',
      displayName: 'Get Many Records',
      description: 'List records — add output columns for each field to capture',
      direction: 'read',
      fields: [],
    },

    // ── 5. Search ──────────────────────────────────────────
    {
      resource: 'record',
      operation: 'search',
      displayName: 'Search Records',
      description: 'Query records by formula — add output columns for each field to capture',
      direction: 'read',
      fields: [],
    },

    // ── 6. Update ──────────────────────────────────────────
    {
      resource: 'record',
      operation: 'update',
      displayName: 'Update a Record',
      description: 'Modify an existing record — add input columns for what to send, output columns for what to read back',
      direction: 'readwrite',
      fields: [],
    },

    // ── 7. Upsert ──────────────────────────────────────────
    {
      resource: 'record',
      operation: 'upsert',
      displayName: 'Create or Update a Record',
      description: 'Match by key field — add input columns for what to send, output columns for what to read back',
      direction: 'readwrite',
      fields: [],
    },
  ],
};
