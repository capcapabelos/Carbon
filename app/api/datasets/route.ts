// app/api/datasets/route.ts
/**
 * Datasets API v2.0 — Scalable dataset management
 *
 * v2.0 CHANGES (from v1.0):
 * ─────────────────────────────────────────────────────────────────────
 * REMOVED:
 *   - pageSize max 500 hard cap → configurable, default 500, max 5000
 *   - Unbounded dataset list (LIMIT 100) → configurable with pagination
 *
 * ADDED:
 *   - Configurable MAX_PAGE_SIZE via env (default 5000)
 *   - Dataset list pagination with totalCount
 *   - Response includes hasMore flag for incremental loading
 *
 * UNCHANGED:
 *   - POST handler
 *   - Auth model (userId from query params)
 *
 * BOTTLENECK RESOLVED:
 *   B72 — pageSize max 500 → max 5000 (configurable)
 *
 * P·1 (legacy-plane removal) — the `?afterIndex=` / `nextCursor` keyset pair is
 * REMOVED. Row browsing is `?page=` + `?pageSize=`: a window of the result, not a
 * cursor over a `__row_index` the writer had to stamp into the data. See
 * docs/architecture/p1-pagination-of-the-result.md.
 *
 * @module app/api/datasets/route
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS as supabaseAdmin, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  deleteDatasetCascade,
  DatasetNotFoundError,
} from '@/lib/datasets/delete-dataset';
import {
  isIntermediateService,
  KEEP_NON_INTERMEDIATE_DATASETS_OR,
} from '@/lib/datasets/intermediate';
import { resolveDatasetRowSource } from '@/lib/lakehouse/read-router';
import { loadItemForConsumption } from '@/lib/compute/junction';
import { pageManifest } from '@/lib/datasets/file-manifest';
import { datasetCoordinate, qualifiedName } from '@/lib/warehouse/qualified-name';
import { filtroDeTenencia } from '@/lib/warehouse/catalog-sql/visibility';
import type { PrincipalWarehouse } from '@/lib/warehouse/catalog-sql/principal';
import { getRuntimePool } from '@/lib/pipelines/runtime';
import { createDatasetArtifact } from '@/lib/workers/pipelines/dataset-output-materialiser';
import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';

// ============================================================================
// CONFIG
// ============================================================================

/** Default rows per page */
const DEFAULT_PAGE_SIZE = 100;

/** Maximum rows per page — increase for bulk exports */
const MAX_PAGE_SIZE = parseInt(process.env.DATASETS_MAX_PAGE_SIZE || '5000', 10);

/** Default dataset list limit */
const DEFAULT_LIST_LIMIT = 100;

/** Maximum datasets in list response */
const MAX_LIST_LIMIT = 1000;

// ============================================================================
// GET
// ============================================================================

export async function GET(request: NextRequest) {
  return withRLSContext(() => handleGET(request));
}

