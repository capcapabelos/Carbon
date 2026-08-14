// lib/governance/catalog-names.test.ts
//
// ⭐⭐ LA RESOLUCIÓN DE NOMBRES del catálogo — `diets` → `ds_<hex>`.
//
// Lo que se fija aquí es la frontera: esto **traduce**, no autoriza. Un nombre que
// no existe devuelve `null` (⇒ el catálogo destino dirá `NoSuchTable`), y un fallo
// de la base LANZA (⇒ 502), porque confundir «no está» con «no puedes» y con «no
// contestó» manda a arreglar tres cosas distintas.
//
// ⭐⭐⭐ T·1·0 — y lo que se fija AHORA además es por qué CLAVE resuelve. Buscaba por
// `iceberg_namespace` (dónde viven los bytes) usando como clave el namespace que
// teclea el motor (cómo se llama la tabla). Eran lo mismo mientras existió el espejo;
// el paradigma de nombres lo retiró, y con él 8 de 8 tablas divergentes se volvieron
// invisibles — 7 creadas por la propia cara. Medido en
// `scripts/warehouse/t10-resolucion-coordenada.ts`.

import { describe, it, expect, beforeEach, vi } from 'vitest';

/** Las filas que la BD «tiene», POR TABLA. El mock tiene que distinguirlas: la
 *  resolución consulta `catalogs` → `schemas` → `datasets`, y un mock que devuelve
 *  lo mismo a las tres haría pasar los tests por la razón equivocada. */
let tablas: Record<string, unknown[]> = {};
/** El error que la BD devuelve para una tabla concreta, si el test lo pide. */
let fallos: Record<string, { message: string }> = {};
/** Lo que el módulo pidió a cada tabla — para comprobar POR QUÉ CLAVE filtra. */
let filtros: Record<string, Record<string, unknown>> = {};

vi.mock('@/lib/db/client', () => {
  const builder = (tabla: string) => {
    const b: Record<string, unknown> = {};
    filtros[tabla] ??= {};
    // supabase-js encadena: `.select().eq().eq()` y se resuelve como thenable.
    const chain = (k: string) => (col: string, val: unknown) => {
      filtros[tabla]![`${k}:${col}`] = val;
      return b;
    };
    b.select = () => b;
    b.eq = chain('eq');
    b.in = chain('in');
    b.then = (resolve: (v: unknown) => unknown) => {
      const err = fallos[tabla] ?? null;
      return Promise.resolve({ data: err ? null : (tablas[tabla] ?? []), error: err }).then(resolve);
    };
    return b;
  };
  const client = { from: (t: string) => builder(t) };
  return { default: client, supabaseAdmin: client };
});

import {
  esNombreFisico,
  logicalFromPhysical,
  normalizeNamespace,
  namespaceToSegment,
  physicalFromLogical,
  schemaIdFromNamespace,
} from './catalog-names';

const WS = '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const DIETS_ID = '6bfc4167-19ac-413f-92fb-a7219f4ab206';
const DIETS_FIS = 'ds_6bfc416719ac413f92fba7219f4ab206';
const CAT_MAIN = 'cat-main';
const SCH_DEFAULT = 'sch-default';

/** La coordenada `main.default` existe en Index. Es el caso normal. */
function conCoordenada(): void {
  tablas.catalogs = [{ id: CAT_MAIN }];
  tablas.schemas = [{ id: SCH_DEFAULT }];
}

