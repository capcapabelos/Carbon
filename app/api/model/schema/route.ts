// app/api/model/schema/route.ts — v5.0 (workspace migration)
/**
 * Dataset Schema API — v5
 *
 * GET /api/model/schema?datasetId=xxx
 *
 * Returns column names, inferred types, and sample values by sampling the
 * dataset's rows. Handles multiple ID resolution strategies:
 *
 *   A) datasetId is a datasets.id              → direct lookup
 *   B) datasetId is a project_files.id         → resolve via metadata/name
 *   C) datasetId matches datasets.file_id      → external file reference
 *   D) datasetId matches datasets.credential_id → credential-based lookup
 *
 * v5.0: Clerk Organizations + RLS (Phase 1.3)
 *   - Replaces `?userId=` with `requirePermission('view')` driven by the
 *     Clerk session JWT.
 *   - Tenant-scoped lookups on `datasets` and `project_files` run through
 *     `supabaseRLS`; Postgres RLS filters by workspace membership.
 *   - Rows are sampled/counted/previewed through the Data Space facade
 *     (loadItemForConsumption) — Iceberg or PG fallback, unified — after the
 *     parent dataset was authorized via RLS. Count comes from the descriptor
 *     (datasets.row_count), so it stays correct for an iceberg_native dataset
 *     whose dataset_rows is drained (closes the "gate inerte").
 *
 * v4 FIXES:
 *   - Removed all references to datasets.source_id (column doesn't exist)
 *   - Strategy B resolves project_file → dataset via name match or metadata
 *   - Added file_id and credential_id lookup strategies
 *   - Cleaner separation of concerns
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { loadItemForConsumption } from '@/lib/lakehouse/item-consumption';
import type { DatasetHandle } from '@/lib/lakehouse/consumption-contract';

// ─────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────

interface DatasetRecord {
  id: string;
  name: string;
  schema: any;
  service: string;
}

interface ColumnResult {
  name: string;
  type: string;
  nullable: boolean;
  sampleValues: any[];
  /** Whether this column is the dataset's primary key, read from
   *  datasets.schema[].isPrimaryKey (the SSOT). Consumers (e.g. the object
   *  type wizard) default the object type's PK to this column. */
  isPrimaryKey?: boolean;
}

// ─────────────────────────────────────────────────────────────────
// GET handler
// ─────────────────────────────────────────────────────────────────

