// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/airtable.test.ts — Fase 5.10
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';

// IMPORTANT: importing the adapter module registers it as a side effect.
// Tests verify the post-import state of the registry plus the public
// exports (locators, profile matrix, supportedOperations).
import {
  AIRTABLE_RECORD_OPERATIONS,
  airtableLocators,
  airtableUIAdapter,
} from './airtable';
import { airtableHandshakeAdapter } from '@/lib/handshake/adapters/airtable';
import { getUIAdapter, tryGetUIAdapter } from './registry';

// ──────────────────────────────────────────────────────────────────
// Auto-registration
// ──────────────────────────────────────────────────────────────────

describe('airtableUIAdapter: auto-registration', () => {
  it('registers under service key "airtable" on import', () => {
    expect(tryGetUIAdapter('airtable')).toBe(airtableUIAdapter);
  });

  it('getUIAdapter("airtable") returns the same adapter instance', () => {
    expect(getUIAdapter('airtable')).toBe(airtableUIAdapter);
  });

  it('adapter has displayName "Airtable"', () => {
    expect(airtableUIAdapter.displayName).toBe('Airtable');
  });
});

// ──────────────────────────────────────────────────────────────────
// supportedResources / supportedOperations
// ──────────────────────────────────────────────────────────────────

describe('airtableUIAdapter: supported* introspection', () => {
  it('supportedResources returns ["record"]', () => {
    expect(airtableUIAdapter.supportedResources()).toEqual(['record']);
  });

  it('supportedOperations(record) returns the 7 canonical ops', () => {
    expect(airtableUIAdapter.supportedOperations('record')).toEqual([
      'create', 'update', 'upsert', 'delete', 'get', 'getMany', 'search',
    ]);
  });

  it('supportedOperations for unknown resource returns []', () => {
    expect(airtableUIAdapter.supportedOperations('user')).toEqual([]);
  });

  it('AIRTABLE_RECORD_OPERATIONS is a frozen list of length 7', () => {
    expect(AIRTABLE_RECORD_OPERATIONS).toHaveLength(7);
  });
});

// ──────────────────────────────────────────────────────────────────
// actionProfile matrix
// ──────────────────────────────────────────────────────────────────

describe('airtableUIAdapter.actionProfile', () => {
  it('returns null for unknown resource', () => {
    expect(airtableUIAdapter.actionProfile('user', 'create')).toBeNull();
  });

  it('returns null for unknown operation', () => {
    expect(airtableUIAdapter.actionProfile('record', 'unknown')).toBeNull();
  });

  it('create: reciprocal, no identity, both ways, single', () => {
    const p = airtableUIAdapter.actionProfile('record', 'create');
    expect(p).toMatchObject({
      contract: 'reciprocal',
      needsIdentity: false, identityKind: 'none',
      hasOutbound: true, hasInbound: true, batchInbound: false,
    });
    expect(p?.staticResponseFields).toEqual(['id', 'createdTime']);
  });

  it('update: reciprocal, externalId identity', () => {
    const p = airtableUIAdapter.actionProfile('record', 'update');
    expect(p).toMatchObject({
      contract: 'reciprocal',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: true, hasInbound: true, batchInbound: false,
    });
  });

  it('upsert: reciprocal, fieldMatch identity', () => {
    const p = airtableUIAdapter.actionProfile('record', 'upsert');
    expect(p).toMatchObject({
      contract: 'reciprocal',
      identityKind: 'fieldMatch',
    });
  });

  it('delete: outbound only, externalId, no inbound', () => {
    const p = airtableUIAdapter.actionProfile('record', 'delete');
    expect(p).toMatchObject({
      contract: 'outbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: false, hasInbound: false, batchInbound: false,
    });
    expect(p?.staticResponseFields).toEqual([]);
  });

  it('get: inbound, externalId identity, single', () => {
    const p = airtableUIAdapter.actionProfile('record', 'get');
    expect(p).toMatchObject({
      contract: 'inbound',
      identityKind: 'externalId',
      batchInbound: false,
    });
  });

  it('getMany: inbound batch, insertOnly', () => {
    const p = airtableUIAdapter.actionProfile('record', 'getMany');
    expect(p).toMatchObject({
      contract: 'inbound',
      identityKind: 'insertOnly',
      batchInbound: true,
    });
  });

  it('search: inbound batch, insertOnly', () => {
    const p = airtableUIAdapter.actionProfile('record', 'search');
    expect(p).toMatchObject({
      contract: 'inbound',
      identityKind: 'insertOnly',
      batchInbound: true,
    });
  });

  it('every supported operation has a profile', () => {
    for (const op of AIRTABLE_RECORD_OPERATIONS) {
      expect(airtableUIAdapter.actionProfile('record', op)).not.toBeNull();
    }
  });

  it('profile.service is always "airtable"', () => {
    for (const op of AIRTABLE_RECORD_OPERATIONS) {
      expect(airtableUIAdapter.actionProfile('record', op)?.service).toBe('airtable');
    }
  });
});

