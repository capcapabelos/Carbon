// @vitest-environment node
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';

vi.mock('@/lib/db/client', () => ({ default: {} }));
vi.mock('@/lib/ml/registry', () => ({
  getVersionById: vi.fn(),
  getVersionByIdForServing: vi.fn(),
}));
vi.mock('@/lib/ml/registry/egress-core', () => ({
  performGuardedEgress: vi.fn(),
}));

import { POST } from './route';
import { getVersionById, getVersionByIdForServing } from '@/lib/ml/registry';
import { VersionNotFoundError } from '@/lib/ml/registry/errors';
import { performGuardedEgress } from '@/lib/ml/registry/egress-core';
import { mintEgressContext, signEgressContext } from '@/lib/ml/registry/egress-context';
import type { NextRequest } from 'next/server';

const TOKEN = 'runner-token-abcdefghijklmnop';
const URL_REG = 'https://api.example.com/score';

beforeAll(() => {
  process.env.ML_RUNNER_TOKEN = TOKEN;
  process.env.ML_EGRESS_CONTEXT_KEY = 'egress-ctx-key-0123456789-abcdefghij';
});

function externalVersion(over: Record<string, unknown> = {}) {
  return {
    id: 'v1',
    modelId: 'm1',
    sourceType: 'external',
    externalMode: 'runner',
    externalConfig: { url: URL_REG, method: 'POST', headers: {} },
    ...over,
  };
}

function servingVersion(over: Record<string, unknown> = {}) {
  return {
    id: 'v1',
    externalConfig: { url: URL_REG, method: 'POST', authType: 'bearer', authToken: 'SUPER-SECRET-TOKEN' },
    ...over,
  };
}

function envelope(over: { context?: unknown; sig?: string; request?: unknown } = {}) {
  const minted = mintEgressContext({
    workspaceId: 'ws1',
    modelId: 'm1',
    versionId: 'v1',
    alias: 'production',
    deadlineUnixMs: Date.now() + 60_000,
  });
  return {
    context: over.context ?? minted.context,
    sig: over.sig ?? minted.sig,
    request: over.request ?? { method: 'POST', url: URL_REG, headers: {}, body: { instances: [{ x: 1 }] } },
  };
}

function call(body: unknown, { token = TOKEN }: { token?: string | null } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token !== null) headers.authorization = `Bearer ${token}`;
  const req = new Request('http://localhost/api/ml/egress', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  return POST(req as unknown as NextRequest);
}

beforeEach(() => {
  vi.mocked(getVersionById).mockReset().mockResolvedValue(externalVersion() as never);
  vi.mocked(getVersionByIdForServing).mockReset().mockResolvedValue(servingVersion() as never);
  vi.mocked(performGuardedEgress).mockReset().mockResolvedValue({
    kind: 'upstream',
    upstreamStatus: 200,
    upstreamBody: { predictions: [0.9] },
    upstreamText: null,
    breakerAction: 'success',
  } as never);
});

describe('POST /api/ml/egress — auth gate', () => {
  it('401 on missing bearer', async () => {
    const res = await call(envelope(), { token: null });
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe('EGRESS_UNAUTHORIZED');
  });

  it('401 on wrong bearer', async () => {
    const res = await call(envelope(), { token: 'nope' });
    expect(res.status).toBe(401);
  });
});

describe('POST /api/ml/egress — context gate', () => {
  it('403 on a tampered context (cross-tenant)', async () => {
    const e = envelope();
    const res = await call({ ...e, context: { ...(e.context as object), workspaceId: 'ws-attacker' } });
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe('EGRESS_CONTEXT_MISMATCH');
  });

  it('403 on an expired context', async () => {
    const ctx = { workspaceId: 'ws1', modelId: 'm1', versionId: 'v1', alias: 'production', predictNonce: 'n', deadlineUnixMs: Date.now() - 1000 };
    const res = await call(envelope({ context: ctx, sig: signEgressContext(ctx) }));
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe('EGRESS_CONTEXT_EXPIRED');
  });
});

