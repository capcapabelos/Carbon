// ═══════════════════════════════════════════════════════════════════
// lib/services/airtable/nativeTypes.ts
//
// Airtable's "language" — the vocabulary of field types it exposes.
// Sources: https://airtable.com/developers/web/api/model/field-type
//
// Two tiers:
//   1. Endpoint-level types — internal to our adapter (baseLocator,
//      tableLocator, recordId, typecast, …).  Describe params the
//      Airtable API expects at the URL/query level.
//   2. Data-cell types — what lives inside a record's `fields` dict.
//      Most writable; a handful read-only (computed, system-generated).
//      These surface via Phase B schema discovery per user's table.
// ═══════════════════════════════════════════════════════════════════

import type { NativeTypeDescriptor } from '../types';

const AT = 'airtable:';

export const AIRTABLE_NATIVE_TYPES: Record<string, NativeTypeDescriptor> = {
  // ────────────────────────────────────────────────────────────────
  // Endpoint-level (internal to the adapter — params of the HTTP call)
  // ────────────────────────────────────────────────────────────────
  [`${AT}baseLocator`]: {
    key: `${AT}baseLocator`,
    displayName: 'Airtable Base',
    description: 'The base that contains the table. Format: appXXXXXXXXXXXXXX.',
    ontologyCompat: ['text'],
    writable: true,
  },
  [`${AT}tableLocator`]: {
    key: `${AT}tableLocator`,
    displayName: 'Airtable Table',
    description: 'The table within the base. Format: tblXXXXXXXXXXXXXX.',
    ontologyCompat: ['text'],
    writable: true,
  },
  [`${AT}recordId`]: {
    key: `${AT}recordId`,
    displayName: 'Airtable Record ID',
    description: 'Opaque record identifier. Format: recXXXXXXXXXXXXXX.',
    ontologyCompat: ['text', 'uuid'],
    writable: true,
  },
  [`${AT}typecast`]: {
    key: `${AT}typecast`,
    displayName: 'Typecast flag',
    description: 'If on, Airtable coerces values (e.g. creates singleSelect choices at write time). Otherwise, mismatches fail.',
    ontologyCompat: ['boolean'],
    writable: true,
  },
  [`${AT}viewName`]: {
    key: `${AT}viewName`,
    displayName: 'Airtable View',
    description: 'View ID or name to scope the query by. Respects view filters/order.',
    ontologyCompat: ['text'],
    writable: true,
  },
  [`${AT}filterByFormula`]: {
    key: `${AT}filterByFormula`,
    displayName: 'Formula filter',
    description: 'Airtable formula evaluated server-side (e.g. {Status} = "Open").',
    ontologyCompat: ['text'],
    writable: true,
  },
  [`${AT}fieldsToMergeOn`]: {
    key: `${AT}fieldsToMergeOn`,
    displayName: 'Merge keys',
    description: 'Upsert identity — list of column names to match incoming records against existing ones.',
    ontologyCompat: ['json'],
    writable: true,
  },
  [`${AT}limit`]: {
    key: `${AT}limit`,
    displayName: 'Max records',
    description: 'Max records returned (list/search). 0 or unset = no limit.',
    ontologyCompat: ['number'],
    writable: true,
  },
  [`${AT}recordArray`]: {
    key: `${AT}recordArray`,
    displayName: 'Record list',
    description: 'Array of record objects returned by list/search endpoints.',
    ontologyCompat: ['json'],
    writable: false,
  },

  // ────────────────────────────────────────────────────────────────
  // Data-cell types (WRITABLE) — user-data fields inside `record.fields`
  // ────────────────────────────────────────────────────────────────
  [`${AT}singleLineText`]: {
    key: `${AT}singleLineText`,
    displayName: 'Single line text',
    ontologyCompat: ['text'],
    writable: true,
  },
  [`${AT}multilineText`]: {
    key: `${AT}multilineText`,
    displayName: 'Long text',
    ontologyCompat: ['text'],
    writable: true,
  },
  [`${AT}richText`]: {
    key: `${AT}richText`,
    displayName: 'Rich text',
    ontologyCompat: ['text'],
    writable: true,
  },
  [`${AT}email`]: {
    key: `${AT}email`,
    displayName: 'Email',
    ontologyCompat: ['email', 'text'],
    writable: true,
  },
  [`${AT}url`]: {
    key: `${AT}url`,
    displayName: 'URL',
    ontologyCompat: ['url', 'text'],
    writable: true,
  },
  [`${AT}phoneNumber`]: {
    key: `${AT}phoneNumber`,
    displayName: 'Phone number',
    ontologyCompat: ['text'],
    writable: true,
  },
  [`${AT}singleSelect`]: {
    key: `${AT}singleSelect`,
    displayName: 'Single select',
    description: 'Dropdown from a fixed choice set defined in the table schema.',
    ontologyCompat: ['text'],
    writable: true,
    configKeys: ['choices'],
  },
  [`${AT}multipleSelects`]: {
    key: `${AT}multipleSelects`,
    displayName: 'Multi-select',
    ontologyCompat: ['json', 'text'],
    writable: true,
    configKeys: ['choices'],
  },
  [`${AT}checkbox`]: {
    key: `${AT}checkbox`,
    displayName: 'Checkbox',
    ontologyCompat: ['boolean'],
    writable: true,
  },
  [`${AT}number`]: {
    key: `${AT}number`,
    displayName: 'Number',
    ontologyCompat: ['number', 'decimal'],
    writable: true,
    configKeys: ['precision'],
  },
  [`${AT}percent`]: {
    key: `${AT}percent`,
    displayName: 'Percent',
    ontologyCompat: ['number', 'decimal'],
    writable: true,
    configKeys: ['precision'],
  },
  [`${AT}currency`]: {
    key: `${AT}currency`,
    displayName: 'Currency',
    ontologyCompat: ['number', 'decimal'],
    writable: true,
    configKeys: ['precision', 'symbol'],
  },
  [`${AT}date`]: {
    key: `${AT}date`,
    displayName: 'Date',
    ontologyCompat: ['date'],
    writable: true,
    configKeys: ['format'],
  },
  [`${AT}dateTime`]: {
    key: `${AT}dateTime`,
    displayName: 'Date + time',
    ontologyCompat: ['datetime'],
    writable: true,
    configKeys: ['timeZone', 'format'],
  },
  [`${AT}duration`]: {
    key: `${AT}duration`,
    displayName: 'Duration',
    description: 'Stored as seconds (number). UI formats as h:mm:ss.',
    ontologyCompat: ['number'],
    writable: true,
  },
  [`${AT}rating`]: {
    key: `${AT}rating`,
    displayName: 'Rating',
    description: 'Integer 0–N (N from schema, usually 5 or 10).',
    ontologyCompat: ['number'],
    writable: true,
    configKeys: ['max'],
  },
  [`${AT}singleCollaborator`]: {
    key: `${AT}singleCollaborator`,
    displayName: 'Collaborator',
    description: 'Airtable user reference — id/email opaque to us.',
    ontologyCompat: ['text'],
    writable: true,
  },
  [`${AT}multipleCollaborators`]: {
    key: `${AT}multipleCollaborators`,
    displayName: 'Collaborators',
    ontologyCompat: ['json'],
    writable: true,
  },
  [`${AT}attachment`]: {
    key: `${AT}attachment`,
    displayName: 'Attachments',
    description: 'Array of {url, filename?} objects. URLs must be public for Airtable to fetch.',
    ontologyCompat: ['json'],
    writable: true,
  },
  [`${AT}multipleRecordLinks`]: {
    key: `${AT}multipleRecordLinks`,
    displayName: 'Linked records',
    description: 'Array of record IDs from the linked table. Must use recXXX IDs, not display names.',
    ontologyCompat: ['json'],
    writable: true,
    configKeys: ['linkedTableId'],
  },
  [`${AT}barcode`]: {
    key: `${AT}barcode`,
    displayName: 'Barcode',
    description: 'Object { type, text } — type is usually null, text is the scanned value.',
    ontologyCompat: ['json', 'text'],
    writable: true,
  },

  // ────────────────────────────────────────────────────────────────
  // Data-cell types (READ-ONLY) — return in responses, reject in requests
  // ────────────────────────────────────────────────────────────────
  [`${AT}formula`]: {
    key: `${AT}formula`,
    displayName: 'Formula',
    description: 'Computed server-side. Cannot be set.',
    ontologyCompat: ['text', 'number', 'boolean', 'date', 'datetime'],
    writable: false,
  },
  [`${AT}rollup`]: {
    key: `${AT}rollup`,
    displayName: 'Rollup',
    description: 'Aggregated from linked records. Cannot be set.',
    ontologyCompat: ['number', 'text'],
    writable: false,
  },
  [`${AT}count`]: {
    key: `${AT}count`,
    displayName: 'Count',
    description: 'Count of linked records. Cannot be set.',
    ontologyCompat: ['number'],
    writable: false,
  },
  [`${AT}lookup`]: {
    key: `${AT}lookup`,
    displayName: 'Lookup',
    description: 'Values pulled from a linked record. Cannot be set.',
    ontologyCompat: ['text', 'number', 'json'],
    writable: false,
  },
  [`${AT}autoNumber`]: {
    key: `${AT}autoNumber`,
    displayName: 'Auto-number',
    description: 'Monotonic integer. Cannot be set.',
    ontologyCompat: ['number'],
    writable: false,
  },
  [`${AT}createdTime`]: {
    key: `${AT}createdTime`,
    displayName: 'Created time',
    ontologyCompat: ['datetime'],
    writable: false,
  },
  [`${AT}lastModifiedTime`]: {
    key: `${AT}lastModifiedTime`,
    displayName: 'Last modified time',
    ontologyCompat: ['datetime'],
    writable: false,
  },
  [`${AT}createdBy`]: {
    key: `${AT}createdBy`,
    displayName: 'Created by',
    ontologyCompat: ['text'],
    writable: false,
  },
  [`${AT}lastModifiedBy`]: {
    key: `${AT}lastModifiedBy`,
    displayName: 'Last modified by',
    ontologyCompat: ['text'],
    writable: false,
  },
  [`${AT}button`]: {
    key: `${AT}button`,
    displayName: 'Button',
    description: 'UI-only. Has no API value.',
    ontologyCompat: ['text'],
    writable: false,
  },
};
