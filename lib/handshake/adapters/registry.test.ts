// ═══════════════════════════════════════════════════════════════════
// lib/handshake/adapters/registry.test.ts — Fase 4
//
// Tests del adapter registry. El registry es service-agnostic;
// usamos un MockAdapter para no depender de Airtable aquí.
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  UnknownServiceError,
  clearRegistry,
  getAdapter,
  register,
  registeredServices,
  tryGetAdapter,
} from './registry';
import type { HandshakeServiceAdapter } from './types';

function makeMockAdapter(service: string): HandshakeServiceAdapter {
  return {
    service,
    displayName: `Mock ${service}`,
    discoverSchema: async () => ({
      service, version: '1', discoveredAt: '2026-01-01T00:00:00.000Z', serviceData: {},
    }),
    actionProfile: () => ({
      service, resource: 'r', operation: 'op', contract: 'inbound',
      needsIdentity: false, identityKind: 'none',
      hasOutbound: false, hasInbound: true, batchInbound: false,
    }),
    nativeTypeToCanonical: () => null,
    canonicalToNativeType: () => null,
    isWritable: () => false,
    nativeTypes: () => [],
    assembleRequest: () => ({}),
    parseResponse:   () => [],
  };
}

beforeEach(() => clearRegistry());
afterEach(() => clearRegistry());

describe('registry: register + getAdapter', () => {
  it('registers and retrieves an adapter by service key', () => {
    const a = makeMockAdapter('mock-svc');
    register(a);
    expect(getAdapter('mock-svc')).toBe(a);
  });

  it('overwrites on re-register (last wins)', () => {
    const a = makeMockAdapter('mock-svc');
    const b = makeMockAdapter('mock-svc');
    register(a);
    register(b);
    expect(getAdapter('mock-svc')).toBe(b);
  });

  it('throws UnknownServiceError for unregistered service', () => {
    expect(() => getAdapter('nope')).toThrow(UnknownServiceError);
  });

  it('UnknownServiceError lists registered services in message', () => {
    register(makeMockAdapter('svc-a'));
    register(makeMockAdapter('svc-b'));
    try {
      getAdapter('nope');
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(UnknownServiceError);
      expect((err as UnknownServiceError).service).toBe('nope');
      expect((err as Error).message).toMatch(/svc-a/);
      expect((err as Error).message).toMatch(/svc-b/);
    }
  });

  it('rejects adapters without service key', () => {
    expect(() => register({} as HandshakeServiceAdapter)).toThrow(/non-empty.*service/);
    expect(() => register({ service: '' } as HandshakeServiceAdapter)).toThrow(/non-empty.*service/);
  });
});

describe('registry: tryGetAdapter', () => {
  it('returns undefined for unregistered (no throw)', () => {
    expect(tryGetAdapter('nope')).toBeUndefined();
  });

  it('returns adapter when registered', () => {
    const a = makeMockAdapter('svc-x');
    register(a);
    expect(tryGetAdapter('svc-x')).toBe(a);
  });
});

describe('registry: registeredServices', () => {
  it('returns empty when registry is clear', () => {
    expect(registeredServices()).toEqual([]);
  });

  it('returns sorted list', () => {
    register(makeMockAdapter('zeta'));
    register(makeMockAdapter('alpha'));
    register(makeMockAdapter('mike'));
    expect(registeredServices()).toEqual(['alpha', 'mike', 'zeta']);
  });
});

describe('registry: airtable adapter integration', () => {
  it('register + lookup roundtrip for the real airtable adapter', async () => {
    const { airtableHandshakeAdapter } = await import('./airtable');
    register(airtableHandshakeAdapter);
    const fetched = getAdapter('airtable');
    expect(fetched).toBe(airtableHandshakeAdapter);
    expect(fetched.service).toBe('airtable');
    expect(fetched.displayName).toBe('Airtable');
  });
});
