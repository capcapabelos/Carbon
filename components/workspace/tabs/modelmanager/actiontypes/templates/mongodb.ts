// ═══════════════════════════════════════════════════════════════════
// templates/mongodb.ts — Connector template for MongoDB
//
// 11 actions (CRUD + aggregate + search-index management).  No
// fields are pre-seeded — the user decides which attributes travel
// in each direction via the "Add custom column" buttons.
// `resource: ''` matches the node's top-level (resource-less)
// operation shape.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const mongodbTemplate: ConnectorTemplate = {
  service: 'mongodb',
  displayName: 'MongoDB',
  description: 'Read, write and aggregate documents in MongoDB collections (`_id` is the natural OT primary key; schema discipline per collection is the user\'s responsibility)',
  category: 'database',
  nodeNameForIcon: 'mongodb',

  actions: [
    // ─────────────────────────────────────────────────────────
    // CRUD
    // ─────────────────────────────────────────────────────────

    // ── 1. Find ────────────────────────────────────────────
    {
      resource: '',
      operation: 'find',
      displayName: 'Find Documents',
      description: 'Query documents with filter/sort/skip/limit/projection — add input columns for the query, output columns per field to feed an inventory OT keyed on `_id`',
      direction: 'read',
      fields: [],
    },

    // ── 2. Aggregate ───────────────────────────────────────
    {
      resource: '',
      operation: 'aggregate',
      displayName: 'Run an Aggregation Pipeline',
      description: 'Execute a MongoDB aggregation pipeline ($match / $group / $lookup / $project…) — add input columns for the pipeline stages, output columns per result field. Results are ephemeral; not typically synced back to OT as entities',
      direction: 'read',
      fields: [],
    },

    // ── 3. Insert ──────────────────────────────────────────
    {
      resource: '',
      operation: 'insert',
      displayName: 'Insert Documents',
      description: 'Insert one or many documents — add input columns for the document payload, output columns to capture the returned `insertedId` (ObjectId) or `insertedIds` array',
      direction: 'readwrite',
      fields: [],
    },

    // ── 4. Update ──────────────────────────────────────────
    {
      resource: '',
      operation: 'update',
      displayName: 'Update Documents',
      description: 'Update documents matching a filter (with optional upsert) — add input columns for filter/update/upsert, output columns to capture matchedCount/modifiedCount/upsertedId',
      direction: 'readwrite',
      fields: [],
    },

    // ── 5. Delete ──────────────────────────────────────────
    {
      resource: '',
      operation: 'delete',
      displayName: 'Delete Documents',
      description: 'Remove documents matching a filter — add input columns for the filter, output columns to capture deletedCount',
      direction: 'write',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // ATOMIC FIND-AND-*
    // ─────────────────────────────────────────────────────────

    // ── 6. Find One And Replace ────────────────────────────
    {
      resource: '',
      operation: 'findOneAndReplace',
      displayName: 'Find and Replace a Document',
      description: 'Atomically find a single document by filter and replace it — add input columns for filter/replacement/returnDocument, output columns to capture the returned document',
      direction: 'readwrite',
      fields: [],
    },

    // ── 7. Find One And Update ─────────────────────────────
    {
      resource: '',
      operation: 'findOneAndUpdate',
      displayName: 'Find and Update a Document',
      description: 'Atomically find a single document and apply update operators — add input columns for filter/update/returnDocument, output columns to capture the returned document',
      direction: 'readwrite',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // SEARCH INDEXES
    // ─────────────────────────────────────────────────────────

    // ── 8. Create Search Index ─────────────────────────────
    {
      resource: '',
      operation: 'createSearchIndex',
      displayName: 'Create a Search Index',
      description: 'Create a search (text or vector) index on a collection — add input columns for indexName/indexDefinition/indexType',
      direction: 'write',
      fields: [],
    },

    // ── 9. Drop Search Index ───────────────────────────────
    {
      resource: '',
      operation: 'dropSearchIndex',
      displayName: 'Drop a Search Index',
      description: 'Remove a search index by name — add input columns to drive the indexName from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 10. List Search Indexes ────────────────────────────
    {
      resource: '',
      operation: 'listSearchIndexes',
      displayName: 'List Search Indexes',
      description: 'Enumerate search indexes on a collection (optionally filter by name) — add output columns per index definition to feed an index-inventory OT',
      direction: 'read',
      fields: [],
    },

    // ── 11. Update Search Index ────────────────────────────
    {
      resource: '',
      operation: 'updateSearchIndex',
      displayName: 'Update a Search Index',
      description: 'Modify the definition of an existing search index — add input columns for indexName/indexDefinition',
      direction: 'write',
      fields: [],
    },
  ],
};
