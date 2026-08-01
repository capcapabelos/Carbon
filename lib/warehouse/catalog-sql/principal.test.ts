// lib/warehouse/catalog-sql/principal.test.ts
//
// M5 · N2 · EL SUJETO — el test que el gate de M5 exige: *«el filtrado por privilegios
// tiene test»*, y con **dos principales de verdad conocida**.
//
// No se prueba «la función llama a `.eq()`»: eso sería testear la implementación. Se
// prueba lo que decide: **A no ve lo de B**, en las CUATRO superficies que contestan
// desde la misma lectura (SHOW, DESCRIBE/SHOW COLUMNS, information_schema, y la
// resolución de `FROM`). Si un día alguna deja de derivar de `leerWarehouse`, aquí se
// nota.
//
// La BD se sustituye por un doble que aplica el MISMO predicado que Postgres aplicaría
// (`workspace_id = ?`), así que lo que se fija es el contrato de la consulta, no el
// cliente de Supabase.

import { describe, expect, it, vi, beforeEach } from 'vitest';

// ── El doble de Index ────────────────────────────────────────────────────────
// Dos workspaces, dos usuarios, y un objeto con el MISMO nombre en cada uno: es el
// caso que distingue «filtra» de «no filtra pero casi nunca se nota».
const FILAS = [
  { id: 'ds-a1', name: 'ventas', display_name: 'ventas', schema: [{ name: 'id', type: 'bigint' }],
    schema_id: 'sch-a', tier: null, row_count: 10, size_bytes: 1, service: 'upload',
    created_by: 'user_A', created_at: '2026-01-01', iceberg_namespace: 'main.default',
    workspace_id: 'ws-A', view_definition: null, view_bindings: null, view_dialect: null,
    view_default_namespace: null, view_version_id: null, schemas: { name: 'default', catalogs: { name: 'main' } } },
  { id: 'ds-a2', name: 'secreto_de_A', display_name: 'secreto_de_A', schema: [{ name: 'x', type: 'string' }],
    schema_id: 'sch-a', tier: null, row_count: 5, size_bytes: 1, service: 'upload',
    created_by: 'user_A', created_at: '2026-01-01', iceberg_namespace: 'main.default',
    workspace_id: 'ws-A', view_definition: null, view_bindings: null, view_dialect: null,
    view_default_namespace: null, view_version_id: null, schemas: { name: 'default', catalogs: { name: 'main' } } },
  { id: 'ds-b1', name: 'ventas', display_name: 'ventas', schema: [{ name: 'id', type: 'bigint' }],
    schema_id: 'sch-b', tier: null, row_count: 99, size_bytes: 1, service: 'upload',
    created_by: 'user_B', created_at: '2026-01-01', iceberg_namespace: 'main.default',
    workspace_id: 'ws-B', view_definition: null, view_bindings: null, view_dialect: null,
    view_default_namespace: null, view_version_id: null, schemas: { name: 'default', catalogs: { name: 'main' } } },
  // ⭐ El caso que importa: en el workspace de A, pero creado por OTRA persona.
  // Con el filtro viejo (`created_by`) era invisible para A; con el nuevo, lo ve.
  { id: 'ds-a3', name: 'de_un_companero', display_name: 'de_un_companero', schema: [{ name: 'y', type: 'string' }],
    schema_id: 'sch-a', tier: null, row_count: 7, size_bytes: 1, service: 'upload',
    created_by: 'user_C', created_at: '2026-01-01', iceberg_namespace: 'main.default',
    workspace_id: 'ws-A', view_definition: null, view_bindings: null, view_dialect: null,
    view_default_namespace: null, view_version_id: null, schemas: { name: 'default', catalogs: { name: 'main' } } },
];

/** Registra qué columna y qué valor se usaron para filtrar — el gate mira esto. */
const filtro = { columna: '', valor: '' };

vi.mock('@/lib/db/client', () => {
  const builder = () => {
    const q: any = {
      select: () => q,
      eq: (col: string, val: string) => { filtro.columna = col; filtro.valor = val; return q; },
      order: () => q,
      limit: () => Promise.resolve({
        // El doble aplica el MISMO predicado que aplicaría Postgres.
        data: FILAS.filter((f: any) => f[filtro.columna] === filtro.valor),
        error: null,
      }),
    };
    return q;
  };
  return { default: { from: builder } };
});

import { leerWarehouse, catalogoDesde, relacionTables, relacionColumns } from './relations';
import { resolveCatalogRef } from '../query/catalog';

const A = { userId: 'user_A', workspaceId: 'ws-A' };
const B = { userId: 'user_B', workspaceId: 'ws-B' };

beforeEach(() => { filtro.columna = ''; filtro.valor = ''; });

describe('N2 · la tenencia es el WORKSPACE', () => {
  it('la lectura filtra por workspace_id, no por created_by', async () => {
    await leerWarehouse(A);
    expect(filtro).toEqual({ columna: 'workspace_id', valor: 'ws-A' });
  });

  it('A ve los objetos de su workspace AUNQUE los haya creado otra persona', async () => {
    const objs = await leerWarehouse(A);
    expect(objs.map((o) => o.name).sort()).toEqual(['de_un_companero', 'secreto_de_A', 'ventas']);
    // Y es el cambio de comportamiento que N2 introduce, dicho explícitamente:
    expect(objs.find((o) => o.name === 'de_un_companero')?.owner).toBe('user_C');
  });
});

describe('N2 · el gate — B no ve NADA de A, en las cuatro superficies', () => {
  it('① SHOW TABLES', async () => {
    const objs = await leerWarehouse(B);
    expect(relacionTables(objs).map((o) => o.name)).toEqual(['ventas']);
    expect(relacionTables(objs).some((o) => o.name === 'secreto_de_A')).toBe(false);
  });

  it('② information_schema.columns', async () => {
    const objs = await leerWarehouse(B);
    const tablas = new Set(relacionColumns(objs).map((f) => f.table_name));
    expect([...tablas]).toEqual(['ventas']);
  });

  it('③ la resolución de FROM', async () => {
    const cat = catalogoDesde(await leerWarehouse(B));
    expect(resolveCatalogRef(cat, 'secreto_de_A')).toBeNull();
    expect(resolveCatalogRef(cat, 'de_un_companero')).toBeNull();
  });

  it('④ y el `ventas` que resuelve B es el SUYO, no el de A', async () => {
    // El caso que un test de «no ve lo ajeno» no coge: los dos existen y se llaman
    // igual. Si el filtro no estuviera, B resolvería `ventas` al objeto de A (o al
    // que se hubiera actualizado más tarde) y leería datos de otro tenant sin error.
    const cat = catalogoDesde(await leerWarehouse(B));
    expect(resolveCatalogRef(cat, 'ventas')?.id).toBe('ds-b1');

    const catA = catalogoDesde(await leerWarehouse(A));
    expect(resolveCatalogRef(catA, 'ventas')?.id).toBe('ds-a1');
  });
});
