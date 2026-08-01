// lib/warehouse/catalog-sql/visibility.test.ts
//
// M5 · N3 · EL GATE — *«un objeto BROWSE-only sale en `SHOW` y NO resuelve en `FROM`»*.
//
// El approach se puso el riesgo por escrito (§6): «ver ≠ leer se queda en dos funciones
// que devuelven lo mismo», con la mitigación «el test exige un caso donde DIFIERAN; si
// no se puede construir, la separación no está hecha». Esto es ese test, y el caso no
// es inventado: son los **14 objetos sin coordenada física** que el censo encontró en
// producción (13 tablas + la única vista, que sí es legible).

import { describe, expect, it } from 'vitest';
import { catalogoDesde, relacionTables, relacionColumns, type ObjetoWarehouse } from './relations';
import { puedeVer, puedeLeer, legibilidad, filtroDeTenencia, COLUMNA_TENENCIA } from './visibility';
import { resolveCatalogRef } from '../query/catalog';
import { buildDuckReadPlan } from '../query/duck-plan';

const obj = (over: Partial<ObjetoWarehouse> & { name: string }): ObjetoWarehouse => ({
  datasetId: `ds-${over.name}`,
  displayName: over.name,
  catalog: 'main', schemaName: 'default', schemaId: 'sch-1',
  qualified: `main.default.${over.name}`, qualifiedDisplay: null,
  tier: null, rowCount: 10, sizeBytes: 100, service: 'upload', owner: 'u1',
  createdAt: '2026-01-01', namespace: 'main.default', workspaceId: 'ws-1',
  isView: false, viewDefinition: null,
  viewBindings: null, viewDialect: null, viewDefaultNamespace: null, viewVersionId: null,
  columns: [{ name: 'id', type: 'bigint' }],
  ...over,
});

const PRINCIPAL = { userId: 'u1', workspaceId: 'ws-1' };

/** El caso REAL: existe en Index, nunca se materializó (herencia del plano PG). */
const sinMaterializar = obj({ name: 'transform_path_1', namespace: null, columns: [] });
const normal = obj({ name: 'ventas' });
/** Una VISTA no tiene coordenada física y SÍ es legible — el error fácil de N3. */
const vista = obj({
  name: 'gold_riesgo', namespace: null, isView: true,
  viewDefinition: 'SELECT * FROM ventas', viewBindings: { ventas: 'ds-ventas' },
});

describe('los dos predicados DIFIEREN sobre un caso real', () => {
  it('un objeto sin materializar se VE', () => {
    expect(puedeVer(sinMaterializar, PRINCIPAL)).toBe(true);
  });

  it('…y NO se puede leer, con motivo', () => {
    const l = puedeLeer(sinMaterializar, PRINCIPAL);
    expect(l.legible).toBe(false);
    expect(l.motivo).toBe('sin-materializar');
    expect(l.explicacion).toMatch(/no tiene datos materializados/);
  });

  it('⭐ una VISTA no necesita coordenada física: es legible', () => {
    // Si `legibilidad` mirara sólo el namespace, se llevaría por delante la única
    // vista del sistema — que fue exactamente el riesgo al medir los 14 objetos.
    expect(legibilidad(vista).legible).toBe(true);
  });

  it('un objeto de otro workspace ni se ve ni se lee', () => {
    const ajeno = obj({ name: 'ajena', workspaceId: 'ws-OTRO' });
    expect(puedeVer(ajeno, PRINCIPAL)).toBe(false);
    expect(puedeLeer(ajeno, PRINCIPAL).legible).toBe(false);
  });
});

