// ═══════════════════════════════════════════════════════════════════
// lib/executors/services/awsDynamoDb.contracts.test.ts — Fase 7.4
//
// Smoke test del wiring de Fase 7.4:
//
//   1. Executor `supportedContracts` elevado de ['governed'] →
//      ['governed', 'reciprocal', 'inbound', 'outbound']. Esto autoriza
//      al wizard a permitir ontological contracts para action_types
//      DynamoDB.
//
//   2. El side-effect import en `lib/executors/actiontype/index.ts`
//      registra el `awsDynamoDbHandshakeAdapter` en el global registry.
//      Cuando un version DynamoDB tiene un handshake firmado, el
//      dispatcher (Fase 6.5) puede resolverlo via `getAdapter('awsdynamodb')`.
//
// Test agnóstico de DB y SDK — no ejecuta el executor, solo valida
// el state estático del paradigma post-elevación.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';

import { awsDynamoDbExecutor }            from './awsDynamoDb.executor';
import { awsDynamoDbHandshakeAdapter }    from '@/lib/handshake/adapters/awsDynamoDb';
import { tryGetAdapter, registeredServices } from '@/lib/handshake/adapters/registry';

// IMPORTANT: importamos directamente los módulos adapter (lo MISMO
// que hace el dispatcher en `lib/executors/actiontype/index.ts:52-53`
// vía side-effect). Cargar el dispatcher completo aquí arrastraría
// dependencias runtime (Redis, queue workers) que no aplican al test
// estructural. Verificamos el side-effect del import del adapter, que
// es la única línea que el wiring de Fase 7.4 añade al dispatcher.
import '@/lib/handshake/adapters/airtable';
import '@/lib/handshake/adapters/awsDynamoDb';

// ──────────────────────────────────────────────────────────────────
// 1. supportedContracts elevation (lift `governed` → 4 contracts)
// ──────────────────────────────────────────────────────────────────

describe('awsDynamoDbExecutor.supportedContracts (Fase 7.4)', () => {
  it('includes the four canonical contracts', () => {
    expect(awsDynamoDbExecutor.supportedContracts).toEqual([
      'governed', 'reciprocal', 'inbound', 'outbound',
    ]);
  });

  it('still supports governed (backwards-compat — KV use cases)', () => {
    expect(awsDynamoDbExecutor.supportedContracts).toContain('governed');
  });

  it('opens reciprocal/inbound/outbound for ontological tables', () => {
    expect(awsDynamoDbExecutor.supportedContracts).toContain('reciprocal');
    expect(awsDynamoDbExecutor.supportedContracts).toContain('inbound');
    expect(awsDynamoDbExecutor.supportedContracts).toContain('outbound');
  });
});

// ──────────────────────────────────────────────────────────────────
// 2. Dispatcher side-effect — adapter registered post-import
// ──────────────────────────────────────────────────────────────────

describe('handshake adapter side-effect (Fase 7.4)', () => {
  it('registers awsDynamoDbHandshakeAdapter in the global registry', () => {
    const found = tryGetAdapter('awsdynamodb');
    expect(found).toBe(awsDynamoDbHandshakeAdapter);
  });

  it('co-existes with the airtable adapter (both registered)', () => {
    const services = registeredServices();
    expect(services).toContain('airtable');
    expect(services).toContain('awsdynamodb');
  });

  it('the registered adapter exposes the 4 canonical operations', () => {
    const adapter = tryGetAdapter('awsdynamodb');
    expect(adapter).toBeDefined();
    expect(() => adapter!.actionProfile('item', 'upsert')).not.toThrow();
    expect(() => adapter!.actionProfile('item', 'get')).not.toThrow();
    expect(() => adapter!.actionProfile('item', 'getAll')).not.toThrow();
    expect(() => adapter!.actionProfile('item', 'delete')).not.toThrow();
  });

  it('action_type_versions con handshake awsdynamodb resolverían vía registry', () => {
    // Esto es lo que `loadHandshakeByVersion` hace internamente cuando
    // el dispatcher (Fase 6.5) detecta un handshake para una version
    // service=awsdynamodb. Si el registry no tuviera el adapter, el
    // pipeline tiraría UnknownServiceError.
    const adapter = tryGetAdapter('awsdynamodb');
    expect(adapter).toBeDefined();
    expect(adapter!.service).toBe('awsdynamodb');
    expect(adapter!.displayName).toBe('AWS DynamoDB');
  });
});

