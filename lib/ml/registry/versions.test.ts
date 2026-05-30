// lib/ml/registry/versions.test.ts
//
// Unit tests for the model-versions service. Focus areas:
//  - rowToVersion mapping
//  - monotonic version assignment from a populated table
//  - retry on UNIQUE collision (race tolerance)
//  - VERSION_RACE_EXHAUSTED after MAX_VERSION_RACE_ATTEMPTS conflicts
//  - VersionNotFoundError on missing rows
//  - DB-error wrapping codes

import { describe, expect, it } from 'vitest';
import { makeFakeDb } from './_fake-supabase';
import {
  RegistryError,
  VersionNotFoundError,
  VersionRaceExhaustedError,
} from './errors';
import {
  getVersionById,
  getVersionByIdForServing,
  getVersionByNumber,
  getVersionByNumberForServing,
  listVersions,
  registerVersion,
} from './versions';
import { isEncryptedAuthToken } from './external-secrets';


function seedVersion(over: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'v-1',
    model_id: 'm-1',
    version: 1,
    run_id: 'run-1',
    artifact_uri: 's3://bucket/model.joblib',
    artifact_hash: 'sha-x',
    size_bytes: 1024,
    signature: { inputs: [{ name: 'age', type: 'int' }], outputs: [{ name: 'y', type: 'int' }] },
    metrics: { accuracy: 0.9 },
    stage: 'none',
    description: null,
    created_by: null,
    created_at: 't0',
    updated_at: 't1',
    ...over,
  };
}


describe('registerVersion — happy path', () => {
  it('assigns version=1 when no prior versions exist', async () => {
    const fake = makeFakeDb();
    fake.nextDefaults('ml_model_versions', {
      id: 'v-new',
      created_at: 't',
      updated_at: 't',
    });

    const v = await registerVersion(fake.client, {
      modelId: 'm-1',
      runId: 'run-1',
      artifactUri: 's3://x/model.joblib',
      artifactHash: 'sha-x',
      sizeBytes: 999,
      signature: { inputs: [], outputs: [] },
      metrics: { roc_auc: 0.85 },
    });

    expect(v.modelId).toBe('m-1');
    expect(v.version).toBe(1);
    expect(v.stage).toBe('none');
    expect(v.metrics.roc_auc).toBe(0.85);
    expect(fake.inserts).toHaveLength(1);
    expect(fake.inserts[0].payload).toMatchObject({
      model_id: 'm-1',
      version: 1,
      run_id: 'run-1',
      artifact_uri: 's3://x/model.joblib',
      stage: 'none',
    });
  });

  it('assigns max(version)+1 when versions exist', async () => {
    const fake = makeFakeDb({
      ml_model_versions: [
        seedVersion({ id: 'v-1', version: 1 }),
        seedVersion({ id: 'v-2', version: 2 }),
        seedVersion({ id: 'v-3', version: 3 }),
      ],
    });
    fake.nextDefaults('ml_model_versions', { id: 'v-new' });

    const v = await registerVersion(fake.client, {
      modelId: 'm-1',
      artifactUri: 's3://x',
    });
    expect(v.version).toBe(4);
  });

  it('defaults runId, hash, size, signature, metrics, description when not provided', async () => {
    const fake = makeFakeDb();
    fake.nextDefaults('ml_model_versions', { id: 'v-new' });

    const v = await registerVersion(fake.client, {
      modelId: 'm-1',
      artifactUri: 's3://x',
    });
    expect(v.runId).toBeNull();
    expect(v.artifactHash).toBeNull();
    expect(v.sizeBytes).toBeNull();
    expect(v.signature).toEqual({ inputs: [], outputs: [] });
    expect(v.metrics).toEqual({});
    expect(v.description).toBeNull();
  });

  it('only filters by model_id when computing the next version', async () => {
    const fake = makeFakeDb({
      ml_model_versions: [
        seedVersion({ id: 'a', model_id: 'm-1', version: 5 }),
        seedVersion({ id: 'b', model_id: 'm-2', version: 99 }),
      ],
    });
    fake.nextDefaults('ml_model_versions', { id: 'v-new' });

    const v = await registerVersion(fake.client, {
      modelId: 'm-1',
      artifactUri: 's3://x',
    });
    expect(v.version).toBe(6);
  });
});


