// lib/governance/write-claim.test.ts
//
// ⭐⭐⭐ W3·c — la mitad de la cara del contrato de atribución.
//
// Lo que se fija aquí es la REGLA DE DECISIÓN, que es donde este mecanismo puede
// hacer daño: firmar con el id equivocado produce una atribución FALSA, y una firma
// equivocada se lee como prueba. Por eso hay más negativos que positivos.

import { describe, it, expect, vi, beforeEach } from 'vitest';

/** Lo que devolvería la consulta al ledger, por test. */
let filas: Array<{ id: string; metadata: unknown }> = [];
let fallaLaConsulta = false;
let filtros: Record<string, unknown> = {};

vi.mock('@/lib/db/client', () => {
  const chain: any = {
    select() { return chain; },
    eq(col: string, val: unknown) { filtros[col] = val; return chain; },
    gt(col: string, val: unknown) { filtros[col] = val; return chain; },
    order() { return chain; },
    limit() {
      return Promise.resolve(
        fallaLaConsulta ? { data: null, error: { message: 'PG caído' } } : { data: filas, error: null },
      );
    },
  };
  const client = { from: () => chain };
  return { default: client, supabaseAdmin: client };
});

const { operacionEnVuelo, VENTANA_EN_VUELO_MS } = await import('./write-claim');

beforeEach(() => {
  filas = [];
  fallaLaConsulta = false;
  filtros = {};
});

describe('W3·c · la operación en vuelo', () => {
  it('⭐ UNA candidata que declara `attributable` → se firma con SU id', async () => {
    filas = [{ id: 'txn-abc', metadata: { attributable: true, writer: 'sql-editor.dml' } }];
    const r = await operacionEnVuelo('ds-1');
    expect(r).toEqual({ operationId: 'txn-abc', motivo: 'unica', candidatas: 1 });
  });

  it('⛔ una txn que NO declara `attributable` no es candidata', async () => {
    // El campo es la mitad de un contrato: quien no declara que espera firma, no la
    // recibe. Es lo que impide que un commit del `warehouse-writer` o del
    // mantenimiento consuma el id de una operación del editor.
    filas = [{ id: 'txn-ajena', metadata: { attributable: false, writer: 'sync.full' } }];
    const r = await operacionEnVuelo('ds-1');
    expect(r.operationId).toBeNull();
    expect(r.motivo).toBe('ninguna');
  });

  it('⛔ ni una que lo declara como CADENA — la comprobación es exacta', async () => {
    // `metadata` es jsonb: según cómo lo serializara el escritor podría llegar `"true"`.
    // Aceptarlo sería consumir el id de algo que no declaró nada.
    filas = [{ id: 'txn-x', metadata: { attributable: 'true' } }];
    expect((await operacionEnVuelo('ds-1')).motivo).toBe('ninguna');
  });

  it('⛔⛔ con DOS candidatas NO se elige: se declina', async () => {
    // Dos escrituras concurrentes sobre el mismo dataset no se pueden desambiguar
    // desde la cara. Elegir una produciría una atribución FALSA — peor que una
    // anónima, porque se lee como prueba. Las dos txn quedan `open` y las cierra la
    // reconciliación, que es el estado honesto.
    filas = [
      { id: 'txn-a', metadata: { attributable: true } },
      { id: 'txn-b', metadata: { attributable: true } },
    ];
    const r = await operacionEnVuelo('ds-1');
    expect(r.operationId).toBeNull();
    expect(r.motivo).toBe('ambigua');
    expect(r.candidatas).toBe(2); // el número se devuelve: `ambigua` sin él no se diagnostica
  });

  it('⭐ si la consulta FALLA no lanza — un fallo de atribución no puede costar una escritura', async () => {
    // La cara cae a su uuid propio y el commit sigue firmado (anónimo, pero firmado).
    // Se pierde la reconciliación de esa txn, no el dato ni su procedencia.
    fallaLaConsulta = true;
    const r = await operacionEnVuelo('ds-1');
    expect(r).toEqual({ operationId: null, motivo: 'error', candidatas: 0 });
  });

  it('la búsqueda se acota al dataset, a `open` y a la ventana', async () => {
    filas = [{ id: 'txn-abc', metadata: { attributable: true } }];
    await operacionEnVuelo('ds-42');
    expect(filtros['dataset_id']).toBe('ds-42');
    expect(filtros['status']).toBe('open');
    // Sin la cota temporal, una txn colgada de hace días se llevaría la firma de una
    // escritura de hoy. Las 20 medidas tienen entre 22 h y 12 días.
    const desde = new Date(filtros['created_at'] as string).getTime();
    expect(Date.now() - desde).toBeGreaterThanOrEqual(VENTANA_EN_VUELO_MS - 5_000);
    expect(Date.now() - desde).toBeLessThanOrEqual(VENTANA_EN_VUELO_MS + 5_000);
  });
});