export async function GET(request: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const { searchParams } = new URL(request.url);
  const datasetId = searchParams.get('datasetId');
  const includeRows = searchParams.get('includeRows') === 'true';
  // Camino Z: optional pagination params for the rows preview. Bounded so a
  // misbehaving caller can't accidentally fetch millions of rows in one shot.
  // When omitted, the legacy 500-row safety cap kicks in (back-compat).
  const rawPage = parseInt(searchParams.get('page') || '0', 10);
  const rawPageSize = parseInt(searchParams.get('pageSize') || '0', 10);
  const isPaginated = Number.isFinite(rawPageSize) && rawPageSize > 0;
  const page = Number.isFinite(rawPage) && rawPage >= 0 ? rawPage : 0;
  const pageSize = isPaginated ? Math.min(rawPageSize, 1000) : 0;

  if (!datasetId) {
    return NextResponse.json({ error: 'datasetId required' }, { status: 400 });
  }

  try {
    let dataset: DatasetRecord | null = null;
    let resolvedDatasetId = datasetId;

    // ── Strategy A: Direct lookup by datasets.id ──
    // RLS filters by workspace membership — rows outside the tenant are hidden.
    {
      const { data: ds } = await supabaseRLS
        .from('datasets')
        .select('id, name, schema, service')
        .eq('id', datasetId)
        .maybeSingle();

      if (ds) {
        dataset = ds;
      }
    }

    // ── Strategy B: datasetId is a project_files.id ──
    // project_files.source_id often stores the credential_id, NOT datasets.id
    // So we resolve via dataset name from project_file metadata or name match
    if (!dataset) {
      const { data: pf } = await supabaseRLS
        .from('project_files')
        .select('id, name, source_id, metadata')
        .eq('id', datasetId)
        .maybeSingle();

      if (pf) {
        const meta = pf.metadata as Record<string, any> | null;

        // B1: metadata has an explicit dataset_id
        const embeddedDatasetId = meta?.datasetId || meta?.dataset_id;
        if (embeddedDatasetId) {
          const { data: ds2 } = await supabaseRLS
            .from('datasets')
            .select('id, name, schema, service')
            .eq('id', embeddedDatasetId)
            .maybeSingle();

          if (ds2) {
            dataset = ds2;
            resolvedDatasetId = ds2.id;
          }
        }

        // B2: Match by dataset_name in metadata
        if (!dataset && meta?.dataset_name) {
          const { data: ds3 } = await supabaseRLS
            .from('datasets')
            .select('id, name, schema, service')
            .eq('name', meta.dataset_name)
            .limit(1)
            .maybeSingle();

          if (ds3) {
            dataset = ds3;
            resolvedDatasetId = ds3.id;
          }
        }

        // B3: Match by project_file.name = datasets.name
        if (!dataset) {
          const { data: ds4 } = await supabaseRLS
            .from('datasets')
            .select('id, name, schema, service')
            .eq('name', pf.name)
            .limit(1)
            .maybeSingle();

          if (ds4) {
            dataset = ds4;
            resolvedDatasetId = ds4.id;
          }
        }

        // B4: pf.source_id might be a datasets.id directly (some integrations)
        if (!dataset && pf.source_id) {
          const { data: ds5 } = await supabaseRLS
            .from('datasets')
            .select('id, name, schema, service')
            .eq('id', pf.source_id)
            .maybeSingle();

          if (ds5) {
            dataset = ds5;
            resolvedDatasetId = ds5.id;
          }
        }

        // B5: pf.source_id might be a credential_id → find dataset by credential
        if (!dataset && pf.source_id) {
          const { data: ds6 } = await supabaseRLS
            .from('datasets')
            .select('id, name, schema, service')
            .eq('credential_id', pf.source_id)
            .eq('name', pf.name)
            .limit(1)
            .maybeSingle();

          if (ds6) {
            dataset = ds6;
            resolvedDatasetId = ds6.id;
          }
        }

        // B6: Last resort — use project_file as pseudo-dataset
        if (!dataset) {
          dataset = {
            id: pf.id,
            name: pf.name,
            schema: null,
            service: (meta?.service || 'file') as string,
          };
        }
      }
    }

    // ── Strategy C: datasetId matches datasets.file_id ──
    if (!dataset) {
      const { data: dsByFile } = await supabaseRLS
        .from('datasets')
        .select('id, name, schema, service')
        .eq('file_id', datasetId)
        .limit(1)
        .maybeSingle();

      if (dsByFile) {
        dataset = dsByFile;
        resolvedDatasetId = dsByFile.id;
      }
    }

    // ── Strategy D: datasetId matches datasets.credential_id ──
    if (!dataset) {
      const { data: dsByCred } = await supabaseRLS
        .from('datasets')
        .select('id, name, schema, service')
        .eq('credential_id', datasetId)
        .limit(1)
        .maybeSingle();

      if (dsByCred) {
        dataset = dsByCred;
        resolvedDatasetId = dsByCred.id;
      }
    }

    if (!dataset) {
      return NextResponse.json({ error: 'Dataset not found' }, { status: 404 });
    }

    // ── Read sample rows through the Data Space facade ──
    // The dataset was fetched through RLS, so the caller is authorized to see it.
    // Load the item handle ONCE (sample + count + preview all read through it,
    // Iceberg or PG fallback unified) — this closes the "gate inerte": a dataset
    // flipped to iceberg_native (its dataset_rows drained) now infers its schema
    // + count from the lakehouse instead of returning an empty/zeroed result. A
    // pseudo-dataset (Strategy B6: a project_file with no backing datasets row)
    // has no resolvable item → handle stays null → we fall back to schema
    // metadata exactly as before.
    let handle: DatasetHandle | null = null;
    try {
      handle = await loadItemForConsumption(
        { datasetId: resolvedDatasetId },
        'read',
        { readerId: 'model.schema.infer', workspaceId: null },
        { workspaceId: null },
      );
    } catch {
      handle = null;
    }

    const sampleRows = handle ? await fetchSampleRows(handle) : null;

    if (!sampleRows || sampleRows.length === 0) {
      // Fall back to schema metadata if available
      if (dataset.schema && Array.isArray(dataset.schema)) {
        const columns = dataset.schema.map((cd: any) => ({
          name: cd.name,
          type: cd.type ? normalizeDbType(cd.type) : 'String',
          nullable: true,
          sampleValues: [],
          isPrimaryKey: cd.isPrimaryKey === true,
        }));
        return NextResponse.json({
          columns,
          rowCount: 0,
          datasetName: dataset.name,
          sourceService: dataset.service,
          source: 'schema_metadata',
        });
      }

      return NextResponse.json({
        error: 'No data rows found in dataset',
        datasetName: dataset.name,
      }, { status: 404 });
    }

    // sampleRows is non-null here ⇒ it came from the handle ⇒ handle is non-null.
    return buildResponse(sampleRows, dataset, handle!, includeRows, isPaginated ? { page, pageSize } : null);

  } catch (err: any) {
    console.error('[Schema API] Error:', err);
    return NextResponse.json(
      { error: err.message || 'Failed to fetch schema' },
      { status: 500 },
    );
  }
}

// ─────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────

/**
 * Sample the dataset's current rows through the Data Space facade handle
 * (Iceberg or PG fallback, unified). 25 rows is enough to infer column types +
 * sample values. Returns `{ data }[]` shaped like the old dataset_rows read so
 * the caller (buildResponse) stays unchanged.
 */
