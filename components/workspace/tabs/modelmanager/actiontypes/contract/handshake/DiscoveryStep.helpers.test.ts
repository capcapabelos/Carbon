// ═══════════════════════════════════════════════════════════════════
// contract/handshake/DiscoveryStep.helpers.test.ts — Fase 6.3
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import type {
  HandshakeUIAdapter,
  LocatorDescriptor,
  UIActionProfile,
} from '@/lib/handshake/ui/adapters/types';
import type { ServiceSchemaSnapshot } from '@/lib/handshake/types';
import {
  describeMode,
  isReadyToDiscover,
  listMissingLocators,
  resolveDiscoveryMode,
  summarizeSnapshot,
  type DiscoveryMode,
} from './DiscoveryStep.helpers';

// ──────────────────────────────────────────────────────────────────
// Fixtures
// ──────────────────────────────────────────────────────────────────

function makeLocator(
  id: string,
  parentLocatorId?: string,
): LocatorDescriptor {
  return {
    id,
    label: id,
    parentLocatorId,
    buildFetchUrl: () => `/${id}`,
    parseResponse: () => [],
  };
}

function makeAdapter(opts: {
  locators?: LocatorDescriptor[];
} = {}): HandshakeUIAdapter {
  return {
    service: 'mock',
    displayName: 'Mock',
    actionProfile: (): UIActionProfile | null => null,
    supportedOperations: () => [],
    supportedResources: () => [],
    locators: opts.locators,
  };
}

function snapshot(serviceData: Record<string, unknown>): ServiceSchemaSnapshot {
  return {
    service: 'airtable',
    version: 'v0',
    discoveredAt: '2026-04-27T10:00:00Z',
    serviceData,
  };
}

// ════════════════════════════════════════════════════════════════════
// resolveDiscoveryMode
// ════════════════════════════════════════════════════════════════════

