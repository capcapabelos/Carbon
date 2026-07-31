// lib/lakehouse/write-router.test.ts
//
// D·2 · Este fichero probaba la RESOLUCIÓN POR FLAGS (precedencia dataset > workspace >
// global > defecto, y el clamp al techo del puerto). Ese mecanismo era el mando de una
// migración gradual entre dos substratos y ha desaparecido: el destino lo decide ahora
// la CAPACIDAD declarada del puerto. Lo que se fija aquí es el contrato nuevo.
import { describe, it, expect } from 'vitest';
import { resolveDatasetRowSink } from './write-router';

const DS = '00000000-0000-0000-0000-000000000001';

describe('resolveDatasetRowSink — la capacidad decide el substrato', () => {
  it('lanza con un writer no registrado', async () => {
    await expect(resolveDatasetRowSink('nope.nope', DS)).rejects.toThrow(/unknown writerId/);
  });

  it('un puerto capaz resuelve SIEMPRE a iceberg — sin consultar flag alguno', async () => {
    for (const id of ['sync.full', 'sync.incremental', 'sync.append', 'cdc.append',
                      'pipeline.output', 'manual.table', 'ingest.api']) {
      const sink = await resolveDatasetRowSink(id, DS);
      expect(sink.sink, id).toBe('iceberg');
      expect(sink.mode, id).toBe('iceberg_native');
      expect(sink.reason, id).toBe('capacidad=iceberg_native');
    }
  });

  it('los puertos que sólo saben Postgres siguen en pg (están en cierre, no en migración)', async () => {
    for (const id of ['ingest.stream', 'row.edit', 'dataset.manifest']) {
      const sink = await resolveDatasetRowSink(id, DS);
      expect(sink.sink, id).toBe('pg');
      expect(sink.mode, id).toBe('pg');
    }
  });

  it('un puerto capaz ejecuta el brazo iceberg, nunca el de Postgres', async () => {
    const sink = await resolveDatasetRowSink('sync.full', DS);
    let pgCalled = false;
    const out = await sink.run({
      postgres: async () => { pgCalled = true; return 'PG'; },
      iceberg: async () => 'ICE',
    });
    expect(out).toBe('ICE');
    expect(pgCalled).toBe(false);
  });

  it('un call-site sin migrar (sólo brazo PG) LANZA en vez de escribir el plano legacy', async () => {
    const sink = await resolveDatasetRowSink('pipeline.output', DS);
    await expect(sink.run({ postgres: async () => 'PG' })).rejects.toThrow(
      /sólo trae brazo Postgres/,
    );
  });

  it('un error de la escritura iceberg NO cae a Postgres — se relanza', async () => {
    const sink = await resolveDatasetRowSink('sync.full', DS);
    let pgCalled = false;
    await expect(
      sink.run({
        postgres: async () => { pgCalled = true; return 'PG'; },
        iceberg: async () => { throw new Error('boom'); },
      }),
    ).rejects.toThrow(/boom/);
    expect(pgCalled).toBe(false);
  });
});
