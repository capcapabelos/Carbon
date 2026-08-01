// lib/warehouse/catalog-sql/relations.test.ts
// ═══════════════════════════════════════════════════════════════════
// M3 · F4 — una lectura, N relaciones derivadas.
//
// El test que da nombre a la fase es `SHOW y FROM no pueden divergir`. No es una
// comprobación de cortesía: había DOS lecturas de `datasets` contestando lo mismo con
// distinto tope (`.limit(500)` vs ninguno) y distinto orden, así que un usuario con más
// de 500 objetos veía en `SHOW TABLES` tablas que `FROM` no resolvía.
//
// Y lo importante del arreglo es que la divergencia ya no es «un caso que probamos»:
// es **imposible por construcción**, porque las dos salen del mismo array. Esto lo
// fija.
//
// Puro: entra un array, salen filas. Sin BD.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import {
  catalogoDesde, relacionTables, relacionViews, relacionSchemata, relacionColumns,
  type ObjetoWarehouse,
} from './relations';
import { resolveCatalogRef } from '../query/catalog';

const obj = (over: Partial<ObjetoWarehouse> & { name: string }): ObjetoWarehouse => ({
  datasetId: `ds-${over.name}`,
  displayName: over.name,
  catalog: 'main',
  schemaName: 'default',
  schemaId: 'sch-1',
  qualified: `main.default.${over.name}`,
  qualifiedDisplay: null,
  tier: null, rowCount: 10, sizeBytes: 100, service: 'upload', owner: 'u1',
  createdAt: '2026-01-01', namespace: 'main.default', workspaceId: 'ws-1',
  isView: false, viewDefinition: null,
  viewBindings: null, viewDialect: null, viewDefaultNamespace: null, viewVersionId: null,
  columns: [{ name: 'id', type: 'bigint', nullable: false }, { name: 'nombre', type: 'string' }],
  ...over,
});

// ── ⭐ EL GATE DE F4 ──────────────────────────────────────────────────────────

describe('SHOW y FROM no pueden divergir', () => {
  // Más de 500: el número exacto del tope que tenía el catálogo y que la otra lectura
  // no tenía. Con dos consultas, aquí empezaba el desajuste.
  const muchos = Array.from({ length: 600 }, (_, i) => obj({ name: `tabla_${String(i).padStart(3, '0')}` }));

  it('TODA tabla que enseña SHOW resuelve en el catálogo (600 objetos)', () => {
    const catalogo = catalogoDesde(muchos);
    const noResuelven = relacionTables(muchos)
      .map((t) => t.name)
      .filter((n) => !resolveCatalogRef(catalogo, n));
    expect(noResuelven).toEqual([]);
  });

  it('TODA tabla de information_schema.columns resuelve también', () => {
    const catalogo = catalogoDesde(muchos);
    const tablas = new Set(relacionColumns(muchos).map((f) => f.table_name));
    expect([...tablas].filter((n) => !resolveCatalogRef(catalogo, n))).toEqual([]);
  });

  it('y al revés: el catálogo no conoce nada que las relaciones no enseñen', () => {
    const relacionadas = new Set([...relacionTables(muchos), ...relacionViews(muchos)].map((o) => o.name.toLowerCase()));
    const catalogo = catalogoDesde(muchos);
    // Las claves del catálogo son nombre · display_name · cualificado: toda clave debe
    // apuntar a un objeto que las relaciones enseñan.
    for (const entrada of catalogo.values()) {
      expect(relacionadas.has(entrada.name.toLowerCase())).toBe(true);
    }
  });
});

// ── Las relaciones ───────────────────────────────────────────────────────────