describe('resolveDiscoveryMode', () => {
  it('returns "no-adapter" when adapter is undefined', () => {
    expect(resolveDiscoveryMode({
      adapter: undefined, credentialId: 'cred-1', params: {},
      snapshot: null, isDiscovering: false, error: null,
    })).toBe<DiscoveryMode>('no-adapter');
  });

  it('returns "no-credential" when credentialId is null', () => {
    expect(resolveDiscoveryMode({
      adapter: makeAdapter(), credentialId: null, params: {},
      snapshot: null, isDiscovering: false, error: null,
    })).toBe<DiscoveryMode>('no-credential');
  });

  it('returns "awaiting-locators" when locators are not all resolved', () => {
    const adapter = makeAdapter({
      locators: [makeLocator('baseId'), makeLocator('tableId', 'baseId')],
    });
    expect(resolveDiscoveryMode({
      adapter, credentialId: 'cred-1', params: {},
      snapshot: null, isDiscovering: false, error: null,
    })).toBe<DiscoveryMode>('awaiting-locators');

    expect(resolveDiscoveryMode({
      adapter, credentialId: 'cred-1', params: { baseId: 'app1' },
      snapshot: null, isDiscovering: false, error: null,
    })).toBe<DiscoveryMode>('awaiting-locators');
  });

  it('returns "ready" when all locators resolved + credential set', () => {
    const adapter = makeAdapter({
      locators: [makeLocator('baseId'), makeLocator('tableId', 'baseId')],
    });
    expect(resolveDiscoveryMode({
      adapter, credentialId: 'cred-1',
      params: { baseId: 'app1', tableId: 'tbl1' },
      snapshot: null, isDiscovering: false, error: null,
    })).toBe<DiscoveryMode>('ready');
  });

  it('returns "ready" for adapter without locators (e.g., service with no resource picker)', () => {
    expect(resolveDiscoveryMode({
      adapter: makeAdapter({ locators: [] }),
      credentialId: 'cred-1', params: {},
      snapshot: null, isDiscovering: false, error: null,
    })).toBe<DiscoveryMode>('ready');

    expect(resolveDiscoveryMode({
      adapter: makeAdapter(), // locators undefined
      credentialId: 'cred-1', params: {},
      snapshot: null, isDiscovering: false, error: null,
    })).toBe<DiscoveryMode>('ready');
  });

  it('returns "discovering" when isDiscovering=true (overrides everything)', () => {
    expect(resolveDiscoveryMode({
      adapter: makeAdapter(), credentialId: 'cred-1', params: {},
      snapshot: null, isDiscovering: true, error: null,
    })).toBe<DiscoveryMode>('discovering');

    // Even when snapshot exists (re-discovering)
    expect(resolveDiscoveryMode({
      adapter: makeAdapter(), credentialId: 'cred-1', params: {},
      snapshot: snapshot({}), isDiscovering: true, error: null,
    })).toBe<DiscoveryMode>('discovering');
  });

  it('returns "error" when error is set (overrides snapshot/ready)', () => {
    expect(resolveDiscoveryMode({
      adapter: makeAdapter(), credentialId: 'cred-1', params: {},
      snapshot: null, isDiscovering: false, error: 'rate limited',
    })).toBe<DiscoveryMode>('error');
  });

  it('returns "success" when snapshot exists (and not discovering / no error)', () => {
    expect(resolveDiscoveryMode({
      adapter: makeAdapter(), credentialId: 'cred-1', params: {},
      snapshot: snapshot({}), isDiscovering: false, error: null,
    })).toBe<DiscoveryMode>('success');
  });

  it('precedence: discovering > error > snapshot > pre-discovery checks', () => {
    const base = {
      adapter: makeAdapter(), credentialId: 'cred-1', params: {},
      snapshot: snapshot({}),
    };
    expect(resolveDiscoveryMode({ ...base, isDiscovering: true,  error: 'x' })).toBe('discovering');
    expect(resolveDiscoveryMode({ ...base, isDiscovering: false, error: 'x' })).toBe('error');
    expect(resolveDiscoveryMode({ ...base, isDiscovering: false, error: null })).toBe('success');
  });
});

// ════════════════════════════════════════════════════════════════════
// isReadyToDiscover
// ════════════════════════════════════════════════════════════════════

