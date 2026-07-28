// lib/workers/iceberg/sync-worker.test.ts
//
// El GUARD ANTI-DESTRUCCIÓN del mirror PG→Iceberg.
//
// Contexto: el publish es un OVERWRITE de la tabla Iceberg con lo que haya en
// `dataset_rows`. Un dataset con sink iceberg_native lo deja VACÍO a propósito
// (sus filas viven en R2). Publicar entonces no es un no-op: BORRA el snapshot.
//
// El bug real (2026-07-28): `manual.table` pasó a iceberg_native, pero su route
// inserta SIEMPRE una fila en `pipeline_build_transactions` — tabla que no tiene
// columna `metadata` donde estampar el sink — así que el poller la veía como PG y
// la publicaba. Medido: 13 datasets expuestos, entre ellos varios de ~100k filas.
//
// Este guard es la última barrera, y es DELIBERADAMENTE ciego a la procedencia:
// no pregunta de qué ledger vino la txn, pregunta si el publish destruiría datos.

import { describe, it, expect, vi, beforeEach } from 'vitest';

const query = vi.fn();
vi.mock('@/lib/db/worker-pool', () => ({ workerDb: { query: (...a: unknown[]) => query(...a) } }));
// El módulo arrastra la plomería de colas, que exige Redis al importarse; se stubea
// para poder ejercitar el guard sin levantar infraestructura.
vi.mock('@/lib/queues/redis', () => ({ createRedisConnection: () => ({}) }));
vi.mock('@/lib/queues/definitions', () => ({ QUEUE_NAMES: { ICEBERG_SYNC: 'iceberg-sync' } }));
vi.mock('@/lib/logger', () => ({ workerLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

const { assertPublishIsNotDestructive, DestructivePublishError } = await import('./sync-worker');

/** Encola las dos respuestas que consulta el guard: filas en PG, y row_count declarado. */
function db(pgRows: number, declared: number | null) {
  query.mockReset();
  query
    .mockResolvedValueOnce({ rows: [{ count: String(pgRows) }] })
    .mockResolvedValueOnce({ rows: [{ row_count: declared }] });
}

beforeEach(() => query.mockReset());

describe('guard anti-destrucción del mirror', () => {
  it('BLOQUEA el caso real: PG vacío pero el dataset declara filas', async () => {
    // Es el estado exacto de los 13 datasets expuestos medidos en producción.
    db(0, 112650);
    await expect(assertPublishIsNotDestructive('ds-nativo')).rejects.toThrow(DestructivePublishError);
  });

  it('el error EXPLICA la causa y cuántas filas había en juego', async () => {
    // Un guard que solo dice "abortado" obliga a reconstruir el diagnóstico entero.
    db(0, 99441);
    await expect(assertPublishIsNotDestructive('ds')).rejects.toThrow(/99441/);
    db(0, 99441);
    await expect(assertPublishIsNotDestructive('ds')).rejects.toThrow(/BORRARÍA el snapshot/);
  });

  it('DEJA PASAR un publish legítimo (hay filas que publicar)', async () => {
    db(500, 500);
    await expect(assertPublishIsNotDestructive('ds-pg')).resolves.toBeUndefined();
  });

  it('DEJA PASAR el no-op honesto: ambos lados vacíos', async () => {
    // Un dataset realmente vacío puede publicarse: no hay nada que destruir.
    db(0, 0);
    await expect(assertPublishIsNotDestructive('ds-vacio')).resolves.toBeUndefined();
  });

  it('trata row_count NULL como "no declara filas" → no bloquea', async () => {
    db(0, null);
    await expect(assertPublishIsNotDestructive('ds-sin-stats')).resolves.toBeUndefined();
  });

  it('con filas en PG NI SIQUIERA consulta row_count (corta antes)', async () => {
    // El camino feliz es el 99% del tráfico: no debe pagar una query extra.
    query.mockReset();
    query.mockResolvedValueOnce({ rows: [{ count: '10' }] });
    await assertPublishIsNotDestructive('ds');
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('bloquea aunque el desfase sea de UNA sola fila', async () => {
    // No hay umbral: destruir una fila es destruir.
    db(0, 1);
    await expect(assertPublishIsNotDestructive('ds')).rejects.toThrow(DestructivePublishError);
  });
});
