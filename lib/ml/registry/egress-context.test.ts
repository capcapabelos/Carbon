import { describe, it, expect, beforeAll } from 'vitest';
import {
  mintEgressContext,
  signEgressContext,
  verifyEgressContext,
  type EgressContext,
} from './egress-context';

beforeAll(() => {
  process.env.ML_EGRESS_CONTEXT_KEY = 'test-egress-context-key-0123456789abcdef';
});

function ctx(over: Partial<EgressContext> = {}): EgressContext {
  return {
    workspaceId: 'ws1',
    modelId: 'm1',
    versionId: 'v1',
    alias: 'production',
    predictNonce: 'nonce-1',
    deadlineUnixMs: 9_999_999_999_999,
    ...over,
  };
}

describe('egress-context', () => {
  it('sign/verify round-trips', () => {
    const c = ctx();
    const sig = signEgressContext(c);
    expect(verifyEgressContext(c, sig, 1000)).toEqual({ ok: true });
  });

  it('mint produces a fresh nonce + valid signature each call', () => {
    const a = mintEgressContext({ workspaceId: 'ws1', modelId: 'm1', versionId: 'v1', alias: 'production', deadlineUnixMs: 9_999_999_999_999 });
    const b = mintEgressContext({ workspaceId: 'ws1', modelId: 'm1', versionId: 'v1', alias: 'production', deadlineUnixMs: 9_999_999_999_999 });
    expect(a.context.predictNonce).not.toBe(b.context.predictNonce);
    expect(verifyEgressContext(a.context, a.sig, 1000)).toEqual({ ok: true });
  });

  it('rejects a tampered field (cross-tenant escalation attempt)', () => {
    const c = ctx();
    const sig = signEgressContext(c);
    const forged = { ...c, workspaceId: 'ws-attacker' };
    expect(verifyEgressContext(forged, sig, 1000)).toMatchObject({ ok: false, code: 'BAD_SIGNATURE' });
  });

  it('rejects a tampered version (cross-version credential borrow)', () => {
    const c = ctx();
    const sig = signEgressContext(c);
    expect(verifyEgressContext({ ...c, versionId: 'v2' }, sig, 1000)).toMatchObject({ ok: false, code: 'BAD_SIGNATURE' });
  });

  it('rejects a tampered signature', () => {
    const c = ctx();
    expect(verifyEgressContext(c, 'not-a-real-sig', 1000)).toMatchObject({ ok: false, code: 'BAD_SIGNATURE' });
  });

  it('rejects a context past its deadline', () => {
    const c = ctx({ deadlineUnixMs: 5000 });
    const sig = signEgressContext(c);
    expect(verifyEgressContext(c, sig, 6000)).toMatchObject({ ok: false, code: 'CONTEXT_EXPIRED' });
  });

  it('throws when the signing key is missing/short', () => {
    const saved = process.env.ML_EGRESS_CONTEXT_KEY;
    process.env.ML_EGRESS_CONTEXT_KEY = 'too-short';
    try {
      expect(() => signEgressContext(ctx())).toThrow(/ML_EGRESS_CONTEXT_KEY/);
    } finally {
      process.env.ML_EGRESS_CONTEXT_KEY = saved;
    }
  });
});
