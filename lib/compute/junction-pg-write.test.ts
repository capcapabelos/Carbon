// lib/compute/junction-pg-write.test.ts
//
// El brazo PG de `write()` — la pieza que deshace el empate de la migración.
//
// Antes lanzaba, y eso ataba dos cambios que son independientes: pasar un
// escritor por la puerta, y flipear un dataset a nativo. Cada uno exigía el otro.
//
// Lo que se fija aquí es el CABLEADO, no la lógica de Postgres (esa es la del
// escritor de siempre, que ya estaba probada y que este cambio solo extrajo). Es
// deliberado: el fallo que esta semana costó más caro —el fan-out tirando el
// `operationId`— no fue un error de lógica, fue un argumento que no se pasó.

import { describe, it, expect, vi, beforeEach } from 'vitest';

const pgWrite = vi.fn();
vi.mock('@/lib/workers/polling/dataset-writer', () => ({
  writeDatasetRowsPg: (...a: unknown[]) => pgWrite(...a),
}));

let resolvedSink: 'pg' | 'iceberg' = 'pg';
vi.mock('../lakehouse/write-router', () => ({
  resolveDatasetRowSink: async (writerId: string, datasetId: string) => ({
    writerId,
    datasetId,
    sink: resolvedSink,
    engine: resolvedSink === 'pg' ? 'pg' : 'mlrunner',
    mode: resolvedSink === 'pg' ? 'pg' : 'iceberg_native',
    requestedMode: 'pg',
    clamped: false,
    reason: 'test',
    run: async (ex: any) => (resolvedSink === 'pg' ? ex.postgres() : ex.iceberg({})),
  }),
}));

vi.mock('../lakehouse/read-router', () => ({
  resolveDatasetRowSource: async () => ({
    source: 'pg', mode: 'off', freshness: 'EVENTUAL', readerId: 'r', datasetId: 'ds-1',
    reason: 'test', caughtUp: false,
  }),
}));
vi.mock('../lakehouse/freshness', () => ({ icebergIdentityReady: async () => false }));
vi.mock('../lakehouse/iceberg-native-write', () => ({
  writeIcebergNativeSnapshot: vi.fn(),
  writeIcebergNativeFromParquet: vi.fn(),
}));

const statsUpdates: any[] = [];
vi.mock('@/lib/db/client', () => {
  const from = (table: string) => {
    const chain: any = {
      select() { return chain; },
      eq() { return chain; },
      or() { return chain; },
      limit() { return chain; },
      update(payload: any) {
        statsUpdates.push({ table, payload });
        const p: any = Promise.resolve({ data: null, error: null });
        p.eq = () => p;
        return p;
      },
      maybeSingle: async () => ({
        data:
          table === 'datasets'
            ? {
                id: 'ds-1', workspace_id: 'ws-1', name: 'ventas', service: 'postgresql',
                tier: null, schema: [{ name: 'id', type: 'number' }], file_id: null,
                row_count: 7, current_transaction_id: null, iceberg_namespace: null,
              }
            : null,
        error: null,
      }),
    };
    return chain;
  };
  const client = { from };
  return { default: client, supabaseAdmin: client };
});

const { loadItemForConsumption } = await import('./junction');

async function* filas(n: number) {
  for (let i = 0; i < n; i++) yield { id: i };
}

const handle = () =>
  loadItemForConsumption(
    { datasetId: 'ds-1' },
    'write',
    { writerId: 'manual.table', userId: 'u-1' } as any,
  );

beforeEach(() => {
  resolvedSink = 'pg';
  statsUpdates.length = 0;
  pgWrite.mockReset();
  pgWrite.mockResolvedValue({
    transactionId: 'txn-1', rowsWritten: 3, sizeBytes: 120, finalRowCount: 3,
  });
});

describe('write() sobre sink PG', () => {
  it('ya no lanza: delega y devuelve un CommitResult con sink pg', async () => {
    const h = await handle();
    const r = await h.write({ kind: 'rows', columns: [{ name: 'id', type: 'number' }] as any, rows: filas(3) });

    expect(pgWrite).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({ sink: 'pg', rows: 3, transactionId: 'txn-1', snapshotId: null });
  });

  it('traduce los modos del contrato a los del escritor PG', async () => {
    const casos = [['replace', 'REPLACE'], ['append', 'APPEND'], ['upsert', 'UPSERT']] as const;
    for (const [contrato, pg] of casos) {
      pgWrite.mockClear();
      const h = await handle();
      await h.write({
        kind: 'rows', columns: [] as any, rows: filas(1), writeMode: contrato,
      });
      expect(pgWrite.mock.calls[0][0].mode, contrato).toBe(pg);
    }
  });

  it('agrupa las filas en lotes (la RAM la acota el lote, no el dataset)', async () => {
    const h = await handle();
    await h.write({ kind: 'rows', columns: [] as any, rows: filas(1200) });

    const batches = pgWrite.mock.calls[0][0].batches;
    const tamaños: number[] = [];
    for await (const b of batches) tamaños.push(b.length);
    expect(tamaños).toEqual([500, 500, 200]);
  });

  it('propaga la gobernanza al metadata de la txn', async () => {
    const h = await handle();
    await h.write({
      kind: 'rows', columns: [] as any, rows: filas(1), metadata: { origen: 'test' },
    });
    expect(pgWrite.mock.calls[0][0].metadata).toMatchObject({
      origen: 'test', sink: 'pg', writer: 'manual.table',
    });
  });

  it('actualiza row_count — pero NO toca el esquema', async () => {
    const h = await handle();
    await h.write({ kind: 'rows', columns: [{ name: 'otra', type: 'string' }] as any, rows: filas(3) });

    const stats = statsUpdates.filter((u) => u.table === 'datasets');
    expect(stats).toHaveLength(1);
    expect(stats[0].payload).toMatchObject({ row_count: 3, size_bytes: 120, status: 'active' });
    // Las `columns` de un WriteRequest son la proyección del llamante, no el
    // esquema autoritativo: persistirlas borraría la PK del dataset.
    expect(stats[0].payload).not.toHaveProperty('schema');
    expect(stats[0].payload).not.toHaveProperty('column_count');
  });

  it('rechaza parquet sobre PG en vez de fingir que puede', async () => {
    const h = await handle();
    await expect(
      h.write({ kind: 'parquet', columns: [] as any, sourcePath: 's3://x/y.parquet' }),
    ).rejects.toThrow(/no tiene equivalente/);
    expect(pgWrite).not.toHaveBeenCalled();
  });

  it('con sink iceberg no pasa por el brazo PG', async () => {
    resolvedSink = 'iceberg';
    const h = await handle();
    await h.write({ kind: 'rows', columns: [] as any, rows: filas(1) }).catch(() => {});
    expect(pgWrite).not.toHaveBeenCalled();
  });
});