describe('registerVersion — race / failures', () => {
  it('retries on 23505 (UNIQUE collision) and succeeds on next attempt', async () => {
    const fake = makeFakeDb();
    // First attempt: 23505. Second attempt: success.
    fake.failNext('ml_model_versions', 'insert', {
      code: '23505',
      message: 'duplicate key',
    });
    fake.nextDefaults('ml_model_versions', { id: 'v-final' });

    const v = await registerVersion(fake.client, {
      modelId: 'm-1',
      artifactUri: 's3://x',
    });
    expect(v.id).toBe('v-final');
    expect(v.version).toBe(1);
  });

  it('throws VersionRaceExhaustedError when all attempts collide', async () => {
    const fake = makeFakeDb();
    for (let i = 0; i < 5; i += 1) {
      fake.failNext('ml_model_versions', 'insert', {
        code: '23505',
        message: 'duplicate key',
      });
    }
    await expect(
      registerVersion(fake.client, { modelId: 'm-1', artifactUri: 's3://x' }),
    ).rejects.toBeInstanceOf(VersionRaceExhaustedError);
  });

  it('does not retry on non-23505 errors', async () => {
    const fake = makeFakeDb();
    fake.failNext('ml_model_versions', 'insert', { message: 'connection lost' });
    await expect(
      registerVersion(fake.client, { modelId: 'm-1', artifactUri: 's3://x' }),
    ).rejects.toMatchObject({ code: 'VERSION_INSERT_FAILED' });
    expect(fake.inserts).toHaveLength(1);
  });

  it('wraps version-lookup failures as VERSION_LOOKUP_FAILED', async () => {
    const fake = makeFakeDb();
    fake.failNext('ml_model_versions', 'select', { message: 'rls denied' });
    await expect(
      registerVersion(fake.client, { modelId: 'm-1', artifactUri: 's3://x' }),
    ).rejects.toMatchObject({ code: 'VERSION_LOOKUP_FAILED' });
  });
});


describe('getVersionById', () => {
  it('returns the camelCased row when found', async () => {
    const fake = makeFakeDb({ ml_model_versions: [seedVersion()] });
    const v = await getVersionById(fake.client, 'v-1');
    expect(v.id).toBe('v-1');
    expect(v.modelId).toBe('m-1');
    expect(v.runId).toBe('run-1');
  });

  it('throws VersionNotFoundError when missing', async () => {
    const fake = makeFakeDb();
    await expect(getVersionById(fake.client, 'nope')).rejects.toBeInstanceOf(
      VersionNotFoundError,
    );
  });

  it('coerces null signature/metrics to safe defaults', async () => {
    const fake = makeFakeDb({
      ml_model_versions: [seedVersion({
        id: 'v-empty',
        signature: null as unknown as object,
        metrics: null as unknown as object,
      })],
    });
    const v = await getVersionById(fake.client, 'v-empty');
    expect(v.signature).toEqual({ inputs: [], outputs: [] });
    expect(v.metrics).toEqual({});
  });
});


describe('getVersionByNumber', () => {
  it('returns the version matching (model_id, version)', async () => {
    const fake = makeFakeDb({
      ml_model_versions: [
        seedVersion({ id: 'a', version: 1 }),
        seedVersion({ id: 'b', version: 2 }),
      ],
    });
    const v = await getVersionByNumber(fake.client, 'm-1', 2);
    expect(v.id).toBe('b');
  });

  it('throws VersionNotFoundError when missing', async () => {
    const fake = makeFakeDb();
    await expect(
      getVersionByNumber(fake.client, 'm-1', 7),
    ).rejects.toBeInstanceOf(VersionNotFoundError);
  });
});


describe('listVersions', () => {
  it('orders by version DESC and respects limit', async () => {
    const fake = makeFakeDb({
      ml_model_versions: [
        seedVersion({ id: 'a', version: 1 }),
        seedVersion({ id: 'c', version: 3 }),
        seedVersion({ id: 'b', version: 2 }),
      ],
    });
    const all = await listVersions(fake.client, { modelId: 'm-1' });
    expect(all.map((v) => v.version)).toEqual([3, 2, 1]);

    const top1 = await listVersions(fake.client, { modelId: 'm-1', limit: 1 });
    expect(top1).toHaveLength(1);
    expect(top1[0].version).toBe(3);
  });

  it('filters by stage when provided', async () => {
    const fake = makeFakeDb({
      ml_model_versions: [
        seedVersion({ id: 'a', version: 1, stage: 'production' }),
        seedVersion({ id: 'b', version: 2, stage: 'staging' }),
        seedVersion({ id: 'c', version: 3, stage: 'staging' }),
      ],
    });
    const staging = await listVersions(fake.client, {
      modelId: 'm-1',
      stage: 'staging',
    });
    expect(staging.map((v) => v.id).sort()).toEqual(['b', 'c']);
  });

  it('wraps DB errors as VERSION_LIST_FAILED', async () => {
    const fake = makeFakeDb();
    fake.failNext('ml_model_versions', 'select', { message: 'boom' });
    await expect(
      listVersions(fake.client, { modelId: 'm-1' }),
    ).rejects.toMatchObject({ code: 'VERSION_LIST_FAILED' });
  });
});


