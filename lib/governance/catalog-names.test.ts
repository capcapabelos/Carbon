// lib/governance/catalog-names.test.ts
//
// ⭐⭐ LA RESOLUCIÓN DE NOMBRES del catálogo — `diets` → `ds_<hex>`.
//
// Lo que se fija aquí es la frontera: esto **traduce**, no autoriza. Un nombre que
// no existe devuelve `null` (⇒ el catálogo destino dirá `NoSuchTable`), y un fallo
// de la base LANZA (⇒ 502), porque confundir «no está» con «no puedes» y con «no
// contestó» manda a arreglar tres cosas distintas.

import { describe, it, expect, beforeEach, vi } from 'vitest';

/** Las filas que la BD «tiene» en cada test. */
let filas: { id: string; name: string }[] = [];
/** El error que la BD devuelve, si el test lo pide. */
let fallo: { message: string } | null = null;
/** Lo que el módulo pidió — para comprobar que filtra por coordenada, no por nombre. */
let ultimoFiltro: Record<string, unknown> = {};

vi.mock('@/lib/db/client', () => {
  const builder = () => {
    const b: Record<string, unknown> = {};
    // supabase-js encadena: `.select().eq().eq()` y se resuelve como thenable.
    const chain = (k: string) => (col: string, val: unknown) => { ultimoFiltro[`${k}:${col}`] = val; return b; };
    b.select = () => b;
    b.eq = chain('eq');
    b.in = chain('in');
    b.then = (resolve: (v: unknown) => unknown) =>
      Promise.resolve({ data: fallo ? null : filas, error: fallo }).then(resolve);
    return b;
  };
  const client = { from: () => builder() };
  return { default: client, supabaseAdmin: client };
});

import { esNombreFisico, logicalFromPhysical, normalizeNamespace, namespaceToSegment, physicalFromLogical } from './catalog-names';

const WS = '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const DIETS_ID = '6bfc4167-19ac-413f-92fb-a7219f4ab206';
const DIETS_FIS = 'ds_6bfc416719ac413f92fba7219f4ab206';

beforeEach(() => { filas = []; fallo = null; ultimoFiltro = {}; });

describe('el vocabulario físico', () => {
  it('reconoce `ds_<32 hex>` y NADA más', () => {
    expect(esNombreFisico(DIETS_FIS)).toBe(true);
    expect(esNombreFisico('diets')).toBe(false);
    // 31 hex: la forma tiene que ser exacta, o un nombre lógico parecido pasaría
    // por físico y se reenviaría sin traducir.
    expect(esNombreFisico('ds_6bfc416719ac413f92fba7219f4ab20')).toBe(false);
    expect(esNombreFisico('ds_')).toBe(false);
  });

  it('el separador 0x1F del namespace se normaliza a punto', () => {
    expect(normalizeNamespace(`main${String.fromCharCode(31)}default`)).toBe('main.default');
    expect(normalizeNamespace('main.default')).toBe('main.default');
  });
});

