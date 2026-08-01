// @vitest-environment node
//
// EL TERCER CAMINO A LA METADATA — el listado del árbol del Warehouse, acotado.
//
// M5 midió (approach §2.5) que `GET /api/datasets` construía la consulta sin ningún
// filtro de tenencia, con `requirePermission('write')` como único guard — un guard que
// verifica el ROL dentro del workspace propio y no acota la consulta. Es la lección de
// Trino #14000 que M3 ya cerró en el SQL Editor: *cuando hay varios caminos a la misma
// metadata, uno se queda sin comprobar*.
//
// ⚠️ ESTE TEST EXISTE PORQUE LA MEDICIÓN NO PUEDE VIVIR EN PRODUCCIÓN. Medido el
// 2026-08-01 sobre la BD real: **un solo workspace con datasets** (106 objetos, 1
// creador). O sea, hoy no hay dato ajeno que devolver y el fallo es LATENTE — se activa
// solo el día que un segundo workspace cree su primera tabla, que es exactamente el día
// en que nadie está mirando esto. El segundo workspace se construye aquí.
//
// Y una precisión que cambia lo que este test prueba: la route **no** usa el cliente
// service-role. Importa `supabaseRLS as supabaseAdmin` —un alias con el nombre del
// cliente equivocado— y RLS está activa en `datasets`. Pero la política filtra por
// `workspace_id IN (user_workspace_ids())` = CUALQUIERA de mis workspaces, mientras la
// app quiere el ACTIVO. Por eso el fake de aquí abajo **no simula RLS**: mide lo que la
// route pide, que es la frontera que RLS no da.

import { describe, it, expect, beforeEach, vi } from 'vitest';

// ── El doble de PostgREST ──────────────────────────────────────────────────────
// Filtra de verdad sobre unas filas fijas. Es la diferencia entre comprobar que la
// route LLAMA a `.eq('workspace_id', …)` y comprobar que el dato ajeno NO SALE: lo
// primero se puede satisfacer con un filtro sobre la columna equivocada.

const MIO = 'ws-mio';

// `vi.hoisted` porque las factorías de `vi.mock` se izan por encima de todo el módulo:
// el doble tiene que existir ANTES que ellas o la referencia llega sin inicializar.
const H = vi.hoisted(() => {
  interface FilaDataset {
    id: string;
    name: string;
    workspace_id: string;
    file_id: string | null;
    service: string;
    sync_schedule: unknown;
    schemas: unknown;
  }

  const MIO = 'ws-mio';
  const AJENO = 'ws-ajeno';

  const FILAS: FilaDataset[] = [
    { id: 'ds-mia-1', name: 'ventas', workspace_id: MIO, file_id: 'f-1', service: 'upload', sync_schedule: null, schemas: null },
    { id: 'ds-mia-2', name: 'clientes', workspace_id: MIO, file_id: 'f-2', service: 'upload', sync_schedule: null, schemas: null },
    // El objeto del segundo workspace, con `file_id` propio para poder atacar también
    // la rama `?fileId=`.
    { id: 'ds-ajena', name: 'nomina_ajena', workspace_id: AJENO, file_id: 'f-9', service: 'upload', sync_schedule: null, schemas: null },
  ];

  /** Los `.eq(...)` que la consulta acumuló, para afirmar QUÉ columna filtró. */
  const eqsVistos: Array<[string, string]> = [];

  function fakeBuilder(tabla: string) {
    let filas: FilaDataset[] = tabla === 'datasets' ? [...FILAS] : [];
    let contarExacto = false;

    const b = {
      select(_cols?: string, opts?: { count?: string }) {
        contarExacto = opts?.count === 'exact';
        return b;
      },
      eq(col: string, val: string) {
        eqsVistos.push([col, val]);
        filas = filas.filter((f) => (f as unknown as Record<string, unknown>)[col] === val);
        return b;
      },
      // El `.or(KEEP_NON_INTERMEDIATE_DATASETS_OR)` de la route es ortogonal a la
      // tenencia y las filas de aquí son todas deliberadas (`service: 'upload'`), así
      // que se registra y no se aplica. Si algún día filtrara, el test seguiría siendo
      // válido: sólo puede QUITAR filas, nunca añadir la ajena.
      or() { return b; },
      order() { return b; },
      limit() { return b; },
      range(desde: number, hasta: number) {
        return Promise.resolve({
          data: filas.slice(desde, hasta + 1),
          error: null,
          count: contarExacto ? filas.length : null,
        });
      },
      single() {
        return Promise.resolve(
          filas.length === 1
            ? { data: filas[0], error: null }
            : { data: null, error: { message: 'no rows' } },
        );
      },
    };
    return b;
  }

  return { fakeDb: { from: (tabla: string) => fakeBuilder(tabla) }, eqsVistos };
});

