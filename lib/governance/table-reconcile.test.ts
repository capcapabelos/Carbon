// lib/governance/table-reconcile.test.ts
//
// ⭐⭐ T·1·a y T·1·b — LAS DOS MITADES QUE LE FALTABAN A W4.
//
// W4 enseñó a la cara a MATERIALIZAR: un `CREATE TABLE` nace primero en Index y
// después en el almacenamiento. Faltaban las dos mitades simétricas, y el canary T·1
// las encontró de golpe:
//
//   ⛔ T·1·a — la compensación sólo cubría el rechazo del `createTable`. Un CTAS
//      atómico son TRES operaciones y el fallo llegó en la tercera, otra petición
//      HTTP: no compensó nada y quedó una fila huérfana.
//   ⛔ T·1·b — `dropTable` se llevaba la tabla y dejaba la fila, así que el `CREATE`
//      siguiente chocaba con un fantasma. Una deriva que el motor CREA y no puede
//      DESHACER, y que además bloquea el reintento.
//
// Lo que se fija aquí es el criterio, que es donde estas cosas se rompen: **no se
// borra por sospecha**. La compensación actúa sobre un «no existe» que dijo el
// catálogo, no sobre un `!res.ok`; y la reconciliación del DROP, sólo sobre un DROP
// que el catálogo aceptó.

import { describe, it, expect, beforeEach, vi } from 'vitest';

interface Borrado { tabla: string; filtros: Record<string, unknown> }

/** Lo que la BD «tiene» y lo que se le pidió borrar. */
let dataset: Record<string, unknown> | null = null;
let borrados: Borrado[] = [];
let falloDelete: { message: string } | null = null;

vi.mock('@/lib/db/client', () => {
  const builder = (tabla: string) => {
    const b: Record<string, unknown> = {};
    const filtros: Record<string, unknown> = {};
    b.select = () => b;
    b.eq = (col: string, val: unknown) => { filtros[col] = val; return b; };
    b.delete = () => { borrados.push({ tabla, filtros }); return b; };
    b.maybeSingle = async () => ({ data: dataset, error: null });
    b.then = (resolve: (v: unknown) => unknown) =>
      Promise.resolve({ data: null, error: falloDelete }).then(resolve);
    return b;
  };
  const client = { from: (t: string) => builder(t) };
  return { default: client, supabaseAdmin: client };
});

const { compensateIfPhantom, reconcileDropInIndex } = await import('./table-materialise');

const DS = '6bfc4167-19ac-413f-92fb-a7219f4ab206';

beforeEach(() => {
  dataset = null;
  borrados = [];
  falloDelete = null;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('T·1·a · compensar un fallo POSTERIOR al materialise', () => {
  it('⭐ el catálogo dice que no existe ⇒ la fila se retira', async () => {
    expect(await compensateIfPhantom(DS, false)).toBe(true);
    expect(borrados).toHaveLength(1);
    expect(borrados[0]!.tabla).toBe('datasets');
    expect(borrados[0]!.filtros.id).toBe(DS);
  });

  it('⛔⛔ el catálogo dice que SÍ existe ⇒ NO se toca nada', async () => {
    // Éste es el test que importa. Un `!res.ok` puede ser un conflicto de
    // requisitos, un permiso o un corte de red; borrar la fila ante cualquiera de
    // ellos convertiría un fallo transitorio en pérdida de gobierno sobre una tabla
    // que sigue ahí — el fantasma al revés, y peor.
    expect(await compensateIfPhantom(DS, true)).toBe(false);
    expect(borrados).toEqual([]);
  });

  it('⭐ sólo retira lo que nació por este camino (`service`)', async () => {
    // Un error de programación en el llamante no puede convertir esto en un borrado
    // de datasets ajenos: la tabla de una ingesta tiene su propio reconciliador.
    await compensateIfPhantom(DS, false);
    expect(borrados[0]!.filtros.service).toBe('sql_editor.create_table');
  });

  it('⚠️ si el borrado falla, lo DICE y devuelve false', async () => {
    falloDelete = { message: 'deadlock detected' };
    expect(await compensateIfPhantom(DS, false)).toBe(false);
    // Una fila fantasma que nadie sabe que existe es peor que una apuntada.
    expect(console.error).toHaveBeenCalled();
  });
});

describe('T·1·b · soltar la tabla la suelta de Index', () => {
  it('⭐ retira la fila para que el `CREATE` siguiente no choque con un fantasma', async () => {
    dataset = { id: DS, file_id: null, name: 'ventas' };
    expect(await reconcileDropInIndex(DS)).toBe(true);
    expect(borrados.filter((b) => b.tabla === 'datasets')).toHaveLength(1);
  });

  it('⭐ y el puntero del plano de Files se va con ella', async () => {
    dataset = { id: DS, file_id: 'file-1', name: 'ventas' };
    await reconcileDropInIndex(DS);
    const pf = borrados.find((b) => b.tabla === 'project_files');
    expect(pf?.filtros.id).toBe('file-1');
  });

  it('sin puntero no se inventa un borrado en Files', async () => {
    dataset = { id: DS, file_id: null, name: 'ventas' };
    await reconcileDropInIndex(DS);
    expect(borrados.some((b) => b.tabla === 'project_files')).toBe(false);
  });

  it('⚠️ un DROP sobre una tabla que Index no conoce no es un fallo: no hay nada que reconciliar', async () => {
    // Es la otra cara de la deriva —tabla física sin fila— y ya está medida. Tratarla
    // como error mandaría a arreglar el DROP, que fue bien.
    dataset = null;
    expect(await reconcileDropInIndex(DS)).toBe(false);
    expect(borrados).toEqual([]);
  });

  it('⛔ NO se acota por `service`: el usuario soltó la tabla, dé igual quién la creó', async () => {
    // A diferencia de la compensación, aquí el borrado es lo que el usuario PIDIÓ.
    // Acotarlo dejaría en pie la fila de cualquier tabla que no naciera por SQL.
    dataset = { id: DS, file_id: null, name: 'de_una_ingesta' };
    await reconcileDropInIndex(DS);
    expect(borrados[0]!.filtros.service).toBeUndefined();
  });

  it('⚠️ si el borrado falla, lo DICE y devuelve false', async () => {
    dataset = { id: DS, file_id: null, name: 'ventas' };
    falloDelete = { message: 'foreign key violation' };
    expect(await reconcileDropInIndex(DS)).toBe(false);
    expect(console.error).toHaveBeenCalled();
  });
});