// ──────────────────────────────────────────────────────────────────
// Backend ↔ UI parity (drift detection)
// ──────────────────────────────────────────────────────────────────

describe('airtableUIAdapter: parity with backend HandshakeServiceAdapter', () => {
  it.each(['create', 'update', 'upsert', 'delete', 'get', 'getMany', 'search'])(
    '%s: contract / identity / batch flags match backend',
    (operation) => {
      const ui = airtableUIAdapter.actionProfile('record', operation)!;
      const be = airtableHandshakeAdapter.actionProfile('record', operation);
      expect(ui.contract).toBe(be.contract);
      expect(ui.needsIdentity).toBe(be.needsIdentity);
      expect(ui.identityKind).toBe(be.identityKind);
      expect(ui.hasOutbound).toBe(be.hasOutbound);
      expect(ui.hasInbound).toBe(be.hasInbound);
      expect(ui.batchInbound).toBe(be.batchInbound);
    },
  );
});

// ──────────────────────────────────────────────────────────────────
// Locators
// ──────────────────────────────────────────────────────────────────

describe('airtableLocators: shape', () => {
  it('exposes 2 locators: baseId + tableId', () => {
    expect(airtableLocators).toHaveLength(2);
    expect(airtableLocators.map((l) => l.id)).toEqual(['baseId', 'tableId']);
  });

  it('tableId depends on baseId', () => {
    const tableLoc = airtableLocators.find((l) => l.id === 'tableId')!;
    expect(tableLoc.parentLocatorId).toBe('baseId');
  });

  it('baseId is root (no parent)', () => {
    const baseLoc = airtableLocators.find((l) => l.id === 'baseId')!;
    expect(baseLoc.parentLocatorId).toBeUndefined();
  });

  it('every locator has a label and placeholder', () => {
    for (const loc of airtableLocators) {
      expect(loc.label).toBeTruthy();
      expect(loc.placeholder).toBeTruthy();
    }
  });

  it('adapter exposes locators on the contract', () => {
    expect(airtableUIAdapter.locators).toBe(airtableLocators);
  });
});

