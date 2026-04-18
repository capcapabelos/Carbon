// ═══════════════════════════════════════════════════════════════════
// templates/awsdynamodb.ts — Connector template for AWS DynamoDB
//
// 4 actions on the Item resource.  No fields are pre-seeded — the
// user decides which attributes travel in each direction via the
// "Add custom column" buttons.  Table name and key schema live in
// the connection step, not the mapping.
//
// ── Identity note — composite keys ──
// DynamoDB uses a partition key (HASH) plus an OPTIONAL sort key
// (RANGE) to identify items.  The ObjectType schema currently
// models a single `primary_key_column`, so tables with a sort key
// need one of these workarounds until composite-key support lands:
//
//   • Simple (PK-only) tables             → map naturally
//   • PK + SK tables                       → either
//       (a) add a composite column to the OT that concatenates
//           partition and sort key (e.g. "customerId#orderId"),
//           map THAT as the PK; or
//       (b) accept that `primary_key_column` anchors on the
//           partition key and the sort key travels as a regular
//           output column — good enough when PK is unique by
//           itself in your domain.
//
// ── Update semantics ──
// The executor's `item:upsert` uses PutItem, which REPLACES the
// whole item.  There is no partial-update surface exposed today.
// This is written explicitly in the action description so the user
// doesn't assume field-level update semantics.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const awsDynamoDbTemplate: ConnectorTemplate = {
  service: 'awsdynamodb',
  displayName: 'AWS DynamoDB',
  description: 'Read, create, replace and delete items in DynamoDB tables',
  category: 'database',
  nodeNameForIcon: 'awsdynamodb',

  actions: [
    // ── 1. Create or Update (Upsert) ───────────────────────
    {
      resource: 'item',
      operation: 'upsert',
      displayName: 'Create or Update an Item',
      description: 'Put an item into the table — replaces the full item if a key match exists. Add input columns for what to send, output columns for what to read back',
      direction: 'readwrite',
      fields: [],
    },

    // ── 2. Delete ──────────────────────────────────────────
    {
      resource: 'item',
      operation: 'delete',
      displayName: 'Delete an Item',
      description: 'Remove an item by its key — add input columns to drive the key from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 3. Get ─────────────────────────────────────────────
    {
      resource: 'item',
      operation: 'get',
      displayName: 'Get an Item',
      description: 'Fetch a single item by its key — add output columns for each attribute to read',
      direction: 'read',
      fields: [],
    },

    // ── 4. Get Many ────────────────────────────────────────
    {
      resource: 'item',
      operation: 'getAll',
      displayName: 'Get Many Items',
      description: 'Query or scan the table — add output columns for each attribute to capture. Scans read every item and may be costly on large tables',
      direction: 'read',
      fields: [],
    },
  ],
};
