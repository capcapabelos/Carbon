// lib/ml/inference-log/reader.test.ts
//
// Locks down the read API:
//   • Filters: model_id (required), alias (optional), since, before
//   • Ordering: called_at DESC
//   • Limit: defaults to 50, clamps to [1, 200]
//   • DB error wrapped with a clear message
//   • Row → entry mapping is lossless

import { describe, expect, it } from 'vitest';
import { makeFakeDb } from '../registry/_fake-supabase';
import {
  LIST_INFERENCES_DEFAULT_LIMIT,
  LIST_INFERENCES_MAX_LIMIT,
  clampInferenceLimit,
  listInferences,
} from './reader';


function row(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id:                  'log-1',
    workspace_id:        'ws-1',
    model_id:            'm-1',
    version_id:          'v-1',
    alias:               'production',
    caller_user_id:      'user_123',
    caller_api_key_id:   null,
    source_type:         'external',
    status_code:         200,
    error_code:          null,
    latency_ms:          42,
    instance_count:      3,
    request_fingerprint: 'a'.repeat(64),
    called_at:           '2026-05-29T10:00:00Z',
    ...over,
  };
}


// ──────────────────────────────────────────────────────────────────
// clampInferenceLimit
// ──────────────────────────────────────────────────────────────────


describe('clampInferenceLimit', () => {
  it('returns the default when input is undefined / non-numeric', () => {
    expect(clampInferenceLimit(undefined)).toBe(LIST_INFERENCES_DEFAULT_LIMIT);
    expect(clampInferenceLimit('many')).toBe(LIST_INFERENCES_DEFAULT_LIMIT);
    expect(clampInferenceLimit(null)).toBe(LIST_INFERENCES_DEFAULT_LIMIT);
    expect(clampInferenceLimit(NaN)).toBe(LIST_INFERENCES_DEFAULT_LIMIT);
    expect(clampInferenceLimit(Infinity)).toBe(LIST_INFERENCES_DEFAULT_LIMIT);
  });

  it('clamps below 1 to 1', () => {
    expect(clampInferenceLimit(0)).toBe(1);
    expect(clampInferenceLimit(-100)).toBe(1);
  });

  it('clamps above the max to the max', () => {
    expect(clampInferenceLimit(LIST_INFERENCES_MAX_LIMIT + 1)).toBe(LIST_INFERENCES_MAX_LIMIT);
    expect(clampInferenceLimit(10_000)).toBe(LIST_INFERENCES_MAX_LIMIT);
  });

  it('floors a fractional value to an integer', () => {
    expect(clampInferenceLimit(12.9)).toBe(12);
  });

  it('passes through valid values', () => {
    expect(clampInferenceLimit(1)).toBe(1);
    expect(clampInferenceLimit(50)).toBe(50);
    expect(clampInferenceLimit(LIST_INFERENCES_MAX_LIMIT)).toBe(LIST_INFERENCES_MAX_LIMIT);
  });
});


// ──────────────────────────────────────────────────────────────────
// listInferences — filtering
// ──────────────────────────────────────────────────────────────────


describe('listInferences — filtering', () => {
  it('returns rows matching model_id (and only those)', async () => {
    const fake = makeFakeDb({
      ml_inference_log: [
        row({ id: 'log-a', model_id: 'm-1' }),
        row({ id: 'log-b', model_id: 'm-2' }),
        row({ id: 'log-c', model_id: 'm-1' }),
      ],
    });
    const out = await listInferences(fake.client, { modelId: 'm-1' });
    expect(out.map((e) => e.id).sort()).toEqual(['log-a', 'log-c']);
  });

  it('narrows by alias when provided', async () => {
    const fake = makeFakeDb({
      ml_inference_log: [
        row({ id: 'log-a', model_id: 'm-1', alias: 'production' }),
        row({ id: 'log-b', model_id: 'm-1', alias: 'staging' }),
        row({ id: 'log-c', model_id: 'm-1', alias: 'production' }),
      ],
    });
    const out = await listInferences(fake.client, {
      modelId: 'm-1',
      alias: 'production',
    });
    expect(out.map((e) => e.id).sort()).toEqual(['log-a', 'log-c']);
  });

  it('filters with since (called_at >= since)', async () => {
    const fake = makeFakeDb({
      ml_inference_log: [
        row({ id: 'old',    model_id: 'm-1', called_at: '2026-05-28T00:00:00Z' }),
        row({ id: 'border', model_id: 'm-1', called_at: '2026-05-29T00:00:00Z' }),
        row({ id: 'new',    model_id: 'm-1', called_at: '2026-05-29T12:00:00Z' }),
      ],
    });
    const out = await listInferences(fake.client, {
      modelId: 'm-1',
      since:   '2026-05-29T00:00:00Z',
    });
    expect(out.map((e) => e.id).sort()).toEqual(['border', 'new']);
  });

  it('filters with before (called_at < before)', async () => {
    const fake = makeFakeDb({
      ml_inference_log: [
        row({ id: 'old',    model_id: 'm-1', called_at: '2026-05-28T00:00:00Z' }),
        row({ id: 'border', model_id: 'm-1', called_at: '2026-05-29T00:00:00Z' }),
        row({ id: 'new',    model_id: 'm-1', called_at: '2026-05-29T12:00:00Z' }),
      ],
    });
    const out = await listInferences(fake.client, {
      modelId: 'm-1',
      before:  '2026-05-29T00:00:00Z',
    });
    expect(out.map((e) => e.id).sort()).toEqual(['old']);
  });

  it('combines since + before for windowed reads', async () => {
    const fake = makeFakeDb({
      ml_inference_log: [
        row({ id: 'r1', model_id: 'm-1', called_at: '2026-05-29T01:00:00Z' }),
        row({ id: 'r2', model_id: 'm-1', called_at: '2026-05-29T05:00:00Z' }),
        row({ id: 'r3', model_id: 'm-1', called_at: '2026-05-29T10:00:00Z' }),
        row({ id: 'r4', model_id: 'm-1', called_at: '2026-05-29T15:00:00Z' }),
      ],
    });
    const out = await listInferences(fake.client, {
      modelId: 'm-1',
      since:   '2026-05-29T03:00:00Z',
      before:  '2026-05-29T12:00:00Z',
    });
    expect(out.map((e) => e.id).sort()).toEqual(['r2', 'r3']);
  });
});


