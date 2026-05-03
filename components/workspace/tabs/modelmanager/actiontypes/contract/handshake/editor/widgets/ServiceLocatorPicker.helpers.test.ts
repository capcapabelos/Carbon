// ═══════════════════════════════════════════════════════════════════
// editor/widgets/ServiceLocatorPicker.helpers.test.ts — Fase 5.9
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import type { LocatorDescriptor } from '@/lib/handshake/ui/adapters/types';
import {
  allLocatorsResolved,
  buildFetchContext,
  extractLocatorValue,
  getAncestorIds,
  getDescendantIds,
  isLocatorReady,
  topologicalOrder,
  unresolvedLocatorIds,
  writeLocatorValue,
} from './ServiceLocatorPicker.helpers';

// ──────────────────────────────────────────────────────────────────
// Mock factory
// ──────────────────────────────────────────────────────────────────

function mockLoc(
  id: string,
  parentLocatorId?: string,
  buildUrl: (ctx: { credentialId: string; parentValues: Record<string, string> }) => string | null = () => `/${id}`,
): LocatorDescriptor {
  return {
    id,
    label: id,
    parentLocatorId,
    buildFetchUrl: buildUrl,
    parseResponse: () => [],
  };
}

// ──────────────────────────────────────────────────────────────────
// topologicalOrder
// ──────────────────────────────────────────────────────────────────

describe('topologicalOrder', () => {
  it('returns empty for empty input', () => {
    expect(topologicalOrder([])).toEqual([]);
  });

  it('returns single locator unchanged', () => {
    const a = mockLoc('a');
    expect(topologicalOrder([a])).toEqual([a]);
  });

  it('orders linear chain a → b → c', () => {
    const a = mockLoc('a');
    const b = mockLoc('b', 'a');
    const c = mockLoc('c', 'b');
    const out = topologicalOrder([c, a, b]);
    expect(out.map((l) => l.id)).toEqual(['a', 'b', 'c']);
  });

  it('handles branching (a → b, a → c)', () => {
    const a = mockLoc('a');
    const b = mockLoc('b', 'a');
    const c = mockLoc('c', 'a');
    const out = topologicalOrder([b, c, a]);
    expect(out[0].id).toBe('a');
    expect(out.slice(1).map((l) => l.id).sort()).toEqual(['b', 'c']);
  });

  it('handles unrelated locators', () => {
    const a = mockLoc('a');
    const b = mockLoc('b');
    const out = topologicalOrder([a, b]);
    expect(out.map((l) => l.id).sort()).toEqual(['a', 'b']);
  });

  it('throws on duplicate ids', () => {
    expect(() => topologicalOrder([mockLoc('a'), mockLoc('a')]))
      .toThrow(/duplicate locator id/);
  });

  it('throws on unknown parent reference', () => {
    expect(() => topologicalOrder([mockLoc('a', 'ghost')]))
      .toThrow(/unknown parent/);
  });

  it('throws on cycle (a ↔ b)', () => {
    const a = mockLoc('a', 'b');
    const b = mockLoc('b', 'a');
    expect(() => topologicalOrder([a, b])).toThrow(/cycle detected/);
  });

  it('throws on self-cycle (a → a)', () => {
    expect(() => topologicalOrder([mockLoc('a', 'a')]))
      .toThrow(/cycle detected/);
  });
});

// ──────────────────────────────────────────────────────────────────
// getDescendantIds
// ──────────────────────────────────────────────────────────────────

describe('getDescendantIds', () => {
  it('returns [] for leaf', () => {
    const a = mockLoc('a');
    expect(getDescendantIds('a', [a])).toEqual([]);
  });

  it('returns direct child', () => {
    const a = mockLoc('a');
    const b = mockLoc('b', 'a');
    expect(getDescendantIds('a', [a, b])).toEqual(['b']);
  });

  it('returns transitive descendants', () => {
    const a = mockLoc('a');
    const b = mockLoc('b', 'a');
    const c = mockLoc('c', 'b');
    expect(getDescendantIds('a', [a, b, c]).sort()).toEqual(['b', 'c']);
  });

  it('returns siblings of branching parent', () => {
    const a = mockLoc('a');
    const b = mockLoc('b', 'a');
    const c = mockLoc('c', 'a');
    expect(getDescendantIds('a', [a, b, c]).sort()).toEqual(['b', 'c']);
  });

  it('returns [] for unknown id', () => {
    expect(getDescendantIds('ghost', [mockLoc('a')])).toEqual([]);
  });
});

// ──────────────────────────────────────────────────────────────────
// getAncestorIds
// ──────────────────────────────────────────────────────────────────

