// ═══════════════════════════════════════════════════════════════════
// lib/services/airtable/index.ts — Airtable service adapter
//
// Aggregates everything wizard/mapping-canvas needs for Airtable:
// template (action catalog + endpoint fields) and the native-type
// vocabulary.  Phase B will add `schema` (dynamic discovery) and
// `locators` (live base/table pickers) alongside these.
// ═══════════════════════════════════════════════════════════════════

import type { ServiceAdapter } from '../types';
import { airtableTemplate } from './template';
import { AIRTABLE_NATIVE_TYPES } from './nativeTypes';

export const airtableAdapter: ServiceAdapter = {
  key:         'airtable',
  displayName: 'Airtable',
  template:    airtableTemplate,
  nativeTypes: AIRTABLE_NATIVE_TYPES,

  // ── Phase B — discovery capabilities ────────────────────────────
  requiresCredentials: true,
  locators: {
    base: {
      listUrl:    '/api/services/airtable/bases?credentialId={credentialId}',
      resultsKey: 'bases',
      valueKey:   'id',
      labelKey:   'name',
    },
    table: {
      listUrl:    '/api/services/airtable/tables?credentialId={credentialId}&baseId={base}',
      dependsOn:  ['base'],
      resultsKey: 'tables',
      valueKey:   'id',
      labelKey:   'name',
    },
  },
  schemaDiscovery: {
    schemaUrl: '/api/services/airtable/schema?credentialId={credentialId}&baseId={base}&tableId={table}',
    dependsOn: ['base', 'table'],
  },
};

// Named re-exports so consumers can import granularly too
export { airtableTemplate, AIRTABLE_NATIVE_TYPES };
