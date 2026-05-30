// lib/ml/inference-log/writer.test.ts
//
// Pins the contract of the audit writer:
//   • Fingerprint is deterministic + sha256-shaped
//   • Fingerprint never embeds the raw body in the digest reverse
//   • Different bodies → different fingerprints
//   • Undefined body → null fingerprint
//   • Circular structure → null fingerprint (no throw)
//   • INSERT payload matches DB column shape, defaults to null
//   • latency_ms is clamped to non-negative integer
//   • DB error is swallowed (writer.resolves, doesn't reject)
//   • Unexpected throw is swallowed (writer.resolves, doesn't reject)

import { describe, expect, it } from 'vitest';
import { makeFakeDb } from '../registry/_fake-supabase';
import { fingerprintRequestBody, recordInference } from './writer';


// ──────────────────────────────────────────────────────────────────
// fingerprintRequestBody
// ──────────────────────────────────────────────────────────────────


describe('fingerprintRequestBody — shape', () => {
  it('returns a 64-char hex string for a typical predict body', () => {
    const fp = fingerprintRequestBody({ instances: [{ age: 32 }] });
    expect(fp).toMatch(/^[a-f0-9]{64}$/);
  });

  it('returns null for undefined input', () => {
    expect(fingerprintRequestBody(undefined)).toBeNull();
  });

  it('returns a digest for null input (null is valid JSON)', () => {
    expect(fingerprintRequestBody(null)).toMatch(/^[a-f0-9]{64}$/);
  });

  it('returns a digest for empty object / array', () => {
    expect(fingerprintRequestBody({})).toMatch(/^[a-f0-9]{64}$/);
    expect(fingerprintRequestBody([])).toMatch(/^[a-f0-9]{64}$/);
  });
});


describe('fingerprintRequestBody — determinism', () => {
  it('returns the same digest for the same body across calls', () => {
    const body = { instances: [{ age: 32, country: 'ES' }] };
    expect(fingerprintRequestBody(body)).toBe(fingerprintRequestBody(body));
  });

  it('returns different digests for different bodies', () => {
    const a = fingerprintRequestBody({ instances: [{ age: 32 }] });
    const b = fingerprintRequestBody({ instances: [{ age: 33 }] });
    expect(a).not.toBe(b);
  });
});


describe('fingerprintRequestBody — circular safety', () => {
  it('returns null on a circular structure instead of throwing', () => {
    const a: Record<string, unknown> = {};
    a.self = a;
    expect(fingerprintRequestBody(a)).toBeNull();
  });

  it('returns null when JSON.stringify drops the top-level value (e.g. a function)', () => {
    // JSON.stringify(fn) === undefined → fingerprint must return null.
    expect(fingerprintRequestBody(() => undefined)).toBeNull();
  });
});


describe('fingerprintRequestBody — privacy', () => {
  it('does not embed the plaintext body bytes anywhere in the digest', () => {
    // sha256 hex is non-reversible — the secret string must not be
    // detectable in the digest's character sequence. A targeted check
    // of distinct substrings is sufficient to catch a bug like
    // accidentally JSON-encoding the body into the column.
    const fp = fingerprintRequestBody({ pii: 'patient_12345_record_secret' });
    expect(fp).not.toContain('patient');
    expect(fp).not.toContain('secret');
    expect(fp).not.toContain('12345');
  });
});


// ──────────────────────────────────────────────────────────────────
// recordInference — INSERT payload shape
// ──────────────────────────────────────────────────────────────────