async function handleGET(request: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  // ── EL TERCER CAMINO A LA METADATA, acotado ────────────────────────────────
  // Este listado es el que M5 midió sin filtro de tenencia (approach §2.5): la
  // lección de Trino #14000 —*cuando hay varios caminos a la misma metadata, uno se
  // queda sin comprobar*—, aquí en la superficie de al lado del SQL Editor.
  //
  // ⚠️ DOS CORRECCIONES a lo que decía el approach, medidas el 2026-08-01 antes de
  // tocar nada:
  //
  //  ① El cliente NO es service-role. La línea de import es `supabaseRLS as
  //     supabaseAdmin` — un ALIAS con el nombre del cliente equivocado. RLS está
  //     ACTIVA en `datasets` (`relrowsecurity = true`) con la política
  //     `datasets_workspace`, así que un caller de Clerk nunca llegó a ver dato
  //     ajeno. El agujero era menos grave de lo escrito; el alias es lo que lo hizo
  //     parecer peor, y es deuda por sí solo.
  //
  //  ② Y aun así esto NO es un no-op, que es lo que se supondría de un filtro
  //     redundante con RLS. La política filtra por `workspace_id IN
  //     (user_workspace_ids())` = **CUALQUIERA de mis workspaces**; la app quiere el
  //     workspace ACTIVO (el que `requirePermission` resuelve del `orgId` de Clerk).
  //     Para un usuario con dos workspaces, el listado mezclaba los dos. El
  //     predicado de abajo es el que fija la frontera que la UI ya presupone.
  //
  // Se consume el predicado EXPORTADO de M5 (`filtroDeTenencia`, la forma empujada de
  // `puedeVer`) y no un `.eq()` local: que la tenencia esté escrita en un solo sitio
  // es la defensa, no acordarse en cada camino. Las TRES ramas de lectura de este
  // handler lo aplican — el listado, `?datasetId=` y `?fileId=`—, porque acotar sólo
  // el listado deja el camino que de verdad se enumera (un id lo elige el cliente).
  //
  // ⚠️ LO QUE ESTO **NO** ARREGLA, y hay que decirlo aquí: un caller con API key
  // (`authType: 'api_key'`) no tiene JWT de Clerk, así que `supabaseRLS` cae a la
  // clave anónima y la política —que es `TO authenticated`— no le concede NADA: hoy
  // recibe una lista VACÍA. Falla cerrado, o sea que no es un agujero, pero es un
  // camino roto. El arreglo diseñado ya existe (`dbForAuth(ctx)` en
  // `lib/db/supabase-rls.ts`) y consiste en darle el cliente service-role — que sólo
  // es seguro PORQUE el filtro de abajo ya está puesto. Es un cambio de
  // comportamiento propio y no se cuela dentro de éste.
  const principal: PrincipalWarehouse = { userId, workspaceId };

  const sp = request.nextUrl.searchParams;

  const datasetId = sp.get('datasetId');
  const projectId = sp.get('projectId');
  const credentialId = sp.get('credentialId');
  const service = sp.get('service');
  const fileId = sp.get('fileId');
  // Lineage source-reuse pickers pass ?includeIntermediates=true to see the
  // utilitarian pipeline-operation outputs the Datasets-tab browse hides.
  const includeIntermediates = sp.get('includeIntermediates') === 'true';

  const includeRows = sp.get('rows') === 'true';
  const page = parseInt(sp.get('page') || '0', 10);
  const pageSize = Math.min(
    Math.max(1, parseInt(sp.get('pageSize') || String(DEFAULT_PAGE_SIZE), 10)),
    MAX_PAGE_SIZE,
  );

  // P·1 · Pagination is `?page=`+`?pageSize=` and nothing else. The `?afterIndex=`
  // keyset cursor is GONE: it addressed a page by the `__row_index` stamped on the
  // row, which is the coupling the legacy-plane removal is retiring. Every surface
  // that used it was keeping a cursor-history array to fake exactly this.

  // Server-side row filter — substring match on the JSONB row contents.
  // Pushed down so the user filters the WHOLE dataset, not just the
  // currently-loaded page (which is the trap with client-side filtering).
  // Cost: ILIKE over `data::text` is a sequential scan (no GIN index yet),
  // but completes in 1–3s on 1M rows and is correct — far better than the
  // previous behaviour of silently filtering only the visible 100 rows.
  const filter = (sp.get('filter') || '').trim();

  // ── Single dataset by ID ──
  if (datasetId) {
    // Join the Warehouse coordinate (`schemas(name, catalogs(name))`) so the
    // response carries the fully-qualified `catalog.schema.table` — the
    // addressing/display layer every building block resolves the datasetId to.
    // El id lo elige el cliente: sin la tenencia acotada, esta rama es la que se
    // enumera. Fuera del workspace activo → 404, no «existe pero no puedes».
    const { data: dataset, error } = await supabaseAdmin
      .from('datasets')
      .select('*, schemas(name, catalogs(name))')
      .eq('id', datasetId)
      .eq(...filtroDeTenencia(principal))
      .single();

    if (error || !dataset) {
      return NextResponse.json({ error: 'Dataset not found' }, { status: 404 });
    }

    // Derive the coordinate via the shared helper, then drop the raw nested
    // relation from the payload so consumers keep seeing the flat dataset shape.
    const coordinate = datasetCoordinate(dataset as any);
    const qName = qualifiedName(dataset as any);
    const { schemas: _whRel, ...datasetFlat } = dataset as any;

    let rows: any[] = [];
    let totalRows = 0;
    let hasMore = false;

    if (includeRows) {
      totalRows = dataset.row_count || 0;

      // D-4 - La fila de browse ya no arrastra identidad. `row_index` es ahora la
      // POSICION en la pagina (lo que la rejilla necesita para numerar filas), no un
      // valor estampado en el dato; y `created_at` por fila desaparece: era metadata
      // reservada sin ningun consumidor (la UI muestra el created_at del DATASET y el de
      // las transacciones, no el de cada fila).
      type BrowseRow = { row_index: number; data: Record<string, unknown> };
      const mapBrowseRow = (r: Record<string, unknown>, i: number): BrowseRow =>
        ({ row_index: page * pageSize + i, data: r });

      if (filter) {
        // ── Filtered browse — a full-row substring over the JSONB (data::text
        // ILIKE). This is a Postgres-only capability with NO lakehouse equivalent
        // (the facade / read-client only push structured column predicates, never
        // full-row text search), so filtered browse stays on the seam, resolved to
        // Postgres. Sanitise %/_ so user input can't become a wildcard expression.
        const escaped = filter.replace(/[%_]/g, '\\$&');
        const query = supabaseAdmin
          .from('dataset_rows')
          .select('row_index, data, created_at')
          .eq('dataset_id', datasetId)
          .order('row_index', { ascending: true })
          .filter('data::text', 'ilike', `%${escaped}%`);

        // Keep the access routed + flippable through the read seam (no iceberg
        // executor → always PG, correct here since Iceberg can't serve the
        // substring; also keeps this file seam-aware for the CI ratchet).
        const __src = await resolveDatasetRowSource('datasets.browse', datasetId, { workspaceId });
        type FilteredRead = { data: BrowseRow[] | null; error: { message: string } | null };

        const { data: rowData, error: rowErr } = await __src.run<FilteredRead>({
          postgres: () => query.range(page * pageSize, (page + 1) * pageSize - 1),
        });
        if (!rowErr) rows = rowData || [];
        // With a filter, totalRows (cached on the dataset) no longer reflects
        // the visible set → "more if we got a full page".
        hasMore = rows.length === pageSize;
      } else {
        // ── Unfiltered browse — enchufe del Data Space vía la facade. UNA sola
        // llamada resuelve identidad + puntero + modo + frescura + fallback PG; el
        // handle.read() sirve Iceberg (tabla nativa / al día) o cae a Postgres, sin
        // que la ruta orqueste el seam a mano.
        //
        // P·1 · La página es una VENTANA del resultado: `offset`/`limit`, y el orden
        // lo declara la puerta (PK del descriptor). Antes esta rama traducía
        // `page*pageSize` a un keyset sobre `__row_index` y el comentario admitía que
        // sólo era exacto «con row_index denso» — la aproximación desaparece con el
        // keyset.
        // D-2 - Un dataset FILE-BACKED (media set / unstructured) no tiene filas: tiene
        // un MANIFIESTO de ficheros, que es Index y vive en `dataset_file_manifest`. No
        // se le pregunta a la puerta del data space por filas que no existen.
        if (dataset.content_type === 'file') {
          const entries = await pageManifest(datasetId, page * pageSize, pageSize);
          rows = entries.map((e) => ({ row_index: e.row_index, data: e.data }));
          hasMore = (page + 1) * pageSize < totalRows;
        } else {
          const handle = await loadItemForConsumption(
            { datasetId },
            'read',
            { readerId: 'datasets.browse', workspaceId },
            { workspaceId },
          );

          const pageResult = await handle.read({
            offset: page * pageSize,
            limit: pageSize,
          });
          rows = pageResult.rows.map(mapBrowseRow);
          hasMore = pageResult.nextOffset != null && (page + 1) * pageSize < totalRows;
        }
      }
    }

    // Latest transactions
    const { data: txns } = await supabaseAdmin
      .from('dataset_transactions')
      .select('id, type, status, row_count, created_at, committed_at')
      .eq('dataset_id', datasetId)
      .order('created_at', { ascending: false })
      .limit(5);

    return NextResponse.json({
      dataset: datasetFlat,
      // Warehouse addressing: `catalog.schema.table` + its parts (null when the
      // dataset isn't placed in the catalog hierarchy yet).
      qualifiedName: qName,
      coordinate,
      rows: includeRows ? rows : undefined,
      totalRows: includeRows ? totalRows : undefined,
      page: includeRows ? page : undefined,
      pageSize: includeRows ? pageSize : undefined,
      hasMore: includeRows ? hasMore : undefined,
      transactions: txns || [],
    });
  }

  // ── Dataset by file_id ──
  if (fileId) {
    const { data: dataset, error } = await supabaseAdmin
      .from('datasets')
      .select('*')
      .eq('file_id', fileId)
      .eq(...filtroDeTenencia(principal))
      .single();

    if (error || !dataset) {
      return NextResponse.json({ error: 'Dataset not found for file' }, { status: 404 });
    }

    return NextResponse.json({ dataset });
  }

  // ── List datasets (with filters + pagination) ──
  const listLimit = Math.min(
    Math.max(1, parseInt(sp.get('limit') || String(DEFAULT_LIST_LIMIT), 10)),
    MAX_LIST_LIMIT,
  );
  const listOffset = parseInt(sp.get('offset') || '0', 10);

  // El filtro de tenencia va DENTRO de la consulta, no sobre el resultado: la página
  // y el `count: 'exact'` se calculan en la BD, así que filtrar después daría un
  // `totalCount` del conjunto SIN filtrar y páginas con huecos.
  let query = supabaseAdmin
    .from('datasets')
    .select(
      // `foreign_keys` is the new sync-time FK metadata (added 2026-04-11
      // alongside the graph "Generate from schema" feature). It's the
      // same JSONB shape adapters produce in TableSchema.foreignKeys —
      // [{ name, column, refSchema, refTable, refColumn }] — and is
      // refreshed on every full_sync alongside `schema`. Empty array
      // means either "no FKs found" or "this adapter does not
      // introspect FKs"; consumers should treat both identically.
      // The `schemas(name, catalogs(name))` embed carries the Warehouse
      // coordinate so each row can surface its `catalog.schema.table` (the
      // addressing/display layer). Cheap indexed FK join; stripped from the
      // payload below after `qualifiedName` is derived.
      'id, name, display_name, service, status, row_count, column_count, size_bytes, last_sync_at, schema, foreign_keys, created_at, updated_at, file_id, project_id, credential_id, sync_schedule, schemas(name, catalogs(name))',
      { count: 'exact' },
    )
    .eq(...filtroDeTenencia(principal))
    .order('updated_at', { ascending: false });

  if (projectId) query = query.eq('project_id', projectId);
  if (credentialId) query = query.eq('credential_id', credentialId);
  if (service) query = query.eq('service', service);

  // Hide intermediate (utilitarian pipeline-operation) datasets from the
  // browse — unless explicitly opted in, or the caller asked for an
  // intermediate `service` by name (an explicit, deliberate request).
  // The by-id / by-file_id lookups above are never filtered.
  if (!includeIntermediates && !(service && isIntermediateService(service))) {
    query = query.or(KEEP_NON_INTERMEDIATE_DATASETS_OR);
  }

  const { data, error, count } = await query.range(listOffset, listOffset + listLimit - 1);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // ── Enrich with sync_active flag ──
  // A dataset is sync_active when IT has an active per-dataset schedule.
  const datasets = data || [];

  const enriched = datasets.map((d: any) => {
    const sc = d.sync_schedule;
    const active = sc?.enabled === true && sc?.interval_minutes > 0;
    // Derive the Warehouse coordinate, then drop the nested relation so the
    // row keeps its flat shape (+ qualifiedName, null when unplaced).
    const qName = qualifiedName(d);
    const { schemas: _whRel, ...flat } = d;
    return { ...flat, sync_active: active, qualifiedName: qName };
  });

  return NextResponse.json({
    datasets: enriched,
    count: enriched.length,
    totalCount: count || 0,
    hasMore: (listOffset + listLimit) < (count || 0),
    offset: listOffset,
    limit: listLimit,
  });
}