describe('BROWSE empujado a la consulta — la MISMA regla, no una segunda', () => {
  // Hay dos formas del predicado porque hay dos sitios donde hace falta: en memoria
  // (`puedeVer`, sobre objetos ya leídos) y dentro de la consulta (`filtroDeTenencia`,
  // donde el conjunto no cabe — un listado paginado con `count: 'exact'`). Dos formas
  // es exactamente como se llega a que una se quede atrás, así que aquí se fija que
  // **seleccionan el mismo conjunto**.
  const objs = [normal, obj({ name: 'ajena', workspaceId: 'ws-OTRO' })];

  /** Lo que haría PostgREST con el par que devuelve `filtroDeTenencia`. */
  const aplicarEq = (filas: ObjetoWarehouse[], [col, val]: [string, string]) =>
    filas.filter((o) => (col === 'workspace_id' ? o.workspaceId : undefined) === val);

  it('el par apunta a la columna que LLEVA la tenencia', () => {
    expect(filtroDeTenencia(PRINCIPAL)).toEqual([COLUMNA_TENENCIA, 'ws-1']);
  });

  it('⭐ empujada y en memoria seleccionan el mismo conjunto', () => {
    const enMemoria = objs.filter((o) => puedeVer(o, PRINCIPAL)).map((o) => o.name);
    const empujada = aplicarEq(objs, filtroDeTenencia(PRINCIPAL)).map((o) => o.name);
    expect(empujada).toEqual(enMemoria);
    expect(empujada).toEqual(['ventas']);
  });
});

describe('⭐ EL GATE · BROWSE-only: sale en SHOW, no resuelve en FROM', () => {
  const objs = [normal, sinMaterializar, vista];

  it('① SHOW TABLES lo ENSEÑA — descubrir tiene valor sin el dato', () => {
    expect(relacionTables(objs).map((o) => o.name)).toContain('transform_path_1');
  });

  it('② information_schema no lo esconde (no tiene columnas, y eso es cierto)', () => {
    const tablas = new Set(relacionColumns(objs).map((f) => f.table_name));
    expect(tablas.has('transform_path_1')).toBe(false); // sin columnas que listar
    expect(tablas.has('ventas')).toBe(true);
  });

  it('③ el catálogo lo REGISTRA, marcado — no lo esconde', () => {
    // Esconderlo daría «no existe», que es falso y peor mensaje.
    const cat = catalogoDesde(objs);
    const e = resolveCatalogRef(cat, 'transform_path_1');
    expect(e).not.toBeNull();
    expect(e!.legible).toBe(false);
    expect(e!.motivoNoLegible).toMatch(/no tiene datos materializados/);
  });

  it('④ …y el PLAN DE LECTURA lo rechaza con su motivo, no con una FQN inventada', () => {
    const cat = catalogoDesde(objs);
    const r = buildDuckReadPlan('SELECT count(*) FROM transform_path_1', cat as any);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.unreadableToken).toBe('transform_path_1');
    expect(r.missingToken).toBeUndefined();       // NO es «no existe»
    expect(r.error).toMatch(/no tiene datos materializados/);
  });

  it('⑤ lo legible sigue funcionando (el gate no es «rechazar todo»)', () => {
    const cat = catalogoDesde(objs);
    const r = buildDuckReadPlan('SELECT count(*) FROM ventas', cat as any);
    expect(r.ok).toBe(true);
  });

  it('⑥ una vista SOBRE algo no legible dice la verdad, no «vista rota»', () => {
    const vistaMala = obj({
      name: 'v_mala', namespace: null, isView: true,
      viewDefinition: 'SELECT * FROM transform_path_1',
      viewBindings: { transform_path_1: 'ds-transform_path_1' },
    });
    const cat = catalogoDesde([sinMaterializar, vistaMala]);
    const r = buildDuckReadPlan('SELECT * FROM v_mala', cat as any);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    // El motivo viene de DENTRO del cuerpo y no se degrada al llegar arriba: mandar
    // al usuario a arreglar la vista sería mandarlo a arreglar lo que no es.
    expect(r.unreadableToken).toBe('transform_path_1');
    expect(r.error).toMatch(/no tiene datos materializados/);
  });
});