describe('airtableLocators: buildFetchUrl', () => {
  it('baseId URL embeds credentialId only', () => {
    const baseLoc = airtableLocators.find((l) => l.id === 'baseId')!;
    const url = baseLoc.buildFetchUrl({ credentialId: 'cred-123', parentValues: {} });
    expect(url).toBe('/api/services/airtable/bases?credentialId=cred-123');
  });

  it('baseId encodes credentialId for safety', () => {
    const baseLoc = airtableLocators.find((l) => l.id === 'baseId')!;
    const url = baseLoc.buildFetchUrl({ credentialId: 'cred with space', parentValues: {} });
    expect(url).toBe('/api/services/airtable/bases?credentialId=cred%20with%20space');
  });

  it('tableId URL embeds credentialId + baseId from parentValues', () => {
    const tableLoc = airtableLocators.find((l) => l.id === 'tableId')!;
    const url = tableLoc.buildFetchUrl({
      credentialId: 'cred-123',
      parentValues: { baseId: 'app123' },
    });
    expect(url).toBe(
      '/api/services/airtable/tables?credentialId=cred-123&baseId=app123',
    );
  });

  it('tableId returns null when baseId is missing (gates fetch)', () => {
    const tableLoc = airtableLocators.find((l) => l.id === 'tableId')!;
    const url = tableLoc.buildFetchUrl({
      credentialId: 'cred-123',
      parentValues: {},
    });
    expect(url).toBeNull();
  });
});

describe('airtableLocators: parseResponse', () => {
  it('baseId parses successful envelope into options', () => {
    const baseLoc = airtableLocators.find((l) => l.id === 'baseId')!;
    const opts = baseLoc.parseResponse({
      success: true,
      bases: [
        { id: 'app1', name: 'CRM' },
        { id: 'app2', name: 'Inventory' },
      ],
    });
    expect(opts).toEqual([
      { value: 'app1', label: 'CRM' },
      { value: 'app2', label: 'Inventory' },
    ]);
  });

  it('baseId falls back to id when name is missing', () => {
    const baseLoc = airtableLocators.find((l) => l.id === 'baseId')!;
    const opts = baseLoc.parseResponse({
      success: true,
      bases: [{ id: 'app1', name: '' }],
    });
    expect(opts).toEqual([{ value: 'app1', label: 'app1' }]);
  });

  it('baseId throws on success=false with adapter error', () => {
    const baseLoc = airtableLocators.find((l) => l.id === 'baseId')!;
    expect(() => baseLoc.parseResponse({ success: false, error: 'Bad token' }))
      .toThrow('Bad token');
  });

  it('baseId throws on missing bases array', () => {
    const baseLoc = airtableLocators.find((l) => l.id === 'baseId')!;
    expect(() => baseLoc.parseResponse({ success: true }))
      .toThrow(/missing 'bases' array/);
  });

  it('baseId throws on null/non-object response', () => {
    const baseLoc = airtableLocators.find((l) => l.id === 'baseId')!;
    expect(() => baseLoc.parseResponse(null)).toThrow(/Empty response/);
    expect(() => baseLoc.parseResponse('garbage')).toThrow(/Empty response/);
  });

  it('tableId parses successful envelope into options', () => {
    const tableLoc = airtableLocators.find((l) => l.id === 'tableId')!;
    const opts = tableLoc.parseResponse({
      success: true,
      tables: [
        { id: 'tbl1', name: 'Customers' },
        { id: 'tbl2', name: 'Orders' },
      ],
    });
    expect(opts).toEqual([
      { value: 'tbl1', label: 'Customers' },
      { value: 'tbl2', label: 'Orders' },
    ]);
  });

  it('tableId throws on success=false', () => {
    const tableLoc = airtableLocators.find((l) => l.id === 'tableId')!;
    expect(() => tableLoc.parseResponse({ success: false, error: 'no perms' }))
      .toThrow('no perms');
  });
});

// ──────────────────────────────────────────────────────────────────
// Slot presence (FieldDescriptor + NativeTypeConfig)
// ──────────────────────────────────────────────────────────────────

describe('airtableUIAdapter: React slots', () => {
  it('exposes FieldDescriptor', () => {
    expect(typeof airtableUIAdapter.FieldDescriptor).toBe('function');
  });

  it('exposes NativeTypeConfig', () => {
    expect(typeof airtableUIAdapter.NativeTypeConfig).toBe('function');
  });

  it('does NOT expose ResourceLocator (prefers declarative locators)', () => {
    expect(airtableUIAdapter.ResourceLocator).toBeUndefined();
  });
});