describe('isReadyToDiscover', () => {
  it('true only when mode is "ready"', () => {
    const adapter = makeAdapter({ locators: [makeLocator('baseId')] });
    expect(isReadyToDiscover({
      adapter, credentialId: 'cred-1', params: { baseId: 'app1' },
      snapshot: null, isDiscovering: false, error: null,
    })).toBe(true);

    expect(isReadyToDiscover({
      adapter, credentialId: null, params: {},
      snapshot: null, isDiscovering: false, error: null,
    })).toBe(false);

    expect(isReadyToDiscover({
      adapter, credentialId: 'cred-1', params: {},
      snapshot: null, isDiscovering: false, error: null,
    })).toBe(false);

    // Already-discovered does NOT block re-discovery — but mode='success'
    // means user must hit "Re-discover" first to clear snapshot.
    expect(isReadyToDiscover({
      adapter, credentialId: 'cred-1', params: { baseId: 'app1' },
      snapshot: snapshot({}), isDiscovering: false, error: null,
    })).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// summarizeSnapshot
// ════════════════════════════════════════════════════════════════════

describe('summarizeSnapshot', () => {
  it('returns null for null snapshot', () => {
    expect(summarizeSnapshot(null)).toBeNull();
  });

  it('extracts table.name + fields count for Airtable shape', () => {
    expect(summarizeSnapshot(snapshot({
      base:  { id: 'app1', name: 'CRM' },
      table: { id: 'tbl1', name: 'Customers' },
      fields: [
        { id: 'f1', name: 'Name' },
        { id: 'f2', name: 'Email' },
        { id: 'f3', name: 'Phone' },
      ],
    }))).toEqual({
      resourceLabel: 'Customers',
      fieldCount:    3,
      version:       'v0',
      discoveredAt:  '2026-04-27T10:00:00Z',
    });
  });

  it('falls back to channel.name for Slack-shape', () => {
    const out = summarizeSnapshot(snapshot({
      channel: { id: 'C123', name: 'general' },
      fields:  [],
    }));
    expect(out?.resourceLabel).toBe('general');
  });

  it('falls back to database.title for Notion-shape', () => {
    const out = summarizeSnapshot(snapshot({
      database: { id: 'db1', title: 'Tasks' },
      fields:   [],
    }));
    expect(out?.resourceLabel).toBe('Tasks');
  });

  it('null resourceLabel when shape unrecognized', () => {
    const out = summarizeSnapshot(snapshot({
      mystery: 'data',
      fields:  [{ name: 'a' }],
    }));
    expect(out?.resourceLabel).toBeNull();
    expect(out?.fieldCount).toBe(1);
  });

  it('zero fieldCount when serviceData.fields is missing or non-array', () => {
    expect(summarizeSnapshot(snapshot({
      table: { name: 'X' },
    }))?.fieldCount).toBe(0);
    expect(summarizeSnapshot(snapshot({
      table: { name: 'X' }, fields: 'not-an-array',
    }))?.fieldCount).toBe(0);
  });

  it('preserves version + discoveredAt verbatim', () => {
    const out = summarizeSnapshot({
      service: 'airtable', version: 'v2', discoveredAt: '2099-12-31T23:59:00Z',
      serviceData: {},
    });
    expect(out?.version).toBe('v2');
    expect(out?.discoveredAt).toBe('2099-12-31T23:59:00Z');
  });
});

// ════════════════════════════════════════════════════════════════════
// describeMode
// ════════════════════════════════════════════════════════════════════

describe('describeMode', () => {
  it('returns a non-empty string for every mode', () => {
    const modes: DiscoveryMode[] = [
      'no-adapter', 'no-credential', 'awaiting-locators',
      'ready', 'discovering', 'error', 'success',
    ];
    for (const m of modes) {
      const msg = describeMode(m);
      expect(typeof msg).toBe('string');
      expect(msg.length).toBeGreaterThan(0);
    }
  });

  it('error message hints at retry', () => {
    expect(describeMode('error')).toMatch(/retry|try/i);
  });

  it('discovery in-flight uses present-continuous', () => {
    expect(describeMode('discovering')).toMatch(/discovering/i);
  });
});

// ════════════════════════════════════════════════════════════════════
// listMissingLocators
// ════════════════════════════════════════════════════════════════════

describe('listMissingLocators', () => {
  it('returns [] for undefined adapter', () => {
    expect(listMissingLocators(undefined, {})).toEqual([]);
  });

  it('returns [] for adapter without locators', () => {
    expect(listMissingLocators(makeAdapter(), {})).toEqual([]);
    expect(listMissingLocators(makeAdapter({ locators: [] }), {})).toEqual([]);
  });

  it('lists all unresolved when none filled', () => {
    const adapter = makeAdapter({
      locators: [makeLocator('baseId'), makeLocator('tableId', 'baseId')],
    });
    expect(listMissingLocators(adapter, {})).toEqual(['baseId', 'tableId']);
  });

  it('lists only the unresolved (topologically ordered)', () => {
    const adapter = makeAdapter({
      locators: [makeLocator('baseId'), makeLocator('tableId', 'baseId')],
    });
    expect(listMissingLocators(adapter, { baseId: 'app1' })).toEqual(['tableId']);
  });

  it('returns [] when all resolved', () => {
    const adapter = makeAdapter({
      locators: [makeLocator('baseId'), makeLocator('tableId', 'baseId')],
    });
    expect(listMissingLocators(adapter, { baseId: 'app1', tableId: 'tbl1' }))
      .toEqual([]);
  });
});
