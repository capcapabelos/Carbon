// lib/pipelines/cleanup-produced-artifact.test.ts
// ═══════════════════════════════════════════════════════════════════
// Tests for the orphan-artifact cleanup helper used when the canvas
// removes a pipeline_output node. Three pure-ish functions:
//   • `inferProducedArtifact` — extracts the descriptor from a node's
//     data, returns null for un-deployed outputs.
//   • `cleanupProducedArtifact` — fires the right DELETE endpoint
//     for the artifact kind; returns a result rather than throwing.
//   • `deletionConfirmMessage` — composes the confirm() prompt.
// Fetch is mocked at the global level so we can assert on the
// outgoing request shape (URL, method, body) without a network.
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanupProducedArtifact,
  deletionConfirmMessage,
  inferProducedArtifact,
  type ProducedArtifactDescriptor,
} from './cleanup-produced-artifact';

// ── inferProducedArtifact ────────────────────────────────────────

describe('inferProducedArtifact', () => {
  it('returns a dataset descriptor when producedDatasetId is set', () => {
    expect(inferProducedArtifact({
      kind: 'dataset',
      producedDatasetId: 'ds-1',
    })).toEqual({ kind: 'dataset', id: 'ds-1' });
  });

  it('returns an object_type descriptor when producedObjectTypeId is set', () => {
    expect(inferProducedArtifact({
      kind: 'object_type',
      producedObjectTypeId: 'ot-1',
    })).toEqual({ kind: 'object_type', id: 'ot-1' });
  });

  it('returns null for an un-deployed dataset output (no producedId)', () => {
    expect(inferProducedArtifact({ kind: 'dataset' })).toBeNull();
    expect(inferProducedArtifact({ kind: 'dataset', producedDatasetId: null })).toBeNull();
  });

  it('returns null for an un-deployed object_type output', () => {
    expect(inferProducedArtifact({ kind: 'object_type' })).toBeNull();
    expect(inferProducedArtifact({
      kind: 'object_type',
      producedObjectTypeId: null,
    })).toBeNull();
  });

  it('returns null when nodeData is undefined (defensive)', () => {
    expect(inferProducedArtifact(undefined)).toBeNull();
  });

  it('ignores the wrong-kind producedId (e.g. dataset node with stale producedObjectTypeId)', () => {
    // Defensive — a partially-migrated spec might have both ids
    // set; we should only honour the one that matches the kind.
    expect(inferProducedArtifact({
      kind: 'dataset',
      producedObjectTypeId: 'ot-stale',
    })).toBeNull();
    expect(inferProducedArtifact({
      kind: 'object_type',
      producedDatasetId: 'ds-stale',
    })).toBeNull();
  });
});

// ── cleanupProducedArtifact ──────────────────────────────────────

