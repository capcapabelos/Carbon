// ═══════════════════════════════════════════════════════════════════
// lib/services/airtable/template.ts
//
// Enriched Airtable template — 7 actions with all endpoint-level
// request params and response fields populated.
//
// Scope of what lives here (STATIC):
//   · Endpoint params: base, table, recordId, typecast, view,
//     filterByFormula, fieldsToMergeOn, limit.
//   · Response metadata: id, createdTime, deleted.
//
// Scope of what does NOT live here (DYNAMIC, Phase B):
//   · The `fields` dict — per-user-table column set, must be fetched
//     via /meta/bases/{baseId}/tables with the user's credentials.
//
// Every field carries a `nativeType` pointing at the Airtable native
// type descriptor registry (./nativeTypes.ts) for compat + rendering.
// ═══════════════════════════════════════════════════════════════════

import type {
  ConnectorTemplate,
  TemplateField,
} from '@/components/workspace/tabs/modelmanager/actiontypes/templates/types';

const AT = 'airtable:';

// ────────────────────────────────────────────────────────────────────
// Shared endpoint fields (kept DRY — Airtable uses the same base +
// table locator shape on every action)
// ────────────────────────────────────────────────────────────────────

const baseField: TemplateField = {
  key:         'base',
  displayName: 'Base',
  type:        'string',
  required:    true,
  direction:   'input',
  description: 'The Airtable base that contains the table.',
  placeholder: 'appXXXXXXXXXXXXXX',
  nativeType:  `${AT}baseLocator`,
};

const tableField: TemplateField = {
  key:         'table',
  displayName: 'Table',
  type:        'string',
  required:    true,
  direction:   'input',
  description: 'The table within the base.',
  placeholder: 'tblXXXXXXXXXXXXXX',
  nativeType:  `${AT}tableLocator`,
};

const recordIdField: TemplateField = {
  key:         'recordId',
  displayName: 'Record ID',
  type:        'string',
  required:    true,
  direction:   'input',
  description: 'Identifier of the record to operate on.',
  placeholder: 'recXXXXXXXXXXXXXX',
  nativeType:  `${AT}recordId`,
};

const typecastField: TemplateField = {
  key:         'typecast',
  displayName: 'Typecast',
  type:        'boolean',
  required:    false,
  direction:   'input',
  description: 'If on, Airtable coerces values server-side (e.g. creates singleSelect choices at write time). Off — mismatched values 422.',
  defaultValue: false,
  nativeType:  `${AT}typecast`,
};

const limitField: TemplateField = {
  key:         'limit',
  displayName: 'Max records',
  type:        'number',
  required:    false,
  direction:   'input',
  description: 'Upper bound on records returned. Empty = no cap.',
  placeholder: '100',
  nativeType:  `${AT}limit`,
};

const viewField: TemplateField = {
  key:         'view',
  displayName: 'View',
  type:        'string',
  required:    false,
  direction:   'input',
  description: 'View ID or name — inherits its filters and ordering.',
  nativeType:  `${AT}viewName`,
};

const filterByFormulaField: TemplateField = {
  key:         'filterByFormula',
  displayName: 'Formula filter',
  type:        'string',
  required:    false,
  direction:   'input',
  description: 'Airtable formula (e.g. {Status} = "Open") evaluated server-side.',
  placeholder: '{Status} = "Open"',
  nativeType:  `${AT}filterByFormula`,
};

const fieldsToMergeOnField: TemplateField = {
  key:         'fieldsToMergeOn',
  displayName: 'Merge keys',
  type:        'json',
  required:    true,
  direction:   'input',
  description: 'Column names that act as upsert identity. Incoming rows match existing ones by these columns.',
  placeholder: '["Email"]',
  nativeType:  `${AT}fieldsToMergeOn`,
};

// ────────────────────────────────────────────────────────────────────
// Shared response fields
// ────────────────────────────────────────────────────────────────────

const responseRecordId: TemplateField = {
  key:         'id',
  displayName: 'Record ID',
  type:        'string',
  required:    false,
  direction:   'output',
  description: 'The record identifier Airtable assigned.',
  nativeType:  `${AT}recordId`,
};

const responseCreatedTime: TemplateField = {
  key:         'createdTime',
  displayName: 'Created time',
  type:        'datetime',
  required:    false,
  direction:   'output',
  description: 'Server timestamp when the record was first created.',
  nativeType:  `${AT}createdTime`,
};