// ──────────────────────────────────────────────────────────────────
// 3. assembleRequest → executor shape compatibility
// ──────────────────────────────────────────────────────────────────
//
// El handshake adapter produce shapes legacy compatibles con los
// handlers del executor. Verificamos contract-shape sin ejecutar
// (sin SDK, sin DB) — pure structural test.

describe('assembleRequest produces shapes that the executor consumes (Fase 7.4)', () => {
  const SCHEMA = {
    region: 'us-east-1',
    table:  { name: 'Customers', arn: 'arn:test', status: 'ACTIVE' },
    keySchema: { hashKey: 'customerId', hashType: 'S' as const },
    fields: [],
    indexes: [],
  };

  it('upsert: produces { tableName, dataToSend, fieldsUi } — shape leíble por upsertItem()', () => {
    const profile = awsDynamoDbHandshakeAdapter.actionProfile('item', 'upsert');
    const params = awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA as any,
      resolvedOutbound: { email: 'a@b' },
      identity: { kind: 'fieldMatch', mergeFields: { customerId: 'cust_001' } },
      profile,
    });
    // Shape exacto que `upsertItem()` lee del request.parameters:
    expect(params.tableName).toBe('Customers');
    expect(params.dataToSend).toBe('defineBelow');
    expect(params.fieldsUi).toBeDefined();
    const fieldValues = (params.fieldsUi as any).fieldValues;
    expect(Array.isArray(fieldValues)).toBe(true);
    expect(fieldValues.length).toBeGreaterThan(0);
    // Cada entry es {fieldId, fieldValue} — lee `for (const fv of fieldValues)`
    for (const fv of fieldValues) {
      expect(typeof fv.fieldId).toBe('string');
      expect(fv).toHaveProperty('fieldValue');
    }
  });

  it('get: produces { tableName, keysUi: { keyValues } } — leíble por getItem()', () => {
    const profile = awsDynamoDbHandshakeAdapter.actionProfile('item', 'get');
    const params = awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA as any,
      resolvedOutbound: {},
      identity: { kind: 'fieldMatch', mergeFields: { customerId: 'cust_001' } },
      profile,
    });
    expect(params.tableName).toBe('Customers');
    const keysUi = params.keysUi as any;
    expect(Array.isArray(keysUi.keyValues)).toBe(true);
    // Cada entry es {key, value, type} — lee `buildKeyFromUi()`
    for (const kv of keysUi.keyValues) {
      expect(typeof kv.key).toBe('string');
      expect(typeof kv.value).toBe('string');
      expect(['S', 'N', 'B']).toContain(kv.type);
    }
  });

  it('delete: produces { tableName, keysUi, returnValues } — leíble por deleteItem()', () => {
    const profile = awsDynamoDbHandshakeAdapter.actionProfile('item', 'delete');
    const params = awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA as any,
      resolvedOutbound: {},
      identity: { kind: 'fieldMatch', mergeFields: { customerId: 'x' } },
      profile,
    });
    expect(params.tableName).toBe('Customers');
    expect(params.keysUi).toBeDefined();
    expect(params.returnValues).toBe('NONE');
  });

  it('getAll: produces { tableName, scan } as minimum — leíble por getAllItems()', () => {
    const profile = awsDynamoDbHandshakeAdapter.actionProfile('item', 'getAll');
    const params = awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA as any,
      resolvedOutbound: {},
      identity: { kind: 'insertOnly' },
      profile,
    });
    expect(params.tableName).toBe('Customers');
    // Default: scan=true (Scan command vs Query)
    expect(params.scan).toBe(true);
  });
});
