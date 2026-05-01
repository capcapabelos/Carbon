// ═══════════════════════════════════════════════════════════════════
// editor/widgets/NativeTypePicker.helpers.test.ts — Fase 6.6
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import type { CanonicalDataType } from '@/lib/handshake/types';
import type {
  HandshakeServiceAdapter,
  NativeTypeMapping,
} from '@/lib/handshake/adapters/types';
import { airtableHandshakeAdapter } from '@/lib/handshake/adapters/airtable';
import {
  candidatesForCanonical,
  canonicalForNativeType,
  isAmbiguousCanonical,
  stripServicePrefix,
} from './NativeTypePicker.helpers';

// ──────────────────────────────────────────────────────────────────
// Mock adapter helper
// ──────────────────────────────────────────────────────────────────

function makeAdapter(types: NativeTypeMapping[], canonicalDefault?: Record<string, string>): HandshakeServiceAdapter {
  return {
    service: 'mock',
    displayName: 'Mock',
    async discoverSchema() { return { service: 'mock', version: '1', discoveredAt: 't', serviceData: {} }; },
    actionProfile: () => ({
      service: 'mock', resource: 'r', operation: 'o',
      contract: 'inbound',
      needsIdentity: false, identityKind: 'none',
      hasOutbound: true, hasInbound: true, batchInbound: false,
    }),
    nativeTypeToCanonical: (nt: string) => {
      const m = types.find((t) => t.nativeType === nt);
      return m?.canonical ?? null;
    },
    canonicalToNativeType: (c: CanonicalDataType) => canonicalDefault?.[c] ?? null,
    isWritable: (nt: string) => types.find((t) => t.nativeType === nt)?.writable ?? false,
    nativeTypes: () => types.map((t) => ({ ...t })),
    assembleRequest: () => ({}),
    parseResponse:   () => [],
  };
}

// ════════════════════════════════════════════════════════════════════
// stripServicePrefix
// ════════════════════════════════════════════════════════════════════

describe('stripServicePrefix', () => {
  it('strips airtable: prefix', () => {
    expect(stripServicePrefix('airtable:multipleSelects')).toBe('multipleSelects');
    expect(stripServicePrefix('airtable:singleLineText')).toBe('singleLineText');
  });

  it('strips arbitrary service prefix', () => {
    expect(stripServicePrefix('slack:channel')).toBe('channel');
    expect(stripServicePrefix('notion:formula')).toBe('formula');
  });

  it('returns input verbatim when no colon present', () => {
    expect(stripServicePrefix('plainType')).toBe('plainType');
    expect(stripServicePrefix('')).toBe('');
  });

  it('handles double-colon nativeType (rare)', () => {
    // Only the first colon is stripped — preserve the rest.
    expect(stripServicePrefix('foo:bar:baz')).toBe('bar:baz');
  });
});

// ════════════════════════════════════════════════════════════════════
// candidatesForCanonical
// ════════════════════════════════════════════════════════════════════

describe('candidatesForCanonical', () => {
  it('returns [] when adapter is undefined', () => {
    expect(candidatesForCanonical(undefined, 'String')).toEqual([]);
  });

  it('returns [] when no native types match the canonical', () => {
    const adapter = makeAdapter([
      { nativeType: 'mock:string', canonical: 'String', writable: true,  systemField: false },
    ]);
    expect(candidatesForCanonical(adapter, 'Vector')).toEqual([]);
  });

  it('returns single candidate (no disambig needed yet)', () => {
    const adapter = makeAdapter([
      { nativeType: 'mock:string', canonical: 'String', writable: true,  systemField: false },
    ]);
    expect(candidatesForCanonical(adapter, 'String')).toEqual([
      { nativeType: 'mock:string', label: 'string' },
    ]);
  });

  it('returns multiple candidates when canonical is ambiguous', () => {
    const adapter = makeAdapter([
      { nativeType: 'mock:multiSelect',   canonical: 'Array', writable: true,  systemField: false },
      { nativeType: 'mock:recordLink',    canonical: 'Array', writable: true,  systemField: false },
      { nativeType: 'mock:collaborator',  canonical: 'Array', writable: true,  systemField: false },
    ], { Array: 'mock:multiSelect' });
    expect(candidatesForCanonical(adapter, 'Array')).toEqual([
      { nativeType: 'mock:multiSelect',  label: 'multiSelect' },
      { nativeType: 'mock:recordLink',   label: 'recordLink' },
      { nativeType: 'mock:collaborator', label: 'collaborator' },
    ]);
  });

  it('canonical default appears FIRST', () => {
    const adapter = makeAdapter([
      { nativeType: 'mock:b', canonical: 'String', writable: true, systemField: false },
      { nativeType: 'mock:a', canonical: 'String', writable: true, systemField: false },
      { nativeType: 'mock:c', canonical: 'String', writable: true, systemField: false },
    ], { String: 'mock:c' });
    expect(candidatesForCanonical(adapter, 'String').map((c) => c.nativeType))
      .toEqual(['mock:c', 'mock:b', 'mock:a']);
  });

  it('skips read-only types (writable=false)', () => {
    const adapter = makeAdapter([
      { nativeType: 'mock:write',   canonical: 'String', writable: true,  systemField: false },
      { nativeType: 'mock:formula', canonical: 'String', writable: false, systemField: false },
    ]);
    expect(candidatesForCanonical(adapter, 'String')).toEqual([
      { nativeType: 'mock:write', label: 'write' },
    ]);
  });

  it('skips system fields (recordId, baseLocator, etc.)', () => {
    const adapter = makeAdapter([
      { nativeType: 'mock:user',   canonical: 'String', writable: true, systemField: false },
      { nativeType: 'mock:recordId', canonical: 'String', writable: true, systemField: true },
    ]);
    expect(candidatesForCanonical(adapter, 'String')).toEqual([
      { nativeType: 'mock:user', label: 'user' },
    ]);
  });
});