describe('relaciones derivadas', () => {
  const objs = [
    obj({ name: 'ventas' }),
    obj({ name: 'clientes', schemaName: 'test' }),
    obj({ name: 'mi_vista', isView: true, viewDefinition: 'SELECT 1' }),
  ];

  it('una VISTA no es una tabla, y viceversa', () => {
    expect(relacionTables(objs).map((o) => o.name)).toEqual(['clientes', 'ventas']);
    expect(relacionViews(objs).map((o) => o.name)).toEqual(['mi_vista']);
  });

  it('las tablas salen ordenadas por nombre (el orden de la lectura es por updated_at)', () => {
    const desordenados = [obj({ name: 'zeta' }), obj({ name: 'alfa' }), obj({ name: 'mu' })];
    expect(relacionTables(desordenados).map((o) => o.name)).toEqual(['alfa', 'mu', 'zeta']);
  });

  it('schemata cuenta los objetos por coordenada', () => {
    expect(relacionSchemata(objs)).toEqual([
      { catalog: 'main', schema: 'default', num_tables: 2 },
      { catalog: 'main', schema: 'test', num_tables: 1 },
    ]);
  });

  it('columns produce una fila por columna, con el contrato declarado', () => {
    const filas = relacionColumns([obj({ name: 'ventas' })]);
    expect(filas).toHaveLength(2);
    expect(filas[0]).toEqual({
      table_catalog: 'main', table_schema: 'default', table_name: 'ventas',
      column_name: 'id', data_type: 'BIGINT', ordinal_position: 1, is_nullable: 'NO',
      column_default: null,
      // ⭐ M5·N1 — el invariante CAMBIA, y es el entregable. Antes estos tres salían a
      // `null` aquí porque los rellenaba el llamante preguntándole al MOTOR (65,7 s de
      // lock). Ahora precisión y escala se DERIVAN del tipo con la regla de Databricks,
      // y `character_maximum_length` es null POR CONTRATO, no por falta de dato.
      character_maximum_length: null, numeric_precision: 64, numeric_scale: 0,
    });
    expect(filas[1].is_nullable).toBe('YES');           // sin `nullable` ⇒ YES
  });

  it('el vocabulario publicado es el CANÓNICO, no el del sistema origen', () => {
    // Las tres discrepancias que midió el diferencial contra el lago (§2.3 del
    // approach): tres nombres distintos para la misma columna física.
    const filas = relacionColumns([obj({
      name: 't',
      columns: [
        { name: 'a', type: 'character varying' },
        { name: 'b', type: 'text' },
        { name: 'c', type: 'String' },
        { name: 'd', type: 'numeric' },
      ],
    })]);
    expect(filas.map((f) => f.data_type)).toEqual(['STRING', 'STRING', 'STRING', 'DECIMAL']);
    // `decimal(38,9)` es lo que el writer escribe SIEMPRE: la precisión publicada es
    // la de la tabla real, no una suposición.
    expect(filas[3]).toMatchObject({ numeric_precision: 38, numeric_scale: 9 });
  });

  it('ninguna relación llama al motor — `columns` es puramente derivada', () => {
    // El gate de N1 en forma de test: si alguien vuelve a meter una llamada de red
    // aquí, `relacionColumns` dejará de ser síncrona y esto no compilará/pasará.
    const r = relacionColumns([obj({ name: 't' })]);
    expect(Array.isArray(r)).toBe(true);
    expect((r as unknown as Promise<unknown>).then).toBeUndefined();
  });
});

// ── El catálogo de resolución ────────────────────────────────────────────────

describe('catalogoDesde', () => {
  it('registra nombre, display_name y nombre cualificado', () => {
    const c = catalogoDesde([obj({
      name: 'ventas', displayName: 'Ventas 2026',
      qualified: 'main.default.ventas', qualifiedDisplay: 'main.default.Ventas 2026',
    })]);
    for (const clave of ['ventas', 'Ventas 2026', 'main.default.ventas', 'main.default.Ventas 2026']) {
      expect(resolveCatalogRef(c, clave)?.id).toBe('ds-ventas');
    }
  });

  it('ante nombres duplicados gana el MÁS RECIENTE (el orden de la lectura es semántico)', () => {
    // `leerWarehouse` devuelve `updated_at DESC`, así que el primero es el reciente.
    const c = catalogoDesde([
      obj({ name: 'ventas', datasetId: 'ds-reciente' }),
      obj({ name: 'ventas', datasetId: 'ds-antiguo' }),
    ]);
    expect(resolveCatalogRef(c, 'ventas')?.id).toBe('ds-reciente');
  });

  it('una vista lleva su cuerpo; una tabla no', () => {
    const c = catalogoDesde([obj({ name: 'v', isView: true, viewDefinition: 'SELECT 1' }), obj({ name: 't' })]);
    expect(resolveCatalogRef(c, 'v')?.viewSql).toBe('SELECT 1');
    expect(resolveCatalogRef(c, 't')?.viewSql).toBeUndefined();
  });

  it('resuelve una FQN estilo Databricks por su último segmento', () => {
    const c = catalogoDesde([obj({ name: 'ventas' })]);
    expect(resolveCatalogRef(c, 'workspace.public.ventas')?.id).toBe('ds-ventas');
  });
});
