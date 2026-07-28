// lib/lakehouse/iceberg-native-write.test.ts
//
// B1/B2 — el invariante del control-plane nativo.
//
//   Una vez el data-plane ha tenido éxito, la transacción NO PUEDE volver a
//   `aborted`. Sus únicos destinos son `committed` o "no lo sé" (`open`).
//   `aborted` queda reservado a los fallos en los que se puede DEMOSTRAR que
//   nada aterrizó — y esta primitiva nunca está en esa posición.
//
// Los dos bugs que esto fija eran la misma equivocación: inferir un HECHO del
// mundo (¿existe el snapshot?) del CONTROL-FLOW de un proceso (¿llegué al catch?).
//
// Se prueba a través de `writeIcebergNativeSnapshot`, que es el consumidor real de
// `withNativeControlPlane` (la primitiva no está exportada — a propósito: F4b
// decidirá cómo se expone).

import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Doble del cliente Supabase: registra CADA update sobre el ledger ──────────
interface Op { table: string; kind: 'insert' | 'update'; payload: any }
const ops: Op[] = [];
/** Errores inyectados por (tabla, kind) → simula un fallo de constraint/FK/RLS. */
const failures = new Map<string, { message: string }>();

function makeClient() {
  const from = (table: string) => {
    const chain: any = {
      insert(payload: any) {
        ops.push({ table, kind: 'insert', payload });
        const err = failures.get(`${table}:insert`) ?? null;
        // `.insert().select().single()` (apertura de ledger) y `.insert()` suelto.
        const res: any = Promise.resolve({ data: err ? null : { id: 'txn-1' }, error: err });
        res.select = () => ({ single: async () => ({ data: err ? null : { id: 'txn-1' }, error: err }) });
        return res;
      },
      update(payload: any) {
        ops.push({ table, kind: 'update', payload });
        const err = failures.get(`${table}:update`) ?? null;
        const p: any = Promise.resolve({ data: null, error: err });
        p.eq = () => p;
        p.then = (a: any, b: any) => Promise.resolve({ data: null, error: err }).then(a, b);
        return p;
      },
      select() { return chain; },
      eq() { return chain; },
      order() { return chain; },
      limit() { return chain; },
      maybeSingle: async () => ({ data: null, error: null }),
      single: async () => ({ data: null, error: null }),
    };
    return chain;
  };
  return { from, rpc: async () => ({ data: null, error: null }) };
}

vi.mock('@/lib/db/client', () => {
  const client = makeClient();
  return { default: client, supabaseAdmin: client };
});

// El data-plane: por defecto commitea bien; los tests lo sustituyen.
const ingestMock = vi.fn();
vi.mock('./ingest-client', () => ({ ingestDatasetToIceberg: (...a: unknown[]) => ingestMock(...a) }));
vi.mock('./parquet-ingest-client', () => ({ ingestParquetToIceberg: vi.fn() }));

const schemaVersionMock = vi.fn();
vi.mock('@/lib/datasets/recordSchemaVersion', () => ({
  recordSchemaVersion: (...a: unknown[]) => schemaVersionMock(...a),
}));

const { writeIcebergNativeSnapshot } = await import('./iceberg-native-write');

// La forma REAL que devuelve `ingestDatasetToIceberg` (snake_case del wire);
// `writeIcebergNativeSnapshot` la mapea a NativeIngestOutcome.
const OK_INGEST = { rows: 100, snapshot_id: 42, size_bytes: 1024, identifier: 'lake."ns"."ds_x"' };

function opts() {
  return {
    datasetId: '11111111-1111-1111-1111-111111111111',
    workspaceId: 'ws-1',
    columns: [{ name: 'a', type: 'String' }] as any,
    writeMode: 'replace' as const,
    namespace: 'ns',
    rows: (async function* () { /* vacío: el ingest está mockeado */ })(),
  };
}

/** Los `status` escritos sobre el ledger, en orden. */
const ledgerStatuses = () =>
  ops.filter((o) => o.table === 'dataset_transactions').map((o) => o.payload?.status).filter(Boolean);

beforeEach(() => {
  ops.length = 0;
  failures.clear();
  ingestMock.mockReset().mockResolvedValue(OK_INGEST);
  schemaVersionMock.mockReset().mockResolvedValue(undefined);
});

