// lib/lakehouse/namespace-resolution.test.ts
//
// N·0 · el namespace físico NUNCA se asume, se RESUELVE.
//
// El mismo error mordió TRES veces y las tres con la misma forma: alguien tomó el
// default global en vez de preguntar dónde vive la tabla (F3.2 · el cliente de
// atribución · el de retención). Ninguno dio error — los tres apuntaron a otro
// sitio y siguieron. Esa es la clase de bug que este test cierra: no falla, miente.
//
// Lo que se fija aquí es la PROPIEDAD, no el cableado: cuando el llamante no trae
// namespace, el cliente **pregunta a la base** por el del dataset, en vez de
// asumir el default. El ratchet `check:namespace-resolution` vigila la otra mitad
// (que nadie vuelva a llamar al default desde un sitio que tiene el datasetId).

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const resolveSpy = vi.fn(async (_datasetId: string) => 'main.test');
vi.mock('./dataset-namespace', () => ({
  resolveDatasetNamespace: (id: string) => resolveSpy(id),
  resolvePhysicalIdentity: async (id: string) => ({
    namespace: await resolveSpy(id),
    tableName: `ds_${id}`,
    fqn: `lake."main.test"."ds_${id}"`,
  }),
}));

import { aggregateDistinctValues } from './read-client';

const realFetch = global.fetch;

describe('read-client · el namespace se resuelve, no se asume', () => {
  beforeEach(() => {
    process.env.ML_RUNNER_URL = 'http://ml-runner.test';
    process.env.ML_RUNNER_TOKEN = 'test-token';
    resolveSpy.mockClear();
  });
  afterEach(() => {
    global.fetch = realFetch;
    vi.restoreAllMocks();
  });

  it('sin namespace del llamante: PREGUNTA por el del dataset', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ values: [] }), { status: 200 }));
    global.fetch = fetchMock as any;

    await aggregateDistinctValues('ds-42', { column: 'city' });

    // La prueba de que no asume: se consultó, y con ESTE dataset.
    expect(resolveSpy).toHaveBeenCalledWith('ds-42');
    const body = JSON.parse((fetchMock.mock.calls[0] as any)[1].body);
    // Y lo que viaja al motor es lo resuelto, no el default global ('datasets').
    expect(body.namespace).toBe('main.test');
  });

  it('con namespace del llamante: NO consulta (el camino normal no paga nada)', async () => {
    global.fetch = vi.fn(async () => new Response(JSON.stringify({ values: [] }), { status: 200 })) as any;

    await aggregateDistinctValues('ds-42', { namespace: 'main.default', column: 'city' });

    expect(resolveSpy).not.toHaveBeenCalled();
  });
});