describe('error class shapes', () => {
  it('VersionRaceExhaustedError encodes the model and attempt count', () => {
    const err = new VersionRaceExhaustedError('m-x', 5);
    expect(err.code).toBe('VERSION_RACE_EXHAUSTED');
    expect(err.message).toContain('m-x');
    expect(err.message).toContain('5');
    expect(err).toBeInstanceOf(RegistryError);
  });
});


// ─────────────────────────────────────────────────────────────────────
// EH-1.1 — external_config.authToken encryption + redaction
// ─────────────────────────────────────────────────────────────────────
//
// Three-part contract:
//   1. WRITE — registerVersion encrypts authToken before INSERT (the
//      DB row never sees plaintext).
//   2. READ default — getVersionById / getVersionByNumber redact the
//      token (UI, observability, health, listings).
//   3. READ serving — getVersionByIdForServing / getVersionByNumberForServing
//      decrypt the token back to plaintext (predict proxy only).

describe('external_config encryption — write path', () => {
  it('encrypts authToken before persisting the INSERT payload', async () => {
    const fake = makeFakeDb();
    fake.nextDefaults('ml_model_versions', { id: 'v-ext-1' });

    await registerVersion(fake.client, {
      modelId: 'm-1',
      artifactUri: null,
      sourceType: 'external',
      externalConfig: {
        url: 'https://m.acme.com/predict',
        method: 'POST',
        authType: 'bearer',
        authToken: 'plaintext-bearer-secret',
        headers: { 'X-Tenant': 'pos' },
      },
    });

    expect(fake.inserts).toHaveLength(1);
    const stored = fake.inserts[0]!.payload.external_config as Record<string, unknown>;
    // Token must not survive as plaintext anywhere in the persisted row.
    expect(JSON.stringify(stored)).not.toContain('plaintext-bearer-secret');
    // Token must be a v=1 envelope.
    expect(isEncryptedAuthToken(stored.authToken)).toBe(true);
    // Non-secret fields pass through untouched.
    expect(stored.url).toBe('https://m.acme.com/predict');
    expect(stored.method).toBe('POST');
    expect(stored.authType).toBe('bearer');
    expect(stored.headers).toEqual({ 'X-Tenant': 'pos' });
  });

  it('persists no authToken field when externalConfig has none', async () => {
    const fake = makeFakeDb();
    fake.nextDefaults('ml_model_versions', { id: 'v-ext-noauth' });

    await registerVersion(fake.client, {
      modelId: 'm-1',
      artifactUri: null,
      sourceType: 'external',
      externalConfig: {
        url: 'https://m.acme.com/predict',
        method: 'POST',
      },
    });

    const stored = fake.inserts[0]!.payload.external_config as Record<string, unknown>;
    expect(stored.authToken).toBeUndefined();
  });

  it('persists no authToken field when the value is an empty string', async () => {
    // Empty token === "no auth configured", per the route validator.
    // Encrypting "" would silently set a junk envelope and then
    // un-encrypted reads would see plaintext "" — both wrong.
    const fake = makeFakeDb();
    fake.nextDefaults('ml_model_versions', { id: 'v-ext-empty' });

    await registerVersion(fake.client, {
      modelId: 'm-1',
      artifactUri: null,
      sourceType: 'external',
      externalConfig: {
        url: 'https://m.acme.com/predict',
        method: 'POST',
        authType: 'bearer',
        authToken: '',
      },
    });

    const stored = fake.inserts[0]!.payload.external_config as Record<string, unknown>;
    expect(stored.authToken).toBeUndefined();
  });
});


