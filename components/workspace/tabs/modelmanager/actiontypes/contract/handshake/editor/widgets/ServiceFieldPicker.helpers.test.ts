// ═══════════════════════════════════════════════════════════════════
// editor/widgets/ServiceFieldPicker.helpers.test.ts — Fase 6.6
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import type { ServiceSchemaSnapshot } from '@/lib/handshake/types';
import {
  countUsedFields,
  extractServiceFields,
  filterFieldsByQuery,
  findNativeTypeForField,
  isKnownServiceField,
  type ServiceFieldDescriptor,
} from './ServiceFieldPicker.helpers';

// ──────────────────────────────────────────────────────────────────
// Fixtures
// ──────────────────────────────────────────────────────────────────

function snapshot(fields: any[] | null): ServiceSchemaSnapshot {
  return {
    service: 'airtable', version: 'v0',
    discoveredAt: '2026-04-27T10:00:00Z',
    serviceData: { fields } as Record<string, unknown>,
  };
}

const SAMPLE: ServiceFieldDescriptor[] = [
  { name: 'Name',  nativeType: 'airtable:singleLineText', type: 'singleLineText' },
  { name: 'Email', nativeType: 'airtable:email',          type: 'email' },
  { name: 'Phone', nativeType: 'airtable:phoneNumber',    type: 'phoneNumber' },
  { name: 'Tags',  nativeType: 'airtable:multipleSelects', type: 'multipleSelects' },
];

// ════════════════════════════════════════════════════════════════════
// extractServiceFields
// ════════════════════════════════════════════════════════════════════

describe('extractServiceFields', () => {
  it('extracts fields with name + nativeType + type', () => {
    const out = extractServiceFields(snapshot([
      { id: 'f1', name: 'Name', nativeType: 'airtable:singleLineText', type: 'singleLineText' },
      { id: 'f2', name: 'Email', nativeType: 'airtable:email',         type: 'email' },
    ]));
    expect(out).toEqual([
      { name: 'Name',  nativeType: 'airtable:singleLineText', type: 'singleLineText' },
      { name: 'Email', nativeType: 'airtable:email',          type: 'email' },
    ]);
  });

  it('returns [] for null/undefined snapshot', () => {
    expect(extractServiceFields(null)).toEqual([]);
    expect(extractServiceFields(undefined)).toEqual([]);
  });

  it('returns [] when serviceData is missing', () => {
    const snap: ServiceSchemaSnapshot = {
      service: 'x', version: 'v1', discoveredAt: 't',
      serviceData: undefined as unknown as Record<string, unknown>,
    };
    expect(extractServiceFields(snap)).toEqual([]);
  });

  it('returns [] when fields is not an array', () => {
    expect(extractServiceFields(snapshot(null))).toEqual([]);
  });

  it('skips entries without a string name', () => {
    expect(extractServiceFields(snapshot([
      { id: 'f1', name: 'OK', nativeType: 'airtable:email' },
      { id: 'f2', nativeType: 'airtable:email' },             // missing name
      { id: 'f3', name: '', nativeType: 'airtable:email' },   // empty name
      { id: 'f4', name: 42, nativeType: 'airtable:email' },   // wrong type
    ]))).toEqual([{ name: 'OK', nativeType: 'airtable:email', type: undefined }]);
  });

  it('coerces missing nativeType to empty string', () => {
    expect(extractServiceFields(snapshot([
      { id: 'f1', name: 'X' },
    ]))).toEqual([{ name: 'X', nativeType: '', type: undefined }]);
  });
});

// ════════════════════════════════════════════════════════════════════
// filterFieldsByQuery
// ════════════════════════════════════════════════════════════════════

describe('filterFieldsByQuery', () => {
  it('returns all when query is empty', () => {
    expect(filterFieldsByQuery(SAMPLE, '')).toHaveLength(4);
  });

  it('matches case-insensitive', () => {
    expect(filterFieldsByQuery(SAMPLE, 'EMAIL')).toEqual([SAMPLE[1]]);
    expect(filterFieldsByQuery(SAMPLE, 'email')).toEqual([SAMPLE[1]]);
  });

  it('orders: exact > startsWith > contains', () => {
    const fields: ServiceFieldDescriptor[] = [
      { name: 'CompanyName',  nativeType: '' }, // contains 'name'
      { name: 'NameOfThing',  nativeType: '' }, // startsWith 'name'
      { name: 'Name',         nativeType: '' }, // exact
      { name: 'Other',        nativeType: '' }, // no match
    ];
    expect(filterFieldsByQuery(fields, 'name').map((f) => f.name))
      .toEqual(['Name', 'NameOfThing', 'CompanyName']);
  });

  it('returns empty when no matches', () => {
    expect(filterFieldsByQuery(SAMPLE, 'xyz')).toEqual([]);
  });

  it('preserves source array (no mutation)', () => {
    const before = [...SAMPLE];
    filterFieldsByQuery(SAMPLE, 'email');
    expect(SAMPLE).toEqual(before);
  });
});

// ════════════════════════════════════════════════════════════════════
// findNativeTypeForField
// ════════════════════════════════════════════════════════════════════

describe('findNativeTypeForField', () => {
  it('returns nativeType for known field', () => {
    expect(findNativeTypeForField(SAMPLE, 'Email')).toBe('airtable:email');
  });

  it('returns null for unknown field', () => {
    expect(findNativeTypeForField(SAMPLE, 'Ghost')).toBeNull();
  });

  it('returns null when fields list is empty', () => {
    expect(findNativeTypeForField([], 'Email')).toBeNull();
  });

  it('exact match — case-sensitive', () => {
    // Field names are case-sensitive in Airtable / Notion / HubSpot.
    expect(findNativeTypeForField(SAMPLE, 'email')).toBeNull();
    expect(findNativeTypeForField(SAMPLE, 'Email')).toBe('airtable:email');
  });

  it('returns null when nativeType is empty string', () => {
    const fields: ServiceFieldDescriptor[] = [{ name: 'X', nativeType: '' }];
    expect(findNativeTypeForField(fields, 'X')).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// isKnownServiceField
// ════════════════════════════════════════════════════════════════════

describe('isKnownServiceField', () => {
  it('true when field exists', () => {
    expect(isKnownServiceField(SAMPLE, 'Name')).toBe(true);
  });

  it('false when field does not exist', () => {
    expect(isKnownServiceField(SAMPLE, 'Ghost')).toBe(false);
  });

  it('false for empty value (avoid noise during typing)', () => {
    expect(isKnownServiceField(SAMPLE, '')).toBe(false);
  });

  it('case-sensitive', () => {
    expect(isKnownServiceField(SAMPLE, 'email')).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// countUsedFields
// ════════════════════════════════════════════════════════════════════

describe('countUsedFields', () => {
  it('counts overlap between snapshot fields and used names', () => {
    expect(countUsedFields(SAMPLE, ['Name', 'Email'])).toBe(2);
  });

  it('ignores used names not in snapshot', () => {
    expect(countUsedFields(SAMPLE, ['Name', 'Ghost'])).toBe(1);
  });

  it('returns 0 when nothing used', () => {
    expect(countUsedFields(SAMPLE, [])).toBe(0);
  });

  it('returns 0 when snapshot is empty', () => {
    expect(countUsedFields([], ['Name'])).toBe(0);
  });

  it('does not double-count duplicates in usedFieldNames', () => {
    expect(countUsedFields(SAMPLE, ['Name', 'Name', 'Email'])).toBe(2);
  });
});