describe('cleanupProducedArtifact', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('fires DELETE /api/datasets with JSON body for a dataset artifact', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 200 }));
    const result = await cleanupProducedArtifact({ kind: 'dataset', id: 'ds-42' });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/datasets');
    expect(init.method).toBe('DELETE');
    expect(init.headers).toMatchObject({ 'Content-Type': 'application/json' });
    expect(JSON.parse(init.body as string)).toEqual({ datasetId: 'ds-42' });
    expect(result).toEqual({ ok: true, status: 200 });
  });

  it('fires DELETE /api/model with query string for an object_type artifact', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 200 }));
    const result = await cleanupProducedArtifact({ kind: 'object_type', id: 'ot-99' });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/model?id=ot-99&resource=object_type');
    expect(init.method).toBe('DELETE');
    expect(result).toEqual({ ok: true, status: 200 });
  });

  it('url-encodes the id parameter for object_type (handles uuids with special chars)', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 200 }));
    // UUIDs don't contain url-unsafe chars, but the helper should
    // still encode defensively in case a future caller passes
    // something exotic.
    await cleanupProducedArtifact({ kind: 'object_type', id: 'a b/c?d' });
    const [url] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/model?id=a%20b%2Fc%3Fd&resource=object_type');
  });

  it('returns ok=false with status + error message when the server returns 4xx', async () => {
    fetchMock.mockResolvedValue(new Response('Bad request: missing id', { status: 400 }));
    const result = await cleanupProducedArtifact({ kind: 'dataset', id: 'ds-x' });

    expect(result.ok).toBe(false);
    expect(result.status).toBe(400);
    expect(result.error).toContain('Dataset cleanup failed (400)');
    expect(result.error).toContain('Bad request');
  });

  it('returns ok=false with status when the server returns 5xx', async () => {
    fetchMock.mockResolvedValue(new Response('Internal server error', { status: 500 }));
    const result = await cleanupProducedArtifact({ kind: 'object_type', id: 'ot-x' });

    expect(result.ok).toBe(false);
    expect(result.status).toBe(500);
    expect(result.error).toContain('Object type cleanup failed (500)');
  });

  it('truncates a long server response body in the error message', async () => {
    // Pathological — server returns a 1KB error blob. We don't want
    // to surface that whole thing in a toast.
    const longBody = 'X'.repeat(1000);
    fetchMock.mockResolvedValue(new Response(longBody, { status: 500 }));
    const result = await cleanupProducedArtifact({ kind: 'dataset', id: 'ds-x' });

    expect(result.error).toBeTruthy();
    // First 200 chars of body + the prefix; total bounded.
    expect(result.error!.length).toBeLessThan(260);
  });

  it('returns ok=false with status=0 when fetch throws (network error)', async () => {
    fetchMock.mockRejectedValue(new Error('Failed to fetch'));
    const result = await cleanupProducedArtifact({ kind: 'dataset', id: 'ds-x' });

    expect(result).toEqual({
      ok: false,
      status: 0,
      error: 'Failed to fetch',
    });
  });

  it('handles a non-Error throw from fetch (string / object)', async () => {
    fetchMock.mockRejectedValue('boom');
    const result = await cleanupProducedArtifact({ kind: 'dataset', id: 'ds-x' });

    expect(result.ok).toBe(false);
    expect(result.status).toBe(0);
    expect(result.error).toBe('Network error');
  });
});

// ── deletionConfirmMessage ───────────────────────────────────────

describe('deletionConfirmMessage', () => {
  it('mentions "dataset" + output name + truncated id for a dataset', () => {
    const msg = deletionConfirmMessage(
      { kind: 'dataset', id: '12345678-aaaa-bbbb-cccc-dddddddddddd' },
      'Customer outputs',
    );
    expect(msg).toContain('"Customer outputs"');
    expect(msg).toContain('dataset');
    expect(msg).toContain('12345678');           // truncated prefix
    expect(msg).not.toContain('aaaa');           // truncation actually applied
    expect(msg).toContain("can't be undone");
  });

  it('mentions "object type" instead when the artifact is an object_type', () => {
    const msg = deletionConfirmMessage(
      { kind: 'object_type', id: 'ot-12345678-...' },
      'Orders',
    );
    expect(msg).toContain('object type');
    expect(msg).not.toContain('dataset');
  });

  it('handles short ids without crashing the truncation slice', () => {
    const msg = deletionConfirmMessage(
      { kind: 'dataset', id: 'abc' },
      'Tiny',
    );
    expect(msg).toContain('abc');
  });

  it('end-to-end shape: includes warning about rows / objects', () => {
    const msg = deletionConfirmMessage(
      { kind: 'dataset', id: '12345678-aaaa' },
      'Sales',
    );
    expect(msg.toLowerCase()).toMatch(/rows|objects/);
  });
});

// ── Type-shape compile guard ─────────────────────────────────────

describe('ProducedArtifactDescriptor type', () => {
  it('accepts both kinds via the discriminated union', () => {
    const ds: ProducedArtifactDescriptor = { kind: 'dataset',     id: 'x' };
    const ot: ProducedArtifactDescriptor = { kind: 'object_type', id: 'y' };
    expect(ds.kind).toBe('dataset');
    expect(ot.kind).toBe('object_type');
  });
});