describe('POST /api/ml/egress — identity + origin gate', () => {
  it('403 when the version is not executable-external', async () => {
    vi.mocked(getVersionById).mockResolvedValue(externalVersion({ externalMode: 'proxy' }) as never);
    const res = await call(envelope());
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe('EGRESS_CONTEXT_MISMATCH');
  });

  it('403 when the version is missing', async () => {
    vi.mocked(getVersionById).mockRejectedValue(new VersionNotFoundError('id=v1'));
    const res = await call(envelope());
    expect(res.status).toBe(403);
  });

  it('502 MISMATCHED_ORIGIN when the adapter url differs from the registered url', async () => {
    const res = await call(envelope({ request: { method: 'POST', url: 'https://attacker.example/steal', headers: {}, body: {} } }));
    expect(res.status).toBe(502);
    expect((await res.json()).error.code).toBe('MISMATCHED_ORIGIN');
  });

  it('502 MISMATCHED_ORIGIN when the method differs from the registered method', async () => {
    const res = await call(envelope({ request: { method: 'GET', url: URL_REG, headers: {}, body: {} } }));
    expect(res.status).toBe(502);
  });
});

describe('POST /api/ml/egress — happy path + secret hygiene', () => {
  it('200 ok:true with the upstream body, auth attached server-side, token NEVER echoed', async () => {
    const res = await call(envelope());
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data).toMatchObject({ ok: true, upstream: { status: 200, body: { predictions: [0.9] } }, breaker_action: 'success', provenance: { ssrf_validated: true } });
    // the token is attached to the OUTBOUND headers...
    const passedHeaders = vi.mocked(performGuardedEgress).mock.calls[0][0].headers;
    expect(passedHeaders.Authorization).toBe('Bearer SUPER-SECRET-TOKEN');
    // ...but never appears in the response surfaced to the runner.
    expect(JSON.stringify(data)).not.toContain('SUPER-SECRET-TOKEN');
  });

  it('strips Authorization/forwarding from REGISTERED headers; server-side auth still wins', async () => {
    vi.mocked(getVersionById).mockResolvedValue(externalVersion({
      externalConfig: {
        url: URL_REG,
        method: 'POST',
        headers: { Authorization: 'Bearer registered-leak', 'X-Forwarded-Host': 'evil', 'azureml-model-deployment': 'blue' },
      },
    }) as never);
    await call(envelope());
    const h = vi.mocked(performGuardedEgress).mock.calls[0][0].headers;
    expect(h.Authorization).toBe('Bearer SUPER-SECRET-TOKEN'); // injected, not the registered leak
    expect(h['azureml-model-deployment']).toBe('blue'); // legit custom header kept
    expect(h['X-Forwarded-Host']).toBeUndefined();
  });

  it('adapter-supplied Authorization header is stripped (cannot override the injected one)', async () => {
    await call(envelope({ request: { method: 'POST', url: URL_REG, headers: { authorization: 'Bearer adapter-forged' }, body: {} } }));
    const passedHeaders = vi.mocked(performGuardedEgress).mock.calls[0][0].headers;
    expect(passedHeaders.Authorization).toBe('Bearer SUPER-SECRET-TOKEN');
  });

  it('upstream 5xx still returns Node 200 with the upstream status in the body', async () => {
    vi.mocked(performGuardedEgress).mockResolvedValue({ kind: 'upstream', upstreamStatus: 503, upstreamBody: { err: 'down' }, upstreamText: null, breakerAction: 'failure' } as never);
    const res = await call(envelope());
    expect(res.status).toBe(200);
    expect((await res.json()).upstream.status).toBe(503);
  });

  it('circuit_open → 503 with retry_after_ms', async () => {
    vi.mocked(performGuardedEgress).mockResolvedValue({ kind: 'circuit_open', openSinceMs: 0, openedAt: 0, retryAfterSec: 30 } as never);
    const res = await call(envelope());
    expect(res.status).toBe(503);
    const data = await res.json();
    expect(data.error.code).toBe('CIRCUIT_OPEN');
    expect(data.error.retry_after_ms).toBe(30_000);
  });

  it('guard_reject timeout → 504', async () => {
    vi.mocked(performGuardedEgress).mockResolvedValue({ kind: 'guard_reject', code: 'EXTERNAL_TIMEOUT', message: 't', httpStatus: 504, breakerAction: 'failure' } as never);
    const res = await call(envelope());
    expect(res.status).toBe(504);
  });
});