describe('external_config encryption — read paths', () => {
  it('getVersionById redacts authToken from the response (envelope case)', async () => {
    // Seed a row whose stored shape mirrors what registerVersion would
    // have produced — encrypted envelope inside external_config.
    const fake = makeFakeDb();
    fake.nextDefaults('ml_model_versions', { id: 'v-seed' });
    await registerVersion(fake.client, {
      modelId: 'm-1',
      artifactUri: null,
      sourceType: 'external',
      externalConfig: {
        url: 'https://m.acme.com/predict',
        method: 'POST',
        authType: 'bearer',
        authToken: 'super-secret',
      },
    });

    const v = await getVersionById(fake.client, 'v-seed');
    expect(v.externalConfig?.url).toBe('https://m.acme.com/predict');
    expect(v.externalConfig?.authType).toBe('bearer');
    // The redaction contract: authToken is absent from the response.
    expect(v.externalConfig?.authToken).toBeUndefined();
    // Serialised response never carries the secret.
    expect(JSON.stringify(v)).not.toContain('super-secret');
  });

  it('getVersionById redacts a legacy plaintext authToken too', async () => {
    // Pre-EH-1.1 row, persisted as raw string in external_config.
    const fake = makeFakeDb({
      ml_model_versions: [
        seedVersion({
          id: 'v-legacy',
          model_id: 'm-1',
          version: 7,
          run_id: null,
          artifact_uri: null,
          artifact_hash: null,
          size_bytes: null,
          source_type: 'external',
          external_config: {
            url: 'https://legacy.acme.com/predict',
            method: 'POST',
            authType: 'bearer',
            authToken: 'legacy-plaintext-secret',
          },
        }),
      ],
    });

    const v = await getVersionById(fake.client, 'v-legacy');
    expect(v.externalConfig?.authToken).toBeUndefined();
    expect(JSON.stringify(v)).not.toContain('legacy-plaintext-secret');
  });

  it('getVersionByIdForServing decrypts the envelope back to plaintext', async () => {
    const fake = makeFakeDb();
    fake.nextDefaults('ml_model_versions', { id: 'v-serve' });
    await registerVersion(fake.client, {
      modelId: 'm-1',
      artifactUri: null,
      sourceType: 'external',
      externalConfig: {
        url: 'https://m.acme.com/predict',
        method: 'POST',
        authType: 'bearer',
        authToken: 'token-only-proxy-sees',
      },
    });

    const v = await getVersionByIdForServing(fake.client, 'v-serve');
    expect(v.externalConfig?.authToken).toBe('token-only-proxy-sees');
  });

  it('getVersionByIdForServing passes through a legacy plaintext token unchanged', async () => {
    const fake = makeFakeDb({
      ml_model_versions: [
        seedVersion({
          id: 'v-legacy-serve',
          model_id: 'm-1',
          version: 9,
          run_id: null,
          artifact_uri: null,
          artifact_hash: null,
          size_bytes: null,
          source_type: 'external',
          external_config: {
            url: 'https://legacy.acme.com/predict',
            method: 'POST',
            authType: 'bearer',
            authToken: 'pre-eh1.1-plaintext',
          },
        }),
      ],
    });

    const v = await getVersionByIdForServing(fake.client, 'v-legacy-serve');
    expect(v.externalConfig?.authToken).toBe('pre-eh1.1-plaintext');
  });

  it('getVersionByNumberForServing decrypts (parity with getVersionByIdForServing)', async () => {
    const fake = makeFakeDb();
    fake.nextDefaults('ml_model_versions', { id: 'v-num' });
    const inserted = await registerVersion(fake.client, {
      modelId: 'm-1',
      artifactUri: null,
      sourceType: 'external',
      externalConfig: {
        url: 'https://m.acme.com/predict',
        method: 'POST',
        authType: 'bearer',
        authToken: 'by-number-secret',
      },
    });

    const v = await getVersionByNumberForServing(fake.client, 'm-1', inserted.version);
    expect(v.externalConfig?.authToken).toBe('by-number-secret');
  });

  it('getVersionByNumber (default) redacts authToken (parity with getVersionById)', async () => {
    const fake = makeFakeDb();
    fake.nextDefaults('ml_model_versions', { id: 'v-num2' });
    const inserted = await registerVersion(fake.client, {
      modelId: 'm-1',
      artifactUri: null,
      sourceType: 'external',
      externalConfig: {
        url: 'https://m.acme.com/predict',
        method: 'POST',
        authType: 'bearer',
        authToken: 'should-be-redacted',
      },
    });

    const v = await getVersionByNumber(fake.client, 'm-1', inserted.version);
    expect(v.externalConfig?.authToken).toBeUndefined();
    expect(JSON.stringify(v)).not.toContain('should-be-redacted');
  });
});