// ──────────────────────────────────────────────────────────────────
// listInferences — ordering + limit
// ──────────────────────────────────────────────────────────────────


describe('listInferences — ordering and limit', () => {
  it('returns rows newest first', async () => {
    const fake = makeFakeDb({
      ml_inference_log: [
        row({ id: 'r1', model_id: 'm-1', called_at: '2026-05-29T01:00:00Z' }),
        row({ id: 'r3', model_id: 'm-1', called_at: '2026-05-29T03:00:00Z' }),
        row({ id: 'r2', model_id: 'm-1', called_at: '2026-05-29T02:00:00Z' }),
      ],
    });
    const out = await listInferences(fake.client, { modelId: 'm-1' });
    expect(out.map((e) => e.id)).toEqual(['r3', 'r2', 'r1']);
  });

  it('honours the limit', async () => {
    const fake = makeFakeDb({
      ml_inference_log: Array.from({ length: 5 }, (_, i) =>
        row({
          id: `r${i}`,
          model_id: 'm-1',
          called_at: `2026-05-29T0${i + 1}:00:00Z`,
        }),
      ),
    });
    const out = await listInferences(fake.client, { modelId: 'm-1', limit: 2 });
    expect(out).toHaveLength(2);
    expect(out.map((e) => e.id)).toEqual(['r4', 'r3']);
  });

  it('defaults the limit to LIST_INFERENCES_DEFAULT_LIMIT when omitted', async () => {
    // Simulate more than the default available — only DEFAULT count returned.
    const N = LIST_INFERENCES_DEFAULT_LIMIT + 5;
    const fake = makeFakeDb({
      ml_inference_log: Array.from({ length: N }, (_, i) =>
        row({
          id: `r${i}`,
          model_id: 'm-1',
          called_at: `2026-05-29T${String(i).padStart(2, '0')}:00:00Z`,
        }),
      ),
    });
    const out = await listInferences(fake.client, { modelId: 'm-1' });
    expect(out).toHaveLength(LIST_INFERENCES_DEFAULT_LIMIT);
  });

  it('clamps an oversized limit to LIST_INFERENCES_MAX_LIMIT', async () => {
    const fake = makeFakeDb({
      ml_inference_log: Array.from({ length: LIST_INFERENCES_MAX_LIMIT + 10 }, (_, i) =>
        row({
          id: `r${i}`,
          model_id: 'm-1',
          called_at: `2026-05-29T${String(i).padStart(2, '0')}:00:00Z`,
        }),
      ),
    });
    const out = await listInferences(fake.client, {
      modelId: 'm-1',
      limit:   10_000,
    });
    expect(out).toHaveLength(LIST_INFERENCES_MAX_LIMIT);
  });
});


// ──────────────────────────────────────────────────────────────────
// listInferences — mapping + errors
// ──────────────────────────────────────────────────────────────────


describe('listInferences — row mapping', () => {
  it('maps snake_case columns into camelCase entry fields losslessly', async () => {
    const fake = makeFakeDb({
      ml_inference_log: [
        row({
          id:                  'log-x',
          workspace_id:        'ws-7',
          model_id:            'm-1',
          version_id:          'v-3',
          alias:               'production',
          caller_user_id:      'user_42',
          caller_api_key_id:   'apik-9',
          source_type:         'external',
          status_code:         200,
          error_code:          null,
          latency_ms:          117,
          instance_count:      5,
          request_fingerprint: 'b'.repeat(64),
          called_at:           '2026-05-29T10:00:00Z',
        }),
      ],
    });
    const [entry] = await listInferences(fake.client, { modelId: 'm-1' });
    expect(entry).toEqual({
      id:                 'log-x',
      workspaceId:        'ws-7',
      modelId:            'm-1',
      versionId:          'v-3',
      alias:              'production',
      callerUserId:       'user_42',
      callerApiKeyId:     'apik-9',
      sourceType:         'external',
      statusCode:         200,
      errorCode:          null,
      latencyMs:          117,
      instanceCount:      5,
      requestFingerprint: 'b'.repeat(64),
      calledAt:           '2026-05-29T10:00:00Z',
    });
  });
});


describe('listInferences — errors', () => {
  it('wraps DB errors with a clear message', async () => {
    const fake = makeFakeDb();
    fake.failNext('ml_inference_log', 'select', { message: 'boom' });
    await expect(
      listInferences(fake.client, { modelId: 'm-1' }),
    ).rejects.toThrow(/list failed: boom/);
  });
});
