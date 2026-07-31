// lib/lakehouse/read-client.test.ts
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  aggregateDistinctValues,
  parseNdjson,
  readDatasetFromIceberg,
  readDatasetFromIcebergStream,
  readDatasetPage,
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

// P·1 · La página es una VENTANA del resultado: `offset`/`limit` sobre un orden
// declarado, anclada a un snapshot. Nada de esto se lee de la fila.
describe('readDatasetPage (la ventana del resultado)', () => {
  const realFetch = global.fetch;
  const SCHEMA = [{ name: 'id', type: 'Integer' }];
  beforeEach(() => {
    process.env.ML_RUNNER_URL = 'http://ml-runner.test';
    process.env.ML_RUNNER_TOKEN = 'test-token';
  });
  afterEach(() => {
    global.fetch = realFetch;
    vi.restoreAllMocks();
  });

  function respond(ndjson: string, snapshot?: string) {
    const headers = snapshot ? { 'x-iceberg-snapshot-id': snapshot } : undefined;
    return vi.fn(async () => new Response(ndjson, { status: 200, headers })) as any;
  }

  it('envía offset/order_by/snapshot_id y NINGÚN cursor de fila', async () => {
    const fetchMock = respond('{"id":1}\n');
    global.fetch = fetchMock;
    await readDatasetPage('ds', {
      schema: SCHEMA,
      namespace: 'datasets',
      offset: 200,
      limit: 100,
      orderBy: [{ column: 'id' }, { column: 'name', desc: true }],
      snapshotId: 42,
    });
    const body = JSON.parse((fetchMock.mock.calls[0] as any)[1].body);
    expect(body).toMatchObject({
      offset: 200,
      limit: 100,
      snapshot_id: 42,
      order_by: [
        { column: 'id', desc: false },
        { column: 'name', desc: true },
      ],
    });
    expect(body).not.toHaveProperty('after_row_index');
    expect(body).not.toHaveProperty('order_by_row_index');
  });

  it('nextOffset avanza mientras la ventana venga LLENA', async () => {
    global.fetch = respond('{"id":1}\n{"id":2}\n');
    const page = await readDatasetPage('ds', { schema: SCHEMA, offset: 10, limit: 2 });
    expect(page.rows).toHaveLength(2);
    expect(page.nextOffset).toBe(12);
  });

  it('nextOffset es null cuando la ventana viene CORTA (resultado agotado)', async () => {
    global.fetch = respond('{"id":1}\n');
    const page = await readDatasetPage('ds', { schema: SCHEMA, offset: 10, limit: 2 });
    expect(page.nextOffset).toBeNull();
  });

  it('nextOffset es null sin `limit` — no hay ventana que continuar', async () => {
    global.fetch = respond('{"id":1}\n{"id":2}\n');
    const page = await readDatasetPage('ds', { schema: SCHEMA });
    expect(page.rows).toHaveLength(2);
    expect(page.nextOffset).toBeNull();
  });

  it('devuelve el snapshot servido (el ancla de la página siguiente)', async () => {
    global.fetch = respond('{"id":1}\n', '987654321');
    const page = await readDatasetPage('ds', { schema: SCHEMA, limit: 10 });
    expect(page.snapshotId).toBe(987654321);
  });

  it('snapshotId es null si el motor no lo reporta', async () => {
    global.fetch = respond('{"id":1}\n');
    expect((await readDatasetPage('ds', { schema: SCHEMA })).snapshotId).toBeNull();
  });

  // D-4 - Aqui habia dos tests: que la pagina NO forzaba identidad, y que la conservaba
  // si el llamante la pedia. Ambos suponian que existian columnas de identidad que
  // retirar o conservar. Ya no existen: una fila leida son sus columnas de negocio, y
  // `includeIdentity` desaparecio del contrato.
  it('una pagina son filas de NEGOCIO, sin opcion de pedir otra cosa', async () => {
    global.fetch = respond('{"id":1}\n');
    const page = await readDatasetPage('ds', { schema: SCHEMA, limit: 1 });
    expect(page.rows[0]).toEqual({ id: 1 });
  });
});

describe('aggregateDistinctValues', () => {
  const realFetch = global.fetch;
  beforeEach(() => {
    process.env.ML_RUNNER_URL = 'http://ml-runner.test';
    process.env.ML_RUNNER_TOKEN = 'test-token';
  });
  afterEach(() => {
    global.fetch = realFetch;
    vi.restoreAllMocks();
  });

  it('posts column/contains/limit and returns the values array', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ values: [{ value: 'a', count: 3 }, { value: 'b', count: 1 }] }), {
        status: 200,
      }),
    );
    global.fetch = fetchMock as any;

    const values = await aggregateDistinctValues('ds', { namespace: 'datasets', column: 'city', contains: 'a', limit: 20 });
    expect(values).toEqual([{ value: 'a', count: 3 }, { value: 'b', count: 1 }]);

    const call = fetchMock.mock.calls[0] as unknown as [string, { body: string }];
    expect(String(call[0])).toBe('http://ml-runner.test/lakehouse/aggregate');
    const body = JSON.parse(call[1].body);
    expect(body).toMatchObject({ dataset_id: 'ds', column: 'city', contains: 'a', limit: 20 });
  });

  it('sends null contains/limit when omitted', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ values: [] }), { status: 200 }));
    global.fetch = fetchMock as any;

    const values = await aggregateDistinctValues('ds', { namespace: 'datasets', column: 'city' });
    expect(values).toEqual([]);
    const call = fetchMock.mock.calls[0] as unknown as [string, { body: string }];
    const body = JSON.parse(call[1].body);
    expect(body.contains).toBeNull();
    expect(body.limit).toBeNull();
  });

  it('defaults to [] when the response omits values', async () => {
    global.fetch = vi.fn(async () => new Response(JSON.stringify({}), { status: 200 })) as any;
    expect(await aggregateDistinctValues('ds', { column: 'c' })).toEqual([]);
  });

  it('throws on a non-2xx response so read-router can fall back to Postgres', async () => {
    global.fetch = vi.fn(async () => new Response('boom', { status: 500 })) as any;
    await expect(aggregateDistinctValues('ds', { column: 'c' })).rejects.toThrow(
      /lakehouse\/aggregate 500/,
    );
  });
});
