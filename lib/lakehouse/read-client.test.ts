// lib/lakehouse/read-client.test.ts
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  parseNdjson,
  readDatasetFromIceberg,
  readDatasetFromIcebergStream,
} from './read-client';

describe('parseNdjson', () => {
  it('parses rows and skips blank lines', () => {
    expect(parseNdjson('{"a":1}\n\n{"a":2}\n')).toEqual([{ a: 1 }, { a: 2 }]);
  });
  it('handles a missing trailing newline', () => {
    expect(parseNdjson('{"a":1}')).toEqual([{ a: 1 }]);
  });
  it('returns [] for empty input', () => {
    expect(parseNdjson('')).toEqual([]);
  });
});

describe('readDatasetFromIceberg (streaming + decode)', () => {
  const realFetch = global.fetch;
  beforeEach(() => {
    process.env.ML_RUNNER_URL = 'http://ml-runner.test';
    process.env.ML_RUNNER_TOKEN = 'test-token';
  });
  afterEach(() => {
    global.fetch = realFetch;
    vi.restoreAllMocks();
  });

  it('streams NDJSON and decodes complex columns against the schema', async () => {
    const ndjson = '{"id":1,"tags":"[\\"a\\",\\"b\\"]"}\n{"id":2,"tags":"[\\"c\\"]"}\n';
    global.fetch = vi.fn(async () => new Response(ndjson, { status: 200 })) as any;
    const rows = await readDatasetFromIceberg('ds', {
      schema: [
        { name: 'id', type: 'Integer' },
        { name: 'tags', type: 'Array' },
      ],
    });
    expect(rows).toEqual([
      { id: 1, tags: ['a', 'b'] },
      { id: 2, tags: ['c'] },
    ]);
  });

  it('yields rows incrementally from the stream generator', async () => {
    const ndjson = '{"id":1}\n{"id":2}\n{"id":3}\n';
    global.fetch = vi.fn(async () => new Response(ndjson, { status: 200 })) as any;
    const out: unknown[] = [];
    for await (const r of readDatasetFromIcebergStream('ds', { schema: [{ name: 'id', type: 'Integer' }] })) {
      out.push(r);
    }
    expect(out).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
  });

  it('throws on a non-2xx response so read-router can fall back to Postgres', async () => {
    global.fetch = vi.fn(async () => new Response('boom', { status: 500 })) as any;
    await expect(readDatasetFromIceberg('ds', { schema: [] })).rejects.toThrow(/lakehouse\/read 500/);
  });
});
