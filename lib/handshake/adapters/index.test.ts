// ═══════════════════════════════════════════════════════════════════
// lib/handshake/adapters/index.test.ts — Fase 8.1
//
// Verifica que el barrel side-effect registra TODOS los handshake
// adapters al import. Closure del Bug 1 del audit Fase 7.5: las routes
// API que importen el barrel resuelven `getAdapter('awsdynamodb')` y
// `getAdapter('airtable')` sin imports adicionales.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';

// Side-effect: importar el barrel registra los adapters.
import '@/lib/handshake/adapters';

import { airtableHandshakeAdapter } from './airtable';
import { awsDynamoDbHandshakeAdapter } from './awsDynamoDb';
import { tryGetAdapter, registeredServices } from './registry';

// ──────────────────────────────────────────────────────────────────
// Barrel auto-registers all known adapters
// ──────────────────────────────────────────────────────────────────

describe('handshake adapters barrel (Fase 8.1)', () => {
  it('registers airtable adapter', () => {
    expect(tryGetAdapter('airtable')).toBe(airtableHandshakeAdapter);
  });

  it('registers awsdynamodb adapter', () => {
    expect(tryGetAdapter('awsdynamodb')).toBe(awsDynamoDbHandshakeAdapter);
  });

  it('registeredServices includes both adapters', () => {
    const services = registeredServices();
    expect(services).toContain('airtable');
    expect(services).toContain('awsdynamodb');
  });
});

// ──────────────────────────────────────────────────────────────────
// Re-exports — types + registry surface
// ──────────────────────────────────────────────────────────────────
//
// El barrel re-exporta types + registry para consumers que quieran
// `import { getAdapter } from '@/lib/handshake/adapters'` en vez del
// path interno. Verificamos que los símbolos públicos están expuestos.

describe('handshake adapters barrel — re-exports', () => {
  it('exports getAdapter, tryGetAdapter, registeredServices', async () => {
    const mod = await import('@/lib/handshake/adapters');
    expect(typeof mod.getAdapter).toBe('function');
    expect(typeof mod.tryGetAdapter).toBe('function');
    expect(typeof mod.registeredServices).toBe('function');
  });

  it('exports UnknownServiceError', async () => {
    const mod = await import('@/lib/handshake/adapters');
    expect(typeof mod.UnknownServiceError).toBe('function');
  });

  it('exports SchemaDiscoveryError', async () => {
    const mod = await import('@/lib/handshake/adapters');
    expect(typeof mod.SchemaDiscoveryError).toBe('function');
  });

  it('exports type-safety errors (Fase 6.1)', async () => {
    const mod = await import('@/lib/handshake/adapters');
    expect(typeof mod.UnknownNativeTypeError).toBe('function');
    expect(typeof mod.UnsafeSerializationError).toBe('function');
  });
});

// ──────────────────────────────────────────────────────────────────
// Closes Bug 1 — both adapters resolvable from a single import
// ──────────────────────────────────────────────────────────────────

describe('Bug 1 closure — single barrel covers all known services', () => {
  it('a fresh consumer importing only the barrel resolves both adapters', async () => {
    // Simula la situación del wizard route: solo importa el barrel.
    // No hay conocimiento explícito de qué services existen.
    const mod = await import('@/lib/handshake/adapters');
    expect(mod.getAdapter('airtable')).toBeDefined();
    expect(mod.getAdapter('awsdynamodb')).toBeDefined();
  });

  it('unknown service still throws (no false positives)', async () => {
    const mod = await import('@/lib/handshake/adapters');
    expect(() => mod.getAdapter('nonexistent-service')).toThrow();
  });
});
