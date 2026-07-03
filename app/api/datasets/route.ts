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
 *   - Cursor-based pagination for rows (more efficient than OFFSET for deep pages)
 *   - Configurable MAX_PAGE_SIZE via env (default 5000)
 *   - Dataset list pagination with totalCount
 *   - Response includes hasMore flag for incremental loading
 *
 * UNCHANGED:
 *   - All response contracts (backward compatible)
 *   - POST handler
 *   - Auth model (userId from query params)
 *
 * BOTTLENECK RESOLVED:
 *   B72 — pageSize max 500 → max 5000 (configurable), cursor pagination
 *
 * @module app/api/datasets/route
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS as supabaseAdmin, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  findOrphanCandidates,
  enrichDatasetsWithOrphanFlag,
} from '@/lib/datasets/orphan-rebirth';
import {
  deleteDatasetCascade,
  DatasetNotFoundError,
} from '@/lib/datasets/delete-dataset';
import {
  isIntermediateService,
  KEEP_NON_INTERMEDIATE_DATASETS_OR,
} from '@/lib/datasets/intermediate';
import { resolveDatasetRowSource } from '@/lib/lakehouse/read-router';
import { loadItemForConsumption } from '@/lib/lakehouse/item-consumption';
import { RESERVED_ROW_INDEX, RESERVED_ROW_ID, RESERVED_CREATED_AT } from '@/lib/types/iceberg-types';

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

  const sp = request.nextUrl.searchParams;

  const datasetId = sp.get('datasetId');
  const projectId = sp.get('projectId');
  const credentialId = sp.get('credentialId');
  const service = sp.get('service');
  const fileId = sp.get('fileId');
  const scope = sp.get('scope');
  // Canvas source-reuse pickers pass ?includeIntermediates=true to see the
  // utilitarian pipeline-operation outputs the Datasets-tab browse hides.
  const includeIntermediates = sp.get('includeIntermediates') === 'true';

  // ── Scope: orphan_match ──
  // Given a service + a list of table names, returns the orphaned datasets
  // (status='orphaned') for this user that match by NAME alone — credential
  // is intentionally NOT part of the key, because the rebirth scenario is
  // "user reconnected the same source under a fresh credential and is about
  // to push the same table again". The frontend (SyncPanel) uses this to
  // preview which selected tables will be REFRESHED in place rather than
  // duplicated, before the user actually triggers the sync.
  //
  // Returns { matches: [{ name, datasetId, fileId, oldFolderName?, oldProjectName? }] }
  // where oldFolderName / oldProjectName are best-effort hints for the UI.
  if (scope === 'orphan_match') {
    if (!service) {
      return NextResponse.json({ error: 'service required' }, { status: 400 });
    }
    const namesParam = sp.get('names') || '';
    const names = namesParam
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);
    if (names.length === 0) {
      return NextResponse.json({ matches: [] });
    }

    // Detection lives in lib/datasets/orphan-rebirth.ts so the API preview
    // and the worker's findOrCreateDataset path agree pixel-perfectly on
    // what counts as an orphan. The detector accepts both signals
    // (status='orphaned' OR dead credential reference) and returns the
    // freshest candidate per name.
    const orphanMap = await findOrphanCandidates(userId, service, names);
    const orphans = Array.from(orphanMap.values());

    // Best-effort folder + project label enrichment for the UI message.
    // We don't fail the response if these lookups error — the caller can
    // still fall back to a name-only message.
    const fileIds = orphans.map(r => r.file_id).filter(Boolean) as string[];
    const projectIds = Array.from(
      new Set(orphans.map(r => r.project_id).filter(Boolean) as string[]),
    );

    const folderNameMap = new Map<string, string>();
    if (fileIds.length > 0) {
      const { data: pfRows } = await supabaseAdmin
        .from('project_files')
        .select('id, parent_id')
        .in('id', fileIds);
      const parentIds = Array.from(
        new Set((pfRows ?? []).map(p => p.parent_id).filter(Boolean) as string[]),
      );
      if (parentIds.length > 0) {
        const { data: parents } = await supabaseAdmin
          .from('project_files')
          .select('id, name')
          .in('id', parentIds);
        const parentNameById = new Map<string, string>(
          (parents ?? []).map(p => [p.id as string, p.name as string]),
        );
        for (const p of (pfRows ?? [])) {
          if (p.parent_id && parentNameById.has(p.parent_id)) {
            folderNameMap.set(p.id as string, parentNameById.get(p.parent_id) as string);
          }
        }
      }
    }

    const projectNameMap = new Map<string, string>();
    if (projectIds.length > 0) {
      const { data: projs } = await supabaseAdmin
        .from('user_projects')
        .select('id, name')
        .in('id', projectIds);
      for (const p of (projs ?? [])) {
        projectNameMap.set(p.id as string, p.name as string);
      }
    }

    const matches = orphans.map(r => ({
      name: r.name,
      datasetId: r.id,
      fileId: r.file_id,
      oldFolderName: r.file_id ? (folderNameMap.get(r.file_id) ?? null) : null,
      oldProjectName: r.project_id ? (projectNameMap.get(r.project_id) ?? null) : null,
    }));

    return NextResponse.json({ matches });
  }
  const includeRows = sp.get('rows') === 'true';
  const page = parseInt(sp.get('page') || '0', 10);
  const pageSize = Math.min(
    Math.max(1, parseInt(sp.get('pageSize') || String(DEFAULT_PAGE_SIZE), 10)),
    MAX_PAGE_SIZE,
  );

  // Cursor-based pagination: if provided, use afterIndex instead of offset
  const afterIndex = sp.get('afterIndex') ? parseInt(sp.get('afterIndex')!, 10) : null;

  // Server-side row filter — substring match on the JSONB row contents.
  // Pushed down so the user filters the WHOLE dataset, not just the
  // currently-loaded page (which is the trap with client-side filtering).
  // Cost: ILIKE over `data::text` is a sequential scan (no GIN index yet),
  // but completes in 1–3s on 1M rows and is correct — far better than the
  // previous behaviour of silently filtering only the visible 100 rows.
  const filter = (sp.get('filter') || '').trim();

  // ── Single dataset by ID ──
  if (datasetId) {
    const { data: dataset, error } = await supabaseAdmin
      .from('datasets')
      .select('*')
      .eq('id', datasetId)
      
      .single();

    if (error || !dataset) {
      return NextResponse.json({ error: 'Dataset not found' }, { status: 404 });
    }

    // Read-time orphan enrichment — overwrites status='orphaned' when the
    // credential is dead, so the frontend's `=== 'orphaned'` checks light
    // up the OrphanIndicator everywhere without any extra wiring.
    await enrichDatasetsWithOrphanFlag(userId, [dataset]);

    let rows: any[] = [];
    let totalRows = 0;
    let hasMore = false;

    if (includeRows) {
      totalRows = dataset.row_count || 0;

      // Reshapes the facade's flat identity-bearing rows (business columns +
      // reserved __row_index/__row_id/__created_at) back to the browse response
      // shape {row_index, data, created_at}. Also used to shape the seam's Iceberg
      // executor output on the filtered path (there is none today, but the map is
      // source-agnostic).
      type BrowseRow = { row_index: number; data: Record<string, unknown>; created_at: unknown };
      const mapBrowseRow = (r: Record<string, unknown>): BrowseRow => {
        const data: Record<string, unknown> = { ...r };
        const row_index = Number(data[RESERVED_ROW_INDEX]);
        const created_at = data[RESERVED_CREATED_AT] ?? null;
        delete data[RESERVED_ROW_INDEX];
        delete data[RESERVED_ROW_ID];
        delete data[RESERVED_CREATED_AT];
        return { row_index, data, created_at };
      };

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

        if (afterIndex !== null) {
          const { data: rowData, error: rowErr } = await __src.run<FilteredRead>({
            postgres: () => query.gt('row_index', afterIndex).limit(pageSize + 1),
          });
          if (!rowErr && rowData) {
            hasMore = rowData.length > pageSize;
            rows = rowData.slice(0, pageSize);
          }
        } else {
          const { data: rowData, error: rowErr } = await __src.run<FilteredRead>({
            postgres: () => query.range(page * pageSize, (page + 1) * pageSize - 1),
          });
          if (!rowErr) rows = rowData || [];
          // With a filter, totalRows (cached on the dataset) no longer reflects
          // the visible set → "more if we got a full page".
          hasMore = rows.length === pageSize;
        }
      } else {
        // ── Unfiltered browse — enchufe del Data Space vía la facade. UNA sola
        // llamada resuelve identidad + puntero + modo + frescura + fallback PG; el
        // handle.read() sirve Iceberg (tabla nativa / al día) o cae a Postgres, sin
        // que la ruta orqueste el seam a mano. Keyset por __row_index para AMBOS
        // modos (cursor y offset), unificando PG↔Iceberg: el offset se mapea a un
        // keyset desde page*pageSize-1 (exacto con row_index denso; la aproximación
        // ya aceptada del browse cuando hay huecos, antes solo en la ruta Iceberg).
        const handle = await loadItemForConsumption(
          { datasetId },
          'read',
          { readerId: 'datasets.browse', workspaceId },
          { workspaceId },
        );

        if (afterIndex !== null) {
          // Cursor-based — O(1) per page; over-fetch by 1 to detect hasMore.
          const pageResult = await handle.read({
            afterRowIndex: afterIndex,
            limit: pageSize + 1,
            includeIdentity: true,
          });
          const shaped = pageResult.rows.map(mapBrowseRow);
          hasMore = shaped.length > pageSize;
          rows = shaped.slice(0, pageSize);
        } else {
          // Offset-based (first page, or a caller that supplies no cursor).
          const pageResult = await handle.read({
            afterRowIndex: page * pageSize - 1,
            limit: pageSize,
            includeIdentity: true,
          });
          rows = pageResult.rows.map(mapBrowseRow);
          hasMore = rows.length === pageSize && (page + 1) * pageSize < totalRows;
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
      dataset,
      rows: includeRows ? rows : undefined,
      totalRows: includeRows ? totalRows : undefined,
      page: includeRows ? page : undefined,
      pageSize: includeRows ? pageSize : undefined,
      hasMore: includeRows ? hasMore : undefined,
      // Cursor for next page (last row_index in current page)
      nextCursor: includeRows && hasMore && rows.length > 0
        ? rows[rows.length - 1].row_index
        : undefined,
      transactions: txns || [],
    });
  }

  // ── Dataset by file_id ──
  if (fileId) {
    const { data: dataset, error } = await supabaseAdmin
      .from('datasets')
      .select('*')
      .eq('file_id', fileId)
      
      .single();

    if (error || !dataset) {
      return NextResponse.json({ error: 'Dataset not found for file' }, { status: 404 });
    }

    await enrichDatasetsWithOrphanFlag(userId, [dataset]);

    return NextResponse.json({ dataset });
  }

  // ── List datasets (with filters + pagination) ──
  const listLimit = Math.min(
    Math.max(1, parseInt(sp.get('limit') || String(DEFAULT_LIST_LIMIT), 10)),
    MAX_LIST_LIMIT,
  );
  const listOffset = parseInt(sp.get('offset') || '0', 10);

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
      'id, name, display_name, service, status, row_count, column_count, size_bytes, last_sync_at, schema, foreign_keys, created_at, updated_at, file_id, project_id, credential_id, sync_schedule',
      { count: 'exact' },
    )
    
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

  // ── Enrich with sync_active flag + orphan status ──
  // A dataset is sync_active when IT has an active per-dataset schedule.
  // Orphan enrichment is read-time and self-healing — see
  // lib/datasets/orphan-rebirth.ts → enrichDatasetsWithOrphanFlag.
  const datasets = data || [];
  await enrichDatasetsWithOrphanFlag(userId, datasets);

  const enriched = datasets.map((d: any) => {
    const sc = d.sync_schedule;
    const active = sc?.enabled === true && sc?.interval_minutes > 0;
    return { ...d, sync_active: active };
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
    } = body;

    if (!projectId || !name) {
      return NextResponse.json({
        error: 'projectId, name required',
      }, { status: 400 });
    }

    const svc = service || 'manual';

    const { data: file, error: fileErr } = await supabaseAdmin
      .from('project_files')
      .insert({
        project_id: projectId,
        workspace_id: workspaceId,
        created_by: userId,
        parent_id: folderId || null,
        name,
        type: 'dataset',
        source_id: credentialId || '',
        metadata: { service: svc, credential_id: credentialId },
      })
      .select()
      .single();

    if (fileErr) {
      return NextResponse.json({ error: fileErr.message }, { status: 500 });
    }

    const { data: dataset, error: dsErr } = await supabaseAdmin
      .from('datasets')
      .insert({
        workspace_id: workspaceId,
        created_by: userId,
        project_id: projectId,
        file_id: file.id,
        credential_id: credentialId || null,
        service: svc,
        name,
        display_name: displayName || name,
        schema: schema || [],
        column_count: schema?.length || 0,
      })
      .select()
      .single();

    if (dsErr) {
      await supabaseAdmin.from('project_files').delete().eq('id', file.id);
      return NextResponse.json({ error: dsErr.message }, { status: 500 });
    }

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