// ============================================================================
// POST — Create a new dataset (unchanged)
// ============================================================================

export async function POST(request: NextRequest) {
  return withRLSContext(() => handlePOST(request));
}

async function handlePOST(request: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;

    const body = await request.json();
    const {
      projectId, folderId, credentialId, service, name, displayName, schema,
      // Warehouse-native creation: the dataset lives in the Warehouse only
      // (addressed by datasets.schema_id), with NO project_files satellite.
      // `schemaId` is the chosen catalog.schema coordinate; omit → the
      // `datasets_derive_schema` trigger fills main.default.
      schemaId, warehouseNative,
    } = body;

    if (!name) {
      return NextResponse.json({ error: 'name required' }, { status: 400 });
    }

    const svc = service || 'manual';

    // ── Warehouse-native path — no Files satellite; datasets.file_id NULL ──
    if (warehouseNative) {
      // datasets.project_id is a NOT-NULL FK even for warehouse-native artifacts
      // (only the project_files satellite goes away). Use the given projectId, or
      // resolve the workspace's first project (RLS-scoped).
      let resolvedProjectId = projectId as string | null;
      if (!resolvedProjectId) {
        const { data: firstProj } = await supabaseAdmin
          .from('user_projects')
          .select('id')
          .order('created_at', { ascending: true })
          .limit(1)
          .maybeSingle();
        resolvedProjectId = (firstProj?.id as string) || null;
      }
      if (!resolvedProjectId) {
        return NextResponse.json({ error: 'no_project', message: 'No project available to anchor the dataset.' }, { status: 400 });
      }

      // I·2b — el nacimiento Warehouse-native va POR LA PUERTA de Index. Nacía sin
      // satélite y sin carrier: un objeto del Warehouse sin registro de gobernanza.
      let createdId: string;
      try {
        const pool = getRuntimePool();
        const client = await pool.connect();
        try {
          const created = await createDatasetArtifact(client, {
            workspaceId,
            projectId: resolvedProjectId,
            createdBy: userId,
            parentId: null,
            satellite: false,
            name,
            displayName: displayName || name,
            service: svc,
            credentialId: credentialId || null,
            schema: (schema || []) as SchemaColumn[],
            // Coordenada elegida; null → el trigger `datasets_derive_schema`.
            schemaId: schemaId ?? null,
            metadata: { service: svc, origin: 'warehouse_native_create' },
          });
          createdId = created.datasetId;
        } finally {
          client.release();
        }
      } catch (err) {
        return NextResponse.json(
          { error: err instanceof Error ? err.message : String(err) },
          { status: 500 },
        );
      }

      // La respuesta sigue devolviendo la fila entera: la puerta devuelve el id, no
      // la fila, porque su contrato es CREAR — no ser un ORM.
      const { data: dataset } = await supabaseAdmin
        .from('datasets').select().eq('id', createdId).single();
      return NextResponse.json({ dataset, file: null }, { status: 201 });
    }

    // ── Legacy Files path — project_files satellite + datasets.file_id ──
    if (!projectId) {
      return NextResponse.json({ error: 'projectId, name required' }, { status: 400 });
    }

    // I·2b · grupo A — satélite + fila de `datasets` POR LA PUERTA, y con ello
    // dentro de UNA transacción. Antes eran dos round-trips de PostgREST con una
    // compensación a mano (`delete project_files` si el segundo fallaba): el
    // sustituto artesanal de lo que una transacción da gratis. Y sólo cubría el
    // fallo del INSERT, no una caída del proceso entre los dos — que es de donde
    // salen los 3 satélites huérfanos medidos en producción.
    let created: { datasetId: string; fileId: string | null };
    try {
      const pool = getRuntimePool();
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        created = await createDatasetArtifact(client, {
          workspaceId,
          projectId,
          createdBy: userId,
          parentId: folderId || null,
          name,
          displayName: displayName || name,
          service: svc,
          credentialId: credentialId || null,
          satelliteSourceId: credentialId || '',
          schema: (schema || []) as SchemaColumn[],
          metadata: { service: svc, credential_id: credentialId },
        });
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => { /* best-effort */ });
        throw err;
      } finally {
        client.release();
      }
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : String(err) },
        { status: 500 },
      );
    }

    const [{ data: dataset }, { data: file }] = await Promise.all([
      supabaseAdmin.from('datasets').select().eq('id', created.datasetId).single(),
      supabaseAdmin.from('project_files').select().eq('id', created.fileId as string).single(),
    ]);
    return NextResponse.json({ dataset, file }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ============================================================================
// DELETE — Delete a dataset, its rows, linked objects, and project_file
// ============================================================================

export async function DELETE(request: NextRequest) {
  return withRLSContext(() => handleDELETE(request));
}

async function handleDELETE(request: NextRequest) {
  try {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { datasetId } = await request.json();

    if (!datasetId) {
      return NextResponse.json({ error: 'datasetId required' }, { status: 400 });
    }

    const result = await deleteDatasetCascade(supabaseAdmin, datasetId);
    return NextResponse.json({ success: true, archivedObjects: result.archivedObjects });
  } catch (err: any) {
    if (err instanceof DatasetNotFoundError) {
      return NextResponse.json({ error: 'Dataset not found' }, { status: 404 });
    }
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