beforeEach(() => { tablas = {}; fallos = {}; filtros = {}; });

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
    conCoordenada();
    tablas.datasets = [{ id: DIETS_ID, name: 'diets' }];
    expect(await physicalFromLogical(WS, 'main.default', 'diets')).toBe(DIETS_FIS);
  });

  it('⭐⭐⭐ T·1·0 · resuelve por COORDENADA (schema_id), no por ubicación', async () => {
    // Ésta es la reparación entera en un test: la tabla vive en el namespace OPACO
    // y el motor la pide por su nombre lógico. Antes se buscaba
    // `iceberg_namespace = 'main.default'` y no aparecía — invisible desde que nace.
    conCoordenada();
    tablas.datasets = [{ id: DIETS_ID, name: 'diets' }];
    expect(await physicalFromLogical(WS, 'main.default', 'diets')).toBe(DIETS_FIS);
    expect(filtros.datasets?.['eq:schema_id']).toBe(SCH_DEFAULT);
    expect(filtros.datasets?.['eq:workspace_id']).toBe(WS);
    // Y NO se preguntó por la ubicación: si se hubiera caído al respaldo, este test
    // pasaría por la razón equivocada.
    expect(filtros.datasets?.['eq:iceberg_namespace']).toBeUndefined();
  });

  it('⭐ el que CREA y el que RESUELVE usan la misma clave', async () => {
    // `materializeTable` comprueba la colisión por (workspace, schema_id, name).
    // Que esto filtre por lo mismo es la propiedad que faltaba, no un detalle.
    conCoordenada();
    tablas.datasets = [{ id: DIETS_ID, name: 'diets' }];
    await physicalFromLogical(WS, `main${String.fromCharCode(31)}default`, 'diets');
    expect(filtros.catalogs?.['eq:name']).toBe('main');
    expect(filtros.schemas?.['eq:name']).toBe('default');
  });

  it('⚠️ el respaldo por UBICACIÓN sigue: un motor puede pedir el namespace físico', async () => {
    // `prod.w_<hex>` no es un schema de Index, así que no resuelve a `schema_id`.
    // Ahí la ubicación ES la respuesta correcta, no un apaño.
    tablas.catalogs = [];
    tablas.datasets = [{ id: DIETS_ID, name: 'diets' }];
    expect(await physicalFromLogical(WS, 'prod.w_7b500f4d', 'diets')).toBe(DIETS_FIS);
    expect(filtros.datasets?.['eq:iceberg_namespace']).toBe('prod.w_7b500f4d');
  });

  it('⭐ insensible a mayúsculas — Spark baja a minúsculas lo que no se cita', async () => {
    conCoordenada();
    tablas.datasets = [{ id: DIETS_ID, name: 'Diets' }];
    expect(await physicalFromLogical(WS, 'main.default', 'diets')).toBe(DIETS_FIS);
  });

  it('⛔ pero la igualdad EXACTA gana al desempate por caso', async () => {
    conCoordenada();
    const otro = '11111111-2222-4333-8444-555555555555';
    tablas.datasets = [{ id: otro, name: 'DIETS' }, { id: DIETS_ID, name: 'diets' }];
    expect(await physicalFromLogical(WS, 'main.default', 'diets')).toBe(DIETS_FIS);
  });

  it('un nombre YA físico se devuelve intacto — `warehouse-writer` no se toca', async () => {
    expect(await physicalFromLogical(WS, 'main.default', DIETS_FIS)).toBe(DIETS_FIS);
  });

  it('⛔ un nombre que no existe es `null`, NO un error de permiso', async () => {
    conCoordenada();
    tablas.datasets = [{ id: DIETS_ID, name: 'diets' }];
    expect(await physicalFromLogical(WS, 'main.default', 'no_existe')).toBeNull();
  });

  it('⛔ si la BD falla LANZA — «no contestó» no puede parecer «no existe»', async () => {
    conCoordenada();
    fallos.datasets = { message: 'connection reset' };
    await expect(physicalFromLogical(WS, 'main.default', 'diets')).rejects.toThrow(/connection reset/);
  });

  it('⛔ y el fallo al resolver la COORDENADA también lanza', async () => {
    // Si `catalogs` no contesta, caer al respaldo por ubicación diría «no existe»
    // sobre una tabla que sí está: la degradación silenciosa es el fallo, no la red.
    fallos.catalogs = { message: 'timeout' };
    await expect(physicalFromLogical(WS, 'main.default', 'diets')).rejects.toThrow(/timeout/);
  });

  it('sin namespace no se resuelve: la coordenada estaría incompleta', async () => {
    tablas.datasets = [{ id: DIETS_ID, name: 'diets' }];
    expect(await physicalFromLogical(WS, '', 'diets')).toBeNull();
  });
});

describe('T·1·0 · la coordenada de un namespace', () => {
  it('`main.default` → el schema `default` del catálogo `main`', async () => {
    conCoordenada();
    expect(await schemaIdFromNamespace(WS, 'main.default')).toBe(SCH_DEFAULT);
  });

  it('un namespace de un solo nivel no es una coordenada', async () => {
    conCoordenada();
    expect(await schemaIdFromNamespace(WS, 'main')).toBeNull();
  });

  it('⭐ los niveles de más van al schema, no al catálogo', async () => {
    conCoordenada();
    await schemaIdFromNamespace(WS, 'main.uno.dos');
    expect(filtros.catalogs?.['eq:name']).toBe('main');
    expect(filtros.schemas?.['eq:name']).toBe('uno.dos');
  });

  it('⛔ un catálogo que no existe es `null`, NO una creación implícita', async () => {
    tablas.catalogs = [];
    expect(await schemaIdFromNamespace(WS, 'inventado.default')).toBeNull();
  });

  it('⭐ el catálogo se busca DENTRO del inquilino', async () => {
    conCoordenada();
    await schemaIdFromNamespace(WS, 'main.default');
    expect(filtros.catalogs?.['eq:workspace_id']).toBe(WS);
  });
});

describe('físico → lógico (los listados)', () => {
  it('⭐ traduce el lote', async () => {
    tablas.datasets = [{ id: DIETS_ID, name: 'diets' }];
    const m = await logicalFromPhysical(WS, [DIETS_FIS]);
    expect(m.get(DIETS_FIS)).toBe('diets');
  });

  it('⚠️ lo que Index NO conoce NO aparece — la deriva se ve, no se esconde', async () => {
    tablas.datasets = [];
    const m = await logicalFromPhysical(WS, [DIETS_FIS]);
    expect(m.size).toBe(0);
  });

  it('los nombres que no son físicos se ignoran sin preguntar a la BD', async () => {
    const m = await logicalFromPhysical(WS, ['no_es_un_ds']);
    expect(m.size).toBe(0);
    expect(filtros).toEqual({});
  });

  it('⛔ si la BD falla LANZA — el listado no se degrada a ids crudos', async () => {
    fallos.datasets = { message: 'timeout' };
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