describe('getAncestorIds', () => {
  it('returns [] for root', () => {
    const a = mockLoc('a');
    expect(getAncestorIds('a', [a])).toEqual([]);
  });

  it('returns direct parent', () => {
    const a = mockLoc('a');
    const b = mockLoc('b', 'a');
    expect(getAncestorIds('b', [a, b])).toEqual(['a']);
  });

  it('returns transitive ancestors (closest first)', () => {
    const a = mockLoc('a');
    const b = mockLoc('b', 'a');
    const c = mockLoc('c', 'b');
    expect(getAncestorIds('c', [a, b, c])).toEqual(['b', 'a']);
  });

  it('returns [] for unknown id', () => {
    expect(getAncestorIds('ghost', [mockLoc('a')])).toEqual([]);
  });
});

// ──────────────────────────────────────────────────────────────────
// isLocatorReady
// ──────────────────────────────────────────────────────────────────

describe('isLocatorReady', () => {
  it('false when credentialId is null', () => {
    expect(isLocatorReady({
      locator: mockLoc('a'),
      credentialId: null,
      parentValues: {},
    })).toBe(false);
  });

  it('true for root locator with credential', () => {
    expect(isLocatorReady({
      locator: mockLoc('a'),
      credentialId: 'cred-1',
      parentValues: {},
    })).toBe(true);
  });

  it('false when parent value is missing', () => {
    expect(isLocatorReady({
      locator: mockLoc('b', 'a'),
      credentialId: 'cred-1',
      parentValues: {},
    })).toBe(false);
  });

  it('false when parent value is empty string', () => {
    expect(isLocatorReady({
      locator: mockLoc('b', 'a'),
      credentialId: 'cred-1',
      parentValues: { a: '' },
    })).toBe(false);
  });

  it('true when parent value is set', () => {
    expect(isLocatorReady({
      locator: mockLoc('b', 'a'),
      credentialId: 'cred-1',
      parentValues: { a: 'value-a' },
    })).toBe(true);
  });
});

// ──────────────────────────────────────────────────────────────────
// buildFetchContext
// ──────────────────────────────────────────────────────────────────

describe('buildFetchContext', () => {
  it('empty parentValues for root locator', () => {
    const a = mockLoc('a');
    const ctx = buildFetchContext({
      locator: a,
      credentialId: 'cred-1',
      params: {},
      locators: [a],
    });
    expect(ctx).toEqual({ credentialId: 'cred-1', parentValues: {} });
  });

  it('populates direct parent value', () => {
    const a = mockLoc('a');
    const b = mockLoc('b', 'a');
    const ctx = buildFetchContext({
      locator: b,
      credentialId: 'cred-1',
      params: { a: 'val-a' },
      locators: [a, b],
    });
    expect(ctx.parentValues).toEqual({ a: 'val-a' });
  });

  it('populates transitive ancestors', () => {
    const a = mockLoc('a');
    const b = mockLoc('b', 'a');
    const c = mockLoc('c', 'b');
    const ctx = buildFetchContext({
      locator: c,
      credentialId: 'cred-1',
      params: { a: 'val-a', b: 'val-b' },
      locators: [a, b, c],
    });
    expect(ctx.parentValues).toEqual({ a: 'val-a', b: 'val-b' });
  });

  it('omits ancestors with empty value', () => {
    const a = mockLoc('a');
    const b = mockLoc('b', 'a');
    const c = mockLoc('c', 'b');
    const ctx = buildFetchContext({
      locator: c,
      credentialId: 'cred-1',
      params: { b: 'val-b' },
      locators: [a, b, c],
    });
    expect(ctx.parentValues).toEqual({ b: 'val-b' });
  });
});

// ──────────────────────────────────────────────────────────────────
// extractLocatorValue
// ──────────────────────────────────────────────────────────────────

describe('extractLocatorValue', () => {
  it('returns empty string for missing key', () => {
    expect(extractLocatorValue({}, 'a')).toBe('');
  });

  it('returns string value when present', () => {
    expect(extractLocatorValue({ a: 'val' }, 'a')).toBe('val');
  });

  it('returns empty string for non-string value (silent coerce)', () => {
    expect(extractLocatorValue({ a: 42 }, 'a')).toBe('');
    expect(extractLocatorValue({ a: null }, 'a')).toBe('');
    expect(extractLocatorValue({ a: { nested: 'x' } }, 'a')).toBe('');
  });
});

// ──────────────────────────────────────────────────────────────────
// writeLocatorValue
// ──────────────────────────────────────────────────────────────────

