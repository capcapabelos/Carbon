// lib/ml/registry/api-error.test.ts
//
// Pure mapper tests. NextResponse is exercised via its public .status +
// JSON body so we don't depend on Next internals.

import { describe, expect, it } from 'vitest';
import {
  RegistryError,
  type RegistryErrorCode,
} from './errors';
import { registryErrorResponse, statusForRegistryCode } from './api-error';


const STATUS_EXPECTATIONS: Array<[RegistryErrorCode, number]> = [
  ['MODEL_NOT_FOUND',        404],
  ['VERSION_NOT_FOUND',      404],
  ['ALIAS_NOT_FOUND',        404],
  ['RUN_NOT_FOUND',          404],
  ['SNAPSHOT_NOT_FOUND',     404],
  ['MODEL_ARTIFACT_MISSING', 404],
  ['MODEL_NAME_TAKEN',       409],
  ['INSUFFICIENT_ROLE',      403],
  ['STAGE_INVALID',          400],
  ['ALIAS_INVALID',          400],
  ['SIGNATURE_INFERENCE_FAILED', 400],
  ['RUN_NOT_ELIGIBLE',       400],
  ['MODEL_INSERT_FAILED',    500],
  ['VERSION_RACE_EXHAUSTED', 500],
  ['ARTIFACT_COPY_FAILED',   500],
];


describe('statusForRegistryCode', () => {
  for (const [code, status] of STATUS_EXPECTATIONS) {
    it(`maps ${code} → ${status}`, () => {
      expect(statusForRegistryCode(code)).toBe(status);
    });
  }
});


describe('registryErrorResponse', () => {
  it('returns mapped status and code/message body for a RegistryError', async () => {
    const err = new RegistryError('MODEL_NOT_FOUND', 'no such model');
    const res = registryErrorResponse(err);
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body).toEqual({ error: 'MODEL_NOT_FOUND', message: 'no such model' });
  });

  it('falls back to 500 / internal_error for non-RegistryError', async () => {
    const res = registryErrorResponse(new Error('kaboom'));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toEqual({ error: 'internal_error', message: 'kaboom' });
  });

  it('handles non-Error throwables gracefully', async () => {
    const res = registryErrorResponse('weird string throw');
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toBe('internal_error');
    expect(body.message).toBe('unknown');
  });
});