describe('recordInference — payload', () => {
  it('writes one ml_inference_log row with all fields populated', async () => {
    const fake = makeFakeDb();
    await recordInference(fake.client, {
      workspaceId:    'ws-1',
      modelId:        'm-1',
      versionId:      'v-1',
      alias:          'production',
      callerUserId:   'user_123',
      callerApiKeyId: null,
      sourceType:     'external',
      statusCode:     200,
      errorCode:      null,
      latencyMs:      42,
      instanceCount:  3,
      requestBody:    { instances: [{ age: 32 }] },
    });

    expect(fake.inserts).toHaveLength(1);
    const row = fake.inserts[0]!;
    expect(row.table).toBe('ml_inference_log');
    expect(row.payload).toMatchObject({
      workspace_id:      'ws-1',
      model_id:          'm-1',
      version_id:        'v-1',
      alias:             'production',
      caller_user_id:    'user_123',
      caller_api_key_id: null,
      source_type:       'external',
      status_code:       200,
      error_code:        null,
      latency_ms:        42,
      instance_count:    3,
    });
    expect(row.payload.request_fingerprint).toMatch(/^[a-f0-9]{64}$/);
  });

  it('defaults optional callers to null', async () => {
    const fake = makeFakeDb();
    await recordInference(fake.client, {
      workspaceId: 'ws-1',
      modelId:     'm-1',
      versionId:   'v-1',
      alias:       'staging',
      sourceType:  'upload',
      statusCode:  503,
      latencyMs:   1500,
      errorCode:   'DEPLOYMENT_NOT_READY',
    });
    const row = fake.inserts[0]!;
    expect(row.payload.caller_user_id).toBeNull();
    expect(row.payload.caller_api_key_id).toBeNull();
    expect(row.payload.instance_count).toBeNull();
    expect(row.payload.request_fingerprint).toBeNull();
    expect(row.payload.error_code).toBe('DEPLOYMENT_NOT_READY');
  });

  it('clamps a negative latency_ms to zero', async () => {
    const fake = makeFakeDb();
    await recordInference(fake.client, {
      workspaceId: 'ws-1', modelId: 'm-1', versionId: 'v-1', alias: 'p',
      sourceType: 'external', statusCode: 200, latencyMs: -5,
    });
    expect(fake.inserts[0]!.payload.latency_ms).toBe(0);
  });

  it('floors a fractional latency_ms to an integer', async () => {
    const fake = makeFakeDb();
    await recordInference(fake.client, {
      workspaceId: 'ws-1', modelId: 'm-1', versionId: 'v-1', alias: 'p',
      sourceType: 'external', statusCode: 200, latencyMs: 12.9,
    });
    expect(fake.inserts[0]!.payload.latency_ms).toBe(12);
  });

  it('never writes the raw body — only the fingerprint hash', async () => {
    const fake = makeFakeDb();
    await recordInference(fake.client, {
      workspaceId: 'ws-1', modelId: 'm-1', versionId: 'v-1', alias: 'p',
      sourceType: 'external', statusCode: 200, latencyMs: 10,
      requestBody: { instances: [{ ssn: '999-11-2222' }] },
    });
    const serialised = JSON.stringify(fake.inserts[0]!.payload);
    expect(serialised).not.toContain('999-11-2222');
    expect(serialised).not.toContain('ssn');
  });
});


// ──────────────────────────────────────────────────────────────────
// recordInference — error swallowing (fire-and-forget contract)
// ──────────────────────────────────────────────────────────────────


describe('recordInference — error swallowing', () => {
  it('resolves (not rejects) when the INSERT errors out', async () => {
    const fake = makeFakeDb();
    fake.failNext('ml_inference_log', 'insert', { message: 'boom' });
    await expect(
      recordInference(fake.client, {
        workspaceId: 'ws-1', modelId: 'm-1', versionId: 'v-1', alias: 'p',
        sourceType: 'external', statusCode: 200, latencyMs: 10,
      }),
    ).resolves.toBeUndefined();
  });

  it('resolves (not rejects) when the client itself throws', async () => {
    const exploding = {
      from: () => { throw new Error('client exploded'); },
    };
    await expect(
      recordInference(
        exploding as never,
        {
          workspaceId: 'ws-1', modelId: 'm-1', versionId: 'v-1', alias: 'p',
          sourceType: 'external', statusCode: 200, latencyMs: 10,
        },
      ),
    ).resolves.toBeUndefined();
  });
});