vi.mock('@/lib/db/supabase-rls', () => ({
  supabaseRLS: H.fakeDb,
  withRLSContext: <T,>(fn: () => Promise<T>) => fn(),
}));

vi.mock('@/lib/graphs/auth', () => ({ requirePermission: vi.fn() }));

// El resto de dependencias de la route sólo tienen que existir: ninguna rama de este
// test las alcanza (no se piden filas, ni se crea, ni se borra).
vi.mock('@/lib/datasets/delete-dataset', () => ({
  deleteDatasetCascade: vi.fn(),
  DatasetNotFoundError: class extends Error {},
}));
vi.mock('@/lib/lakehouse/read-router', () => ({ resolveDatasetRowSource: vi.fn() }));
vi.mock('@/lib/compute/junction', () => ({ loadItemForConsumption: vi.fn() }));
vi.mock('@/lib/datasets/file-manifest', () => ({ pageManifest: vi.fn() }));
vi.mock('@/lib/pipelines/runtime', () => ({ getRuntimePool: vi.fn() }));
vi.mock('@/lib/workers/pipelines/dataset-output-materialiser', () => ({
  createDatasetArtifact: vi.fn(),
}));

import { NextRequest } from 'next/server';
import { GET } from './route';
import { requirePermission } from '@/lib/graphs/auth';
import { COLUMNA_TENENCIA } from '@/lib/warehouse/catalog-sql/visibility';

function pedir(qs = '') {
  return GET(new NextRequest(`http://localhost/api/datasets${qs}`));
}

beforeEach(() => {
  H.eqsVistos.length = 0;
  vi.mocked(requirePermission).mockReset().mockResolvedValue({
    ok: true,
    userId: 'u-1',
    workspaceId: MIO,
    clerkOrgId: 'org_1',
    role: 'owner',
    authType: 'clerk',
    apiKeyId: null,
  } as never);
});

describe('⭐ GET /api/datasets — un dataset de otro workspace no sale', () => {
  it('el LISTADO devuelve sólo el workspace activo', async () => {
    const res = await pedir();
    expect(res.status).toBe(200);
    const body = await res.json();

    const ids = body.datasets.map((d: { id: string }) => d.id);
    expect(ids).toEqual(['ds-mia-1', 'ds-mia-2']);
    expect(ids).not.toContain('ds-ajena');
  });

  it('…y el `totalCount` también — el filtro va DENTRO de la consulta', async () => {
    // Si el filtro se aplicara sobre el resultado, el `count: 'exact'` seguiría
    // contando las 3 filas y la paginación tendría huecos. Éste es el aserto que
    // distingue «filtrado» de «filtrado en el sitio correcto».
    const body = await (await pedir()).json();
    expect(body.totalCount).toBe(2);
    expect(body.count).toBe(2);
    expect(body.hasMore).toBe(false);
  });

  it('filtra por la columna de TENENCIA, no por otra que se le parezca', async () => {
    await pedir();
    expect(H.eqsVistos).toContainEqual([COLUMNA_TENENCIA, MIO]);
  });

  it('la tenencia sobrevive a los filtros opcionales (`?service=`)', async () => {
    // Un filtro de producto no puede ensanchar el conjunto: el modo en que estas
    // regresiones vuelven es una rama nueva que reconstruye la query sin el predicado.
    const body = await (await pedir('?service=upload')).json();
    expect(body.datasets.map((d: { id: string }) => d.id)).not.toContain('ds-ajena');
    expect(H.eqsVistos).toContainEqual([COLUMNA_TENENCIA, MIO]);
  });
});

describe('las otras dos ramas del mismo handler — el id lo elige el cliente', () => {
  it('`?datasetId=` de otro workspace → 404, no el objeto', async () => {
    const res = await pedir('?datasetId=ds-ajena');
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe('Dataset not found');
  });

  it('`?datasetId=` propio sigue resolviendo (el filtro no es «rechazar todo»)', async () => {
    const res = await pedir('?datasetId=ds-mia-1');
    expect(res.status).toBe(200);
    expect((await res.json()).dataset.id).toBe('ds-mia-1');
  });

  it('`?fileId=` de otro workspace → 404', async () => {
    const res = await pedir('?fileId=f-9');
    expect(res.status).toBe(404);
  });

  it('`?fileId=` propio sigue resolviendo', async () => {
    const res = await pedir('?fileId=f-1');
    expect(res.status).toBe(200);
    expect((await res.json()).dataset.id).toBe('ds-mia-1');
  });
});