describe('B2 · el estado terminal NO se infiere del control-flow', () => {
  it('EL CASO: recordSchemaVersion lanza tras el commit → la txn NO queda aborted', async () => {
    // Ésta es la reproducción exacta de B2. Antes: el throw del RPC caía en el
    // catch, que marcaba `aborted` una txn con su snapshot VIVO y sus stats
    // aplicadas → las filas quedaban escritas pero invisibles a la ventana delta.
    schemaVersionMock.mockRejectedValue(new Error('rpc caído'));

    const r = await writeIcebergNativeSnapshot(opts() as any);

    expect(r.snapshotId).toBe(42);                       // el write tuvo éxito…
    expect(ledgerStatuses()).toContain('committed');      // …y quedó committed
    expect(ledgerStatuses()).not.toContain('aborted');    // ← el invariante
  });

  it('un fallo del DATA-PLANE deja la txn `open` (= no lo sé), nunca `aborted`', async () => {
    // Un timeout no demuestra que nada aterrizó: es CommitStateUnknown.
    ingestMock.mockRejectedValue(new Error('ETIMEDOUT'));

    await expect(writeIcebergNativeSnapshot(opts() as any)).rejects.toThrow('ETIMEDOUT');
    expect(ledgerStatuses()).not.toContain('aborted');
    expect(ledgerStatuses()).not.toContain('committed');  // se queda abierta
  });

  it('esta primitiva NO escribe `aborted` en NINGÚN camino', async () => {
    // Barrido: se falla cada paso, uno a uno, y en ninguno puede aparecer 'aborted'.
    for (const fail of [
      () => ingestMock.mockRejectedValue(new Error('x')),
      () => failures.set('dataset_transactions:update', { message: 'x' }),
      () => failures.set('iceberg_sync_log:insert', { message: 'x' }),
      () => failures.set('datasets:update', { message: 'x' }),
      () => schemaVersionMock.mockRejectedValue(new Error('x')),
    ]) {
      ops.length = 0; failures.clear();
      ingestMock.mockReset().mockResolvedValue(OK_INGEST);
      schemaVersionMock.mockReset().mockResolvedValue(undefined);
      fail();
      await writeIcebergNativeSnapshot(opts() as any).catch(() => {});
      expect(ledgerStatuses(), 'apareció un aborted').not.toContain('aborted');
    }
  });
});

describe('B1 · los pasos de registro comprueban su error', () => {
  it('un fallo al COMMITEAR el ledger ya no se traga: lanza', async () => {
    failures.set('dataset_transactions:update', { message: 'constraint violation' });
    await expect(writeIcebergNativeSnapshot(opts() as any)).rejects.toThrow(/no pudo registrarlo/);
  });

  it('un fallo del SYNC_LOG lanza — sin él la frescura no puede ser caught_up JAMÁS', async () => {
    // Decisión del owner: lanzar. Devolver éxito propagaría una mentira de frescura
    // y los lectores STRICT quedarían clavados en PG, vacío para un dataset nativo.
    failures.set('iceberg_sync_log:insert', { message: 'FK violation' });
    await expect(writeIcebergNativeSnapshot(opts() as any)).rejects.toThrow(/sync-log/);
  });

  it('el error dice que los datos YA ESTÁN y que no se reintente a ciegas', async () => {
    failures.set('iceberg_sync_log:insert', { message: 'boom' });
    await expect(writeIcebergNativeSnapshot(opts() as any))
      .rejects.toThrow(/NO reintentar a ciegas/);
  });

  it('un fallo de STATS no rompe la escritura (es best-effort de verdad) pero se registra', async () => {
    // No afecta al oráculo ni a la ventana delta → devolver éxito es correcto.
    failures.set('datasets:update', { message: 'boom' });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await writeIcebergNativeSnapshot(opts() as any);
    expect(r.snapshotId).toBe(42);
    expect(spy).toHaveBeenCalledWith(expect.stringContaining('dataset-stats'));
    spy.mockRestore();
  });

  it('el camino feliz sigue siendo feliz', async () => {
    const r = await writeIcebergNativeSnapshot(opts() as any);
    expect(r).toMatchObject({ rows: 100, snapshotId: 42, identifier: 'lake."ns"."ds_x"' });
    // El ciclo de vida COMPLETO y en orden: se abre y se cierra. Nada más.
    expect(ledgerStatuses()).toEqual(['open', 'committed']);
    expect(ops.some((o) => o.table === 'iceberg_sync_log' && o.kind === 'insert')).toBe(true);
  });
});