describe('writeLocatorValue', () => {
  it('sets value on empty params', () => {
    const out = writeLocatorValue({
      params: {}, locatorId: 'a', value: 'val', locators: [mockLoc('a')],
    });
    expect(out).toEqual({ a: 'val' });
  });

  it('overwrites existing value', () => {
    const out = writeLocatorValue({
      params: { a: 'old' }, locatorId: 'a', value: 'new', locators: [mockLoc('a')],
    });
    expect(out).toEqual({ a: 'new' });
  });

  it('cascade-clears descendants when parent changes', () => {
    const a = mockLoc('a');
    const b = mockLoc('b', 'a');
    const c = mockLoc('c', 'b');
    const out = writeLocatorValue({
      params: { a: 'old-a', b: 'old-b', c: 'old-c' },
      locatorId: 'a',
      value: 'new-a',
      locators: [a, b, c],
    });
    expect(out).toEqual({ a: 'new-a' });
    expect(out.b).toBeUndefined();
    expect(out.c).toBeUndefined();
  });

  it('preserves siblings + unrelated keys', () => {
    const a = mockLoc('a');
    const b = mockLoc('b'); // unrelated
    const out = writeLocatorValue({
      params: { a: 'old-a', b: 'val-b', extra: 'keep' },
      locatorId: 'a',
      value: 'new-a',
      locators: [a, b],
    });
    expect(out).toEqual({ a: 'new-a', b: 'val-b', extra: 'keep' });
  });

  it('deletes key when value is empty string', () => {
    const out = writeLocatorValue({
      params: { a: 'val' }, locatorId: 'a', value: '', locators: [mockLoc('a')],
    });
    expect(out).toEqual({});
  });

  it('clearing parent also clears descendants', () => {
    const a = mockLoc('a');
    const b = mockLoc('b', 'a');
    const out = writeLocatorValue({
      params: { a: 'val-a', b: 'val-b' },
      locatorId: 'a',
      value: '',
      locators: [a, b],
    });
    expect(out).toEqual({});
  });

  it('returns new object (immutable)', () => {
    const params = { a: 'val' };
    const out = writeLocatorValue({
      params, locatorId: 'a', value: 'new', locators: [mockLoc('a')],
    });
    expect(out).not.toBe(params);
    expect(params).toEqual({ a: 'val' }); // original untouched
  });
});

// ──────────────────────────────────────────────────────────────────
// allLocatorsResolved + unresolvedLocatorIds
// ──────────────────────────────────────────────────────────────────

describe('allLocatorsResolved', () => {
  it('true when all have values', () => {
    const a = mockLoc('a');
    const b = mockLoc('b', 'a');
    expect(allLocatorsResolved({
      locators: [a, b],
      params: { a: 'va', b: 'vb' },
    })).toBe(true);
  });

  it('false when any is missing', () => {
    const a = mockLoc('a');
    const b = mockLoc('b', 'a');
    expect(allLocatorsResolved({
      locators: [a, b],
      params: { a: 'va' },
    })).toBe(false);
  });

  it('true for empty locators', () => {
    expect(allLocatorsResolved({ locators: [], params: {} })).toBe(true);
  });
});

describe('unresolvedLocatorIds', () => {
  it('returns missing ids in topological order', () => {
    const a = mockLoc('a');
    const b = mockLoc('b', 'a');
    const c = mockLoc('c', 'b');
    expect(unresolvedLocatorIds({
      locators: [a, b, c],
      params: {},
    })).toEqual(['a', 'b', 'c']);
  });

  it('returns only missing', () => {
    const a = mockLoc('a');
    const b = mockLoc('b', 'a');
    expect(unresolvedLocatorIds({
      locators: [a, b],
      params: { a: 'va' },
    })).toEqual(['b']);
  });

  it('returns [] when all resolved', () => {
    const a = mockLoc('a');
    expect(unresolvedLocatorIds({
      locators: [a],
      params: { a: 'va' },
    })).toEqual([]);
  });
});

// ──────────────────────────────────────────────────────────────────
// Composability — buildFetchUrl integrates with helpers correctly
// ──────────────────────────────────────────────────────────────────

describe('Composability with adapter buildFetchUrl', () => {
  it('produces correct URL for Airtable bases (root locator)', () => {
    const baseId = mockLoc('baseId', undefined, ({ credentialId }) =>
      `/api/services/airtable/bases?credentialId=${credentialId}`);
    const ctx = buildFetchContext({
      locator: baseId,
      credentialId: 'cred-1',
      params: {},
      locators: [baseId],
    });
    expect(baseId.buildFetchUrl(ctx)).toBe('/api/services/airtable/bases?credentialId=cred-1');
  });

  it('produces correct URL for Airtable tables (depends on baseId)', () => {
    const baseId = mockLoc('baseId');
    const tableId = mockLoc('tableId', 'baseId', ({ credentialId, parentValues }) => {
      const base = parentValues.baseId;
      if (!base) return null;
      return `/api/services/airtable/tables?credentialId=${credentialId}&baseId=${base}`;
    });
    const ctx = buildFetchContext({
      locator: tableId,
      credentialId: 'cred-1',
      params: { baseId: 'app123' },
      locators: [baseId, tableId],
    });
    expect(tableId.buildFetchUrl(ctx))
      .toBe('/api/services/airtable/tables?credentialId=cred-1&baseId=app123');
  });

  it('returns null URL when parent missing (gates fetch)', () => {
    const tableId = mockLoc('tableId', 'baseId', ({ parentValues }) => {
      return parentValues.baseId ? `/x?b=${parentValues.baseId}` : null;
    });
    const ctx = buildFetchContext({
      locator: tableId,
      credentialId: 'cred-1',
      params: {},
      locators: [mockLoc('baseId'), tableId],
    });
    expect(tableId.buildFetchUrl(ctx)).toBeNull();
  });
});