const responseRecords: TemplateField = {
  key:         'records',
  displayName: 'Records',
  type:        'json',
  required:    false,
  direction:   'output',
  description: 'Array of record objects. Each carries { id, fields, createdTime }.',
  nativeType:  `${AT}recordArray`,
};

const responseOffset: TemplateField = {
  key:         'offset',
  displayName: 'Pagination offset',
  type:        'string',
  required:    false,
  direction:   'output',
  description: 'Token for the next page of results — pass as `offset` on the next request. Absent when no more pages.',
  nativeType:  `${AT}singleLineText`,
};

const responseDeleted: TemplateField = {
  key:         'deleted',
  displayName: 'Deleted',
  type:        'boolean',
  required:    false,
  direction:   'output',
  description: 'True when the record was removed successfully.',
  nativeType:  `${AT}checkbox`,
};

// ────────────────────────────────────────────────────────────────────
// Template
// ────────────────────────────────────────────────────────────────────

export const airtableTemplate: ConnectorTemplate = {
  service:         'airtable',
  displayName:     'Airtable',
  description:     'Read, create, update and delete records in Airtable bases',
  category:        'spreadsheet',
  nodeNameForIcon: 'airtable',

  actions: [
    // ── 1. Create ─────────────────────────────────────────────────
    {
      resource:    'record',
      operation:   'create',
      displayName: 'Create a Record',
      description: 'Insert a new record. Request.fields (one entry per column) is discovered dynamically once the base+table are picked.',
      direction:   'readwrite',
      fields: [
        baseField,
        tableField,
        typecastField,
        responseRecordId,
        responseCreatedTime,
      ],
    },

    // ── 2. Update ─────────────────────────────────────────────────
    {
      resource:    'record',
      operation:   'update',
      displayName: 'Update a Record',
      description: 'Patch an existing record by ID. Only the fields you provide are updated.',
      direction:   'readwrite',
      fields: [
        baseField,
        tableField,
        recordIdField,
        typecastField,
        responseRecordId,
        responseCreatedTime,
      ],
    },

    // ── 3. Upsert ─────────────────────────────────────────────────
    {
      resource:    'record',
      operation:   'upsert',
      displayName: 'Create or Update a Record',
      description: 'Match incoming records against existing ones by `fieldsToMergeOn`. No match → insert; match → patch.',
      direction:   'readwrite',
      fields: [
        baseField,
        tableField,
        fieldsToMergeOnField,
        typecastField,
        responseRecordId,
        responseCreatedTime,
      ],
    },

    // ── 4. Delete ─────────────────────────────────────────────────
    {
      resource:    'record',
      operation:   'delete',
      displayName: 'Delete a Record',
      description: 'Remove a record by ID. Airtable returns the id of the deleted row and a `deleted: true` flag.',
      direction:   'write',
      fields: [
        baseField,
        tableField,
        recordIdField,
        responseRecordId,
        responseDeleted,
      ],
    },

    // ── 5. Get ────────────────────────────────────────────────────
    {
      resource:    'record',
      operation:   'get',
      displayName: 'Get a Record',
      description: 'Retrieve one record by ID. Response.fields (column set) is discovered dynamically from the table schema.',
      direction:   'read',
      fields: [
        baseField,
        tableField,
        recordIdField,
        responseRecordId,
        responseCreatedTime,
      ],
    },

    // ── 6. Get Many ───────────────────────────────────────────────
    {
      resource:    'record',
      operation:   'getMany',
      displayName: 'Get Many Records',
      description: 'List records from a table, optionally scoped by a view or capped by limit. Returns an array; handle pagination via the `offset` token.',
      direction:   'read',
      fields: [
        baseField,
        tableField,
        viewField,
        limitField,
        filterByFormulaField,
        responseRecords,
        responseOffset,
      ],
    },

    // ── 7. Search ─────────────────────────────────────────────────
    {
      resource:    'record',
      operation:   'search',
      displayName: 'Search Records',
      description: 'Query records with a formula evaluated server-side. Use for targeted enrichment vs. bulk sync.',
      direction:   'read',
      fields: [
        baseField,
        tableField,
        { ...filterByFormulaField, required: true }, // search without a filter is just getMany
        limitField,
        viewField,
        responseRecords,
        responseOffset,
      ],
    },
  ],
};
