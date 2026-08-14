// lib/compute/junction-pg-write.test.ts
//
// El brazo PG de `write()` — RETIRADO el 2026-08-13, y este test cambia de oficio.
//
// Antes fijaba el CABLEADO de la delegación en `writeDatasetRowsPg`: el brazo
// existía para deshacer un empate de migración (pasar un escritor por la puerta
// exigía flipear sus datasets, y flipear exigía brazo nativo). Ese empate murió
// con el substrato: `dataset_rows` se borró el 2026-07-31 y el destino ya no lo
// decide un flag sino el `maxMode` del puerto.
//
// Lo que se fija AHORA es que no reviva en silencio. Un `maxMode: 'pg'` mal puesto
// tiene que estallar en la puerta —con el motivo escrito— en vez de escribir
// contra una tabla que no existe. Es la misma forma que `ingest.stream` (410) y
// `row.edit` (409): cerrar en voz alta.

import { describe, it, expect, vi, beforeEach } from 'vitest';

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
});

describe('write() sobre sink PG — el brazo está retirado', () => {
  it('lanza en vez de escribir un plano que ya no existe', async () => {
    const h = await handle();
    await expect(
      h.write({ kind: 'rows', columns: [{ name: 'id', type: 'number' }] as any, rows: filas(3) }),
    ).rejects.toThrow(/NO EXISTE/);
  });

  it('el error nombra la causa y dónde se arregla, no sólo que falló', async () => {
    const h = await handle();
    const err = await h
      .write({ kind: 'rows', columns: [] as any, rows: filas(1) })
      .then(() => null, (e: Error) => e);

    // Un `sink=pg` sólo puede venir de haberle bajado el techo a un puerto: el
    // mensaje tiene que llevar al registro, que es donde está la decisión.
    expect(err?.message).toContain('manual.table');
    expect(err?.message).toContain('port-registry.ts');
  });

  it('no deja stats a medias: no escribió, no estampa', async () => {
    const h = await handle();
    await h.write({ kind: 'rows', columns: [] as any, rows: filas(3) }).catch(() => {});
    expect(statsUpdates.filter((u) => u.table === 'datasets')).toHaveLength(0);
  });

  it('parquet sobre PG muere por la misma puerta, no por una rama aparte', async () => {
    const h = await handle();
    await expect(
      h.write({ kind: 'parquet', columns: [] as any, sourcePath: 's3://x/y.parquet' }),
    ).rejects.toThrow(/NO EXISTE/);
  });

  it('con sink iceberg el brazo retirado no se toca', async () => {
    resolvedSink = 'iceberg';
    const h = await handle();
    const err = await h
      .write({ kind: 'rows', columns: [] as any, rows: filas(1) })
      .then(() => null, (e: Error) => e);
    expect(err?.message ?? '').not.toContain('NO EXISTE');
  });
});
