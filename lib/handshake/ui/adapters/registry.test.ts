// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/registry.test.ts — Fase 5.3
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  allUIAdapters,
  clearUIRegistry,
  getUIAdapter,
  registeredUIServices,
  registerUIAdapter,
  tryGetUIAdapter,
} from './registry';
import { UnknownUIServiceError } from './types';
import type { HandshakeUIAdapter, UIActionProfile } from './types';

function makeMockAdapter(service: string, overrides: Partial<HandshakeUIAdapter> = {}): HandshakeUIAdapter {
  return {
    service,
    displayName: `Mock ${service}`,
    actionProfile: (resource, operation): UIActionProfile | null => ({
      service, resource, operation,
      contract: 'inbound',
      needsIdentity: false, identityKind: 'none',
      hasOutbound: false, hasInbound: true, batchInbound: false,
      staticResponseFields: [],
    }),
    supportedOperations: () => ['list'],
    supportedResources:  () => ['record'],
    ...overrides,
  };
}

beforeEach(() => clearUIRegistry());
afterEach(() => clearUIRegistry());

describe('UI registry: register + getUIAdapter', () => {
  it('registers and retrieves an adapter by service key', () => {
    const a = makeMockAdapter('mock-svc');
    registerUIAdapter(a);
    expect(getUIAdapter('mock-svc')).toBe(a);
  });

  it('overwrites on re-register (last wins)', () => {
    const a = makeMockAdapter('mock-svc');
    const b = makeMockAdapter('mock-svc');
    registerUIAdapter(a);
    registerUIAdapter(b);
    expect(getUIAdapter('mock-svc')).toBe(b);
  });

  it('throws UnknownUIServiceError for unregistered service', () => {
    expect(() => getUIAdapter('nope')).toThrow(UnknownUIServiceError);
  });

  it('UnknownUIServiceError includes registered services in message', () => {
    registerUIAdapter(makeMockAdapter('svc-a'));
    registerUIAdapter(makeMockAdapter('svc-b'));
    try {
      getUIAdapter('nope');
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(UnknownUIServiceError);
      expect((err as UnknownUIServiceError).service).toBe('nope');
      expect((err as Error).message).toMatch(/svc-a/);
      expect((err as Error).message).toMatch(/svc-b/);
    }
  });

  it('rejects adapters without service key', () => {
    expect(() => registerUIAdapter({} as HandshakeUIAdapter))
      .toThrow(/non-empty.*service/);
    expect(() => registerUIAdapter({ service: '' } as HandshakeUIAdapter))
      .toThrow(/non-empty.*service/);
  });
});

describe('UI registry: tryGetUIAdapter', () => {
  it('returns undefined for unregistered (no throw)', () => {
    expect(tryGetUIAdapter('nope')).toBeUndefined();
  });

  it('returns adapter when registered', () => {
    const a = makeMockAdapter('svc-x');
    registerUIAdapter(a);
    expect(tryGetUIAdapter('svc-x')).toBe(a);
  });
});

describe('UI registry: introspection', () => {
  it('registeredUIServices returns sorted list', () => {
    registerUIAdapter(makeMockAdapter('zeta'));
    registerUIAdapter(makeMockAdapter('alpha'));
    registerUIAdapter(makeMockAdapter('mike'));
    expect(registeredUIServices()).toEqual(['alpha', 'mike', 'zeta']);
  });

  it('allUIAdapters returns full adapter objects', () => {
    const a = makeMockAdapter('alpha');
    const b = makeMockAdapter('beta');
    registerUIAdapter(a);
    registerUIAdapter(b);
    const all = allUIAdapters();
    expect(all).toHaveLength(2);
    expect(all).toContain(a);
    expect(all).toContain(b);
  });

  it('returns empty when registry is clear', () => {
    expect(registeredUIServices()).toEqual([]);
    expect(allUIAdapters()).toEqual([]);
  });
});

describe('UI adapter contract: actionProfile', () => {
  it('returns profile for supported operation', () => {
    const a = makeMockAdapter('svc');
    registerUIAdapter(a);
    const profile = getUIAdapter('svc').actionProfile('record', 'list');
    expect(profile).toMatchObject({
      service:   'svc',
      resource:  'record',
      operation: 'list',
      contract:  'inbound',
    });
  });

  it('returns null for unsupported (per adapter convention)', () => {
    const a = makeMockAdapter('svc', {
      actionProfile: (_r, op) => op === 'list' ? {
        service: 'svc', resource: 'record', operation: 'list',
        contract: 'inbound', needsIdentity: false, identityKind: 'none',
        hasOutbound: false, hasInbound: true, batchInbound: false,
        staticResponseFields: [],
      } : null,
    });
    registerUIAdapter(a);
    expect(getUIAdapter('svc').actionProfile('record', 'unknown')).toBeNull();
  });
});