// ════════════════════════════════════════════════════════════════════
// candidatesForCanonical — Real Airtable adapter (smoke)
// ════════════════════════════════════════════════════════════════════

describe('candidatesForCanonical with airtableHandshakeAdapter', () => {
  it('Array canonical exposes multipleSelects + multipleRecordLinks + multipleCollaborators', () => {
    const out = candidatesForCanonical(airtableHandshakeAdapter, 'Array');
    const keys = out.map((c) => c.nativeType);
    expect(keys).toContain('airtable:multipleSelects');
    expect(keys).toContain('airtable:multipleRecordLinks');
    expect(keys).toContain('airtable:multipleCollaborators');
  });

  it('String canonical → singleLineText is the default first', () => {
    const out = candidatesForCanonical(airtableHandshakeAdapter, 'String');
    expect(out[0].nativeType).toBe('airtable:singleLineText');
  });

  it('Vector canonical (no Airtable native) → []', () => {
    expect(candidatesForCanonical(airtableHandshakeAdapter, 'Vector')).toEqual([]);
    expect(candidatesForCanonical(airtableHandshakeAdapter, 'Time')).toEqual([]);
    expect(candidatesForCanonical(airtableHandshakeAdapter, 'GeoPoint')).toEqual([]);
  });

  it('Boolean canonical → exactly one (checkbox)', () => {
    const out = candidatesForCanonical(airtableHandshakeAdapter, 'Boolean');
    expect(out).toHaveLength(1);
    expect(out[0].nativeType).toBe('airtable:checkbox');
  });
});

// ════════════════════════════════════════════════════════════════════
// isAmbiguousCanonical
// ════════════════════════════════════════════════════════════════════

describe('isAmbiguousCanonical', () => {
  it('false when 0 candidates', () => {
    expect(isAmbiguousCanonical(airtableHandshakeAdapter, 'Vector')).toBe(false);
  });

  it('false when 1 candidate', () => {
    expect(isAmbiguousCanonical(airtableHandshakeAdapter, 'Boolean')).toBe(false);
  });

  it('true when 2+ candidates', () => {
    expect(isAmbiguousCanonical(airtableHandshakeAdapter, 'Array')).toBe(true);
  });

  it('false when adapter is undefined', () => {
    expect(isAmbiguousCanonical(undefined, 'Array')).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// canonicalForNativeType
// ════════════════════════════════════════════════════════════════════

describe('canonicalForNativeType', () => {
  it('resolves canonical via the adapter', () => {
    expect(canonicalForNativeType(airtableHandshakeAdapter, 'airtable:email')).toBe('Email');
    expect(canonicalForNativeType(airtableHandshakeAdapter, 'airtable:multipleSelects')).toBe('Array');
  });

  it('null for unknown nativeType', () => {
    expect(canonicalForNativeType(airtableHandshakeAdapter, 'airtable:foobar')).toBeNull();
  });

  it('null when adapter is undefined', () => {
    expect(canonicalForNativeType(undefined, 'airtable:email')).toBeNull();
  });
});