async function fetchSampleRows(handle: DatasetHandle): Promise<{ data: any }[] | null> {
  const page = await handle.read({ limit: 25 });
  if (page.rows.length === 0) return null;
  return page.rows.map((r) => ({ data: r }));
}

/**
 * Build the final JSON response from sample rows.
 *
 * `pagination` is optional. When provided, the rows fetch is bounded by
 * page/pageSize and the response includes `totalRows`/`hasMore`/`page`/
 * `pageSize` so callers can render an elegant pagination footer. When
 * omitted, the legacy 500-row safety cap kicks in (back-compat).
 */
async function buildResponse(
  sampleRows: { data: any }[],
  dataset: DatasetRecord,
  handle: DatasetHandle,
  includeRows: boolean = false,
  pagination: { page: number; pageSize: number } | null = null,
) {
  // Collect all keys and their values
  const allKeys = new Set<string>();
  const keyValues: Record<string, any[]> = {};

  for (const row of sampleRows) {
    const data = row.data || {};
    for (const [key, value] of Object.entries(data)) {
      allKeys.add(key);
      if (!keyValues[key]) keyValues[key] = [];
      keyValues[key].push(value);
    }
  }

  // Build column definitions with inferred types
  const columns: ColumnResult[] = Array.from(allKeys).map(key => {
    const values = keyValues[key] || [];
    const nonNull = values.filter(v => v != null);

    let type = inferType(nonNull);
    let isPrimaryKey = false;

    // Override with dataset schema metadata if available (normalized).
    // Also carry the PK flag — datasets.schema[].isPrimaryKey is the SSOT;
    // the object type wizard defaults its PK to this column.
    if (dataset.schema && Array.isArray(dataset.schema)) {
      const colDef = dataset.schema.find((cd: any) => cd.name === key);
      if (colDef?.type) type = normalizeDbType(colDef.type);
      if (colDef?.isPrimaryKey === true) isPrimaryKey = true;
    }

    return {
      name: key,
      type,
      nullable: values.some(v => v == null),
      sampleValues: nonNull.slice(0, 3),
      isPrimaryKey,
    };
  });

  // Sort: identity-like columns first, then alphabetical
  const identityPatterns = ['name', 'title', 'id', 'label', 'subject', 'key'];
  columns.sort((a, b) => {
    const aIsId = identityPatterns.some(p => a.name.toLowerCase().includes(p));
    const bIsId = identityPatterns.some(p => b.name.toLowerCase().includes(p));
    if (aIsId && !bIsId) return -1;
    if (!aIsId && bIsId) return 1;
    return a.name.localeCompare(b.name);
  });

  // Total row count = datasets.row_count, carried on the handle descriptor (the
  // platform-canonical count, maintained by both the PG and native write paths).
  // Reading it from the descriptor — not COUNT(*) over dataset_rows — is what
  // keeps the count correct for an iceberg_native dataset (drained dataset_rows).
  let rowCount = sampleRows.length;
  if (handle.rowCount != null) rowCount = handle.rowCount;

  // ── If includeRows=true, fetch the requested rows for preview ──
  // Two modes:
  //   • Paginated (page + pageSize provided): exact slice of dataset_rows
  //     ordered by row_index — used by the new preview surfaces.
  //   • Legacy (no pagination): up to 500 rows ordered by created_at — kept
  //     for back-compat with older callers that fetch a single batch.
  let rows: Record<string, any>[] | undefined;
  let hasMore = false;
  if (includeRows) {
    if (pagination) {
      const { page, pageSize } = pagination;
      // Fetch pageSize + 1 (positional offset, contract v1.1) to detect hasMore
      // without an extra count query. The facade rows ARE the data objects
      // (identity stripped), so no `.data` unwrap.
      const p = await handle.read({ offset: page * pageSize, limit: pageSize + 1 });
      rows = p.rows.slice(0, pageSize) as Record<string, any>[];
      hasMore = p.rows.length > pageSize;
    } else {
      // Legacy back-compat: up to 500 rows, ordered by row_index (the canonical
      // order) rather than the incidental created_at the old PG path used.
      const p = await handle.read({ limit: 500 });
      if (p.rows.length > 0) {
        rows = p.rows as Record<string, any>[];
        // Don't shadow rowCount here — preserve the real total from the descriptor.
      }
    }
  }

  return NextResponse.json({
    columns,
    // `rowCount` is the TRUE dataset row count from countRes (used to compute
    // total pages on the client). When unpaginated, this is preserved as-is.
    rowCount,
    datasetName: dataset.name,
    sourceService: dataset.service,
    source: 'dataset_rows',
    ...(rows ? { rows } : {}),
    ...(pagination ? {
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalRows: rowCount,
      hasMore,
    } : {}),
  });
}

// ─────────────────────────────────────────────────────────────────
// Type normalization & inference — delegated to global type system
// ─────────────────────────────────────────────────────────────────
import {
  normalizeDbType,
  inferType,
} from '@/lib/types/base-types';
