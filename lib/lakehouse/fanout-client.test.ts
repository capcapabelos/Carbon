// lib/lakehouse/fanout-client.test.ts
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  commitLakehouseFiles,
  initLakehouseTable,
  stageLakehouseParquet,
} from './fanout-client';
import type { RunnerFetch } from './runner-fetch';

const FIELDS = [{ name: 'id', type: 'long', nullable: true }];

/** Capture the last request and return a canned JSON Response. */
function fakeFetch(payload: unknown, status = 200): { fetchImpl: RunnerFetch; calls: Array<{ url: string; init: any }> } {
  const calls: Array<{ url: string; init: any }> = [];
  const fetchImpl: RunnerFetch = (async (url: string, init: any) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(payload), { status });
  }) as unknown as RunnerFetch;
  return { fetchImpl, calls };
}

async function bodyToString(body: unknown): Promise<string> {
  // NDJSON stage body is a ReadableStream<Uint8Array>; JSON bodies are strings.
  if (typeof body === 'string') return body;
  const reader = (body as ReadableStream<Uint8Array>).getReader();
  const dec = new TextDecoder();
  let out = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    out += dec.decode(value, { stream: true });
  }
  return out;
}

async function* aiter(rows: Array<Record<string, unknown>>): AsyncIterable<Record<string, unknown>> {
  for (const r of rows) yield r;
}

beforeEach(() => {
  process.env.ML_RUNNER_URL = 'http://ml-runner.test';
  process.env.ML_RUNNER_TOKEN = 'test-token';
  vi.restoreAllMocks();
});

describe('initLakehouseTable', () => {
  it('POSTs the schema + write_mode and maps existing_rows', async () => {
    const { fetchImpl, calls } = fakeFetch({
      identifier: 'datasets.ds_abc',
      location: 's3://wh/datasets/ds_abc',
      existing_rows: 0,
    });
    const res = await initLakehouseTable('abc', FIELDS, { writeMode: 'replace', fetchImpl });

    expect(res).toEqual({
      identifier: 'datasets.ds_abc',
      location: 's3://wh/datasets/ds_abc',
      existingRows: 0,
    });
    expect(calls[0].url).toBe('http://ml-runner.test/lakehouse/table/init');
    const sent = JSON.parse(calls[0].init.body);
    expect(sent).toMatchObject({ dataset_id: 'abc', schema: FIELDS, write_mode: 'replace' });
    expect(calls[0].init.headers.authorization).toBe('Bearer test-token');
  });

  it('throws on a non-2xx response (fail-loud)', async () => {
    const { fetchImpl } = fakeFetch({ detail: 'boom' }, 500);
    await expect(initLakehouseTable('abc', FIELDS, { fetchImpl })).rejects.toThrow(
      /lakehouse\/table\/init 500/,
    );
  });
});

describe('stageLakehouseParquet', () => {
  it('streams NDJSON (meta + rows) and maps the staged files back', async () => {
    const { fetchImpl, calls } = fakeFetch({
      paths: ['s3://wh/data/a.parquet', 's3://wh/data/b.parquet'],
      rows: 3,
      size_bytes: 999,
    });
    const res = await stageLakehouseParquet(
      'abc',
      FIELDS,
      aiter([{ id: 1 }, { id: 2 }, { id: 3 }]),
      { fetchImpl },
    );

    expect(res).toEqual({
      paths: ['s3://wh/data/a.parquet', 's3://wh/data/b.parquet'],
      rows: 3,
      sizeBytes: 999,
    });
    expect(calls[0].url).toBe('http://ml-runner.test/lakehouse/stage');
    expect(calls[0].init.duplex).toBe('half');

    // First NDJSON line = meta envelope; rest = rows.
    const lines = (await bodyToString(calls[0].init.body)).trim().split('\n');
    expect(JSON.parse(lines[0])).toMatchObject({ dataset_id: 'abc', schema: FIELDS });
    expect(lines.slice(1).map((l) => JSON.parse(l))).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
  });

  // P·3 · el meta ya NO lleva la base reservada — el protocolo de rangos se fue con el
  // keyset que lo justificaba.
  it('no manda ninguna base de identidad en el meta', async () => {
    const { fetchImpl, calls } = fakeFetch({ paths: [], rows: 0, size_bytes: 0 });
    await stageLakehouseParquet('abc', FIELDS, aiter([]), { fetchImpl });
    const meta = JSON.parse((await bodyToString(calls[0].init.body)).trim().split('\n')[0]);
    expect(meta).not.toHaveProperty('row_index_base');
  });

  it('throws on a non-2xx response', async () => {
    const { fetchImpl } = fakeFetch({ detail: 'nope' }, 500);
    await expect(
      stageLakehouseParquet('abc', FIELDS, aiter([{ id: 1 }]), { fetchImpl }),
    ).rejects.toThrow(/lakehouse\/stage 500/);
  });
});

describe('commitLakehouseFiles', () => {
  it('POSTs every partition path + expected_total and maps snapshot_id', async () => {
    const { fetchImpl, calls } = fakeFetch({
      identifier: 'datasets.ds_abc',
      rows: 5,
      snapshot_id: 42,
      location: 's3://wh/datasets/ds_abc',
      size_bytes: 12345,
    });
    const res = await commitLakehouseFiles('abc', {
      paths: ['s3://wh/data/a.parquet', 's3://wh/data/b.parquet'],
      expectedTotal: 5,
      sizeBytes: 12345,
      fetchImpl,
    });

    expect(res).toEqual({
      identifier: 'datasets.ds_abc',
      rows: 5,
      snapshotId: 42,
      location: 's3://wh/datasets/ds_abc',
      sizeBytes: 12345,
    });
    expect(calls[0].url).toBe('http://ml-runner.test/lakehouse/commit');
    const sent = JSON.parse(calls[0].init.body);
    expect(sent).toMatchObject({
      dataset_id: 'abc',
      paths: ['s3://wh/data/a.parquet', 's3://wh/data/b.parquet'],
      expected_total: 5,
      size_bytes: 12345,
    });
  });

  it('throws on a non-2xx response (partial-write / fail-loud)', async () => {
    const { fetchImpl } = fakeFetch({ detail: 'partial add_files' }, 500);
    await expect(
      commitLakehouseFiles('abc', { paths: ['x'], expectedTotal: 1, fetchImpl }),
    ).rejects.toThrow(/lakehouse\/commit 500/);
  });
});
