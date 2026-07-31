// lib/lakehouse/read-router.test.ts
//
// D·4 · Este fichero probaba la MAQUINARIA DE LA MIGRACIÓN: los modos por puerto
// (off/shadow/iceberg/iceberg_only) resueltos desde `lakehouse_read_flags`, el oráculo
// de frescura que autorizaba la lectura del lakehouse, y el fallback transparente a
// Postgres. Nada de eso existe: demolido el plano PG no hay segundo substrato al que
// caerse, ni autoridad que consultar. Lo que se fija aquí es el contrato nuevo.
import { describe, it, expect } from 'vitest';
import { resolveDatasetRowSource } from './read-router';

const DS = '00000000-0000-0000-0000-000000000001';

describe('resolveDatasetRowSource — un solo substrato', () => {
  it('lanza con un reader no registrado', async () => {
    await expect(resolveDatasetRowSource('nope.nope', DS)).rejects.toThrow(/unknown readerId/);
  });

  it('resuelve SIEMPRE a iceberg — sin flag ni oráculo de por medio', async () => {
    for (const id of ['datasets.browse', 'graph.kuzu', 'pipeline.source', 'export.stream']) {
      const src = await resolveDatasetRowSource(id, DS);
      expect(src.source, id).toBe('iceberg');
      expect(src.reason, id).toBe('substrato-unico');
    }
  });

  it('ejecuta el brazo iceberg', async () => {
    const src = await resolveDatasetRowSource('datasets.browse', DS);
    let pgCalled = false;
    const out = await src.run({
      postgres: async () => { pgCalled = true; return 'PG'; },
      iceberg: async () => 'ICE',
    });
    expect(out).toBe('ICE');
    expect(pgCalled).toBe(false);
  });

  it('un error de lectura NO cae a Postgres — se relanza', async () => {
    // Caerse a PG era correcto mientras hubiera un PG con los mismos datos. Ahora
    // serviría vacío, que es peor que fallar.
    const src = await resolveDatasetRowSource('datasets.browse', DS);
    let pgCalled = false;
    await expect(
      src.run({
        postgres: async () => { pgCalled = true; return 'PG'; },
        iceberg: async () => { throw new Error('boom'); },
      }),
    ).rejects.toThrow(/boom/);
    expect(pgCalled).toBe(false);
  });

  it('un call-site sin migrar (sólo brazo PG) LANZA', async () => {
    const src = await resolveDatasetRowSource('datasets.browse', DS);
    await expect(src.run({ postgres: async () => 'PG' })).rejects.toThrow(
      /sólo trae brazo Postgres/,
    );
  });
});
