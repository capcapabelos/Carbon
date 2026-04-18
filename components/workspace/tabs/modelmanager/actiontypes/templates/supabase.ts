// ═══════════════════════════════════════════════════════════════════
// templates/supabase.ts — Connector template for Supabase
//
// 5 actions on the Row resource.  No fields are pre-seeded — the
// user decides which columns travel in each direction via the
// "Add custom column" buttons.  Connection config (schema, tableId,
// filter type, pagination) lives in the connection step.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const supabaseTemplate: ConnectorTemplate = {
  service: 'supabase',
  displayName: 'Supabase',
  description: 'Read, create, update and delete rows in Supabase tables',
  category: 'database',
  nodeNameForIcon: 'supabase',

  actions: [
    // ── 1. Create ──────────────────────────────────────────
    {
      resource: 'row',
      operation: 'create',
      displayName: 'Create a Row',
      description: 'Insert a new row — add input columns for what to send, output columns for what to read back',
      direction: 'readwrite',
      fields: [],
    },

    // ── 2. Delete ──────────────────────────────────────────
    {
      resource: 'row',
      operation: 'delete',
      displayName: 'Delete a Row',
      description: 'Remove a row — add input columns if you need to drive the identifier from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 3. Get ─────────────────────────────────────────────
    {
      resource: 'row',
      operation: 'get',
      displayName: 'Get a Row',
      description: 'Fetch a single row — add output columns for each field to read',
      direction: 'read',
      fields: [],
    },

    // ── 4. Get Many ────────────────────────────────────────
    {
      resource: 'row',
      operation: 'getAll',
      displayName: 'Get Many Rows',
      description: 'List rows — add output columns for each field to capture',
      direction: 'read',
      fields: [],
    },

    // ── 5. Update ──────────────────────────────────────────
    {
      resource: 'row',
      operation: 'update',
      displayName: 'Update a Row',
      description: 'Modify an existing row — add input columns for what to send, output columns for what to read back',
      direction: 'readwrite',
      fields: [],
    },
  ],
};