describe('nombre lógico → físico', () => {
  it('⭐ resuelve el nombre que el usuario escribe', async () => {
    filas = [{ id: DIETS_ID, name: 'diets' }];
    expect(await physicalFromLogical(WS, 'main.default', 'diets')).toBe(DIETS_FIS);
  });

  it('⭐ filtra por COORDENADA (inquilino + namespace), no por nombre', async () => {
    // El nombre se compara en memoria a propósito —hace falta el desempate por
    // caso—, pero la CONSULTA tiene que estar acotada al inquilino: sin esto, un
    // nombre repetido en otro workspace podría resolver a la tabla de otro.
    filas = [{ id: DIETS_ID, name: 'diets' }];
    await physicalFromLogical(WS, `main${String.fromCharCode(31)}default`, 'diets');
    expect(ultimoFiltro['eq:workspace_id']).toBe(WS);
    expect(ultimoFiltro['eq:iceberg_namespace']).toBe('main.default');
  });

  it('⭐ insensible a mayúsculas — Spark baja a minúsculas lo que no se cita', async () => {
    filas = [{ id: DIETS_ID, name: 'Diets' }];
    expect(await physicalFromLogical(WS, 'main.default', 'diets')).toBe(DIETS_FIS);
  });

  it('⛔ pero la igualdad EXACTA gana al desempate por caso', async () => {
    const otro = '11111111-2222-4333-8444-555555555555';
    filas = [{ id: otro, name: 'DIETS' }, { id: DIETS_ID, name: 'diets' }];
    expect(await physicalFromLogical(WS, 'main.default', 'diets')).toBe(DIETS_FIS);
  });

  it('un nombre YA físico se devuelve intacto — `warehouse-writer` no se toca', async () => {
    expect(await physicalFromLogical(WS, 'main.default', DIETS_FIS)).toBe(DIETS_FIS);
  });

  it('⛔ un nombre que no existe es `null`, NO un error de permiso', async () => {
    filas = [{ id: DIETS_ID, name: 'diets' }];
    expect(await physicalFromLogical(WS, 'main.default', 'no_existe')).toBeNull();
  });

  it('⛔ si la BD falla LANZA — «no contestó» no puede parecer «no existe»', async () => {
    fallo = { message: 'connection reset' };
    await expect(physicalFromLogical(WS, 'main.default', 'diets')).rejects.toThrow(/connection reset/);
  });

  it('sin namespace no se resuelve: la coordenada estaría incompleta', async () => {
    filas = [{ id: DIETS_ID, name: 'diets' }];
    expect(await physicalFromLogical(WS, '', 'diets')).toBeNull();
  });
});

describe('físico → lógico (los listados)', () => {
  it('⭐ traduce el lote', async () => {
    filas = [{ id: DIETS_ID, name: 'diets' }];
    const m = await logicalFromPhysical(WS, [DIETS_FIS]);
    expect(m.get(DIETS_FIS)).toBe('diets');
  });

  it('⚠️ lo que Index NO conoce NO aparece — la deriva se ve, no se esconde', async () => {
    filas = [];
    const m = await logicalFromPhysical(WS, [DIETS_FIS]);
    expect(m.size).toBe(0);
  });

  it('los nombres que no son físicos se ignoran sin preguntar a la BD', async () => {
    const m = await logicalFromPhysical(WS, ['no_es_un_ds']);
    expect(m.size).toBe(0);
    expect(ultimoFiltro).toEqual({});
  });

  it('⛔ si la BD falla LANZA — el listado no se degrada a ids crudos', async () => {
    fallo = { message: 'timeout' };
    await expect(logicalFromPhysical(WS, [DIETS_FIS])).rejects.toThrow(/timeout/);
  });
});

// ── ⭐ N·3·b · EL CODIFICADOR DE NAMESPACE, Y SU INVERSO ─────────────────────
//
// El bug que estos tests impiden estuvo a punto de entrar: la primera versión
// concatenaba con `.split('.').join('')`, produciendo `maindefault` — un namespace de
// UN nivel con un nombre que nadie escribió. El catálogo contesta `NoSuchNamespace` y
// manda a buscar el fallo en el sitio equivocado.
describe('N·3·b · namespaceToSegment', () => {
  const US = String.fromCharCode(31);

  it('usa el UNIT SEPARATOR, no el punto ni la concatenación', () => {
    expect(decodeURIComponent(namespaceToSegment('main.default'))).toBe(`main${US}default`);
  });

  it('⭐ ida y vuelta con su inverso — es lo único que garantiza que no divergen', () => {
    for (const ns of ['main.default', 'prod.w_7b500f4d', 'test.test1', 'uno.dos.tres']) {
      expect(normalizeNamespace(decodeURIComponent(namespaceToSegment(ns)))).toBe(ns);
    }
  });

  it('un solo nivel no lleva separador', () => {
    expect(decodeURIComponent(namespaceToSegment('main'))).toBe('main');
  });

  it('los segmentos vacíos no crean niveles fantasma', () => {
    expect(decodeURIComponent(namespaceToSegment('main..default'))).toBe(`main${US}default`);
  });
});
