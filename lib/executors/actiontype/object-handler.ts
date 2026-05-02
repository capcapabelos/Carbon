// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/object-handler.ts
//
// Internal handler for action types of `kind='object'`. Invoked by
// the wrapper as a short-circuit (after begin/idempotency/denial,
// before the connector validator) — object action types are purely
// ontological mutations against the `objects` table, with no
// external service involved. The standard pipeline (input mapping →
// delegate → output mapping → ot-sync) is bypassed.
//
// Dispatch by `operation`:
//
//                          create | modify | modify_or_create | delete
//   ─────────────────────────────────────────────────────────────────
//   Phase O.1                ✓        ·            ·              ·
//   Phase O.2                ✓        ✓            ·              ·
//   Phase O.3                ✓        ✓            ✓              ·
//   Phase O.4                ✓        ✓            ✓              ✓
//
// Each non-implemented op returns a clean NOT_IMPLEMENTED error so
// the audit row records the gap explicitly instead of corrupting
// data.
//
// All writes go through `supabaseAdmin` (service role) and explicitly
// scope by `workspace_id` — RLS would otherwise need a JWT we don't
// have at this layer.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '@/lib/db/client';
import type { ExecuteRequest, ExecuteResponse } from '../types';
import type { LoadedActionType } from './types';
import { resolveMapping, cryptoRandomUuid, type RowMapping } from './mapping-resolver';

// ── Types ──────────────────────────────────────────────────────────

interface ObjectRow {
  /** column on the OT this row maps to. */
  propertyColumn: string;
  propertyDisplayName?: string;
  propertyDataType?: string;
  isPrimaryKey?: boolean;
  isTitle?: boolean;
  mapping?: RowMapping;
}

interface ObjectConfig {
  /** Persisted by the wizard (configToBody) for create/modify/upsert. */
  rows?: ObjectRow[];
  /** Only set for modify_or_create. 'auto' = system PK; 'user' = mapped PK. */
  pkMode?: 'auto' | 'user';
}

interface HandlerCtx {
  workspaceId: string;
  userId: string;
}

// ── Public entry point ─────────────────────────────────────────────

export async function executeObjectActionType(
  loaded: LoadedActionType,
  request: ExecuteRequest,
  ctx: HandlerCtx,
): Promise<ExecuteResponse> {
  const config = (loaded.config ?? {}) as ObjectConfig;
  const operation = loaded.record.operation;

  // 3-source fallback for targetObjectTypeId. The DB CHECK constraint
  // guarantees the column for kind='object', but mirror the link-handler
  // defense to self-heal against loader projection misses, version
  // snapshot drift, or stale module cache in dev.
  const objectTypeId =
    loaded.record.target_object_type_id ??
    (loaded.record.metadata as any)?.object?.objectTypeId ??
    null;

  if (!objectTypeId) {
    const diag = {
      actionTypeId: loaded.record.id,
      recordCol:    loaded.record.target_object_type_id ?? null,
      metadataKey:  (loaded.record.metadata as any)?.object?.objectTypeId ?? null,
    };
    console.error('[object-handler] MISSING_OBJECT_TYPE', diag);
    return errorResponseWithDiag(
      'Action type has no resolvable target_object_type_id (kind=object). Re-save it from the wizard.',
      'MISSING_OBJECT_TYPE',
      diag,
    );
  }

  try {
    switch (operation) {
      case 'create':
        return await createObject({ ctx, request, loaded, objectTypeId, rows: config.rows ?? [] });
      case 'modify':
        return await modifyObject({ ctx, request, loaded, objectTypeId, rows: config.rows ?? [] });
      case 'modify_or_create':
        return await upsertObject({
          ctx, request, loaded, objectTypeId,
          rows: config.rows ?? [],
          pkMode: config.pkMode ?? 'user',
        });
      case 'delete':
        return await deleteObject({ ctx, request, loaded, objectTypeId });
      default:
        return errorResponse(`Unsupported object operation: ${operation}`, 'BAD_OPERATION');
    }
  } catch (err: any) {
    return errorResponse(err?.message || 'Object execution failed', 'INTERNAL_ERROR');
  }
}

// ════════════════════════════════════════════════════════════════════
//  CREATE
// ════════════════════════════════════════════════════════════════════

interface CreateArgs {
  ctx: HandlerCtx;
  request: ExecuteRequest;
  loaded: LoadedActionType;
  objectTypeId: string;
  rows: ObjectRow[];
}

async function createObject(args: CreateArgs): Promise<ExecuteResponse> {
  const { ctx, request, loaded, objectTypeId, rows } = args;

  // Locate the PK row. The wizard always seeds one with isPrimaryKey=true
  // (see CreateObjectMapping) — but old configs persisted before the flag
  // was added might lack it. Fall back to the OT schema's primary_key
  // column when available so we don't reject otherwise-valid configs.
  const pkRow = rows.find(r => r.isPrimaryKey)
    ?? (loaded.ot?.primaryKeyColumn
      ? rows.find(r => r.propertyColumn === loaded.ot!.primaryKeyColumn)
      : undefined);

  if (!pkRow) {
    const diag = {
      actionTypeId: loaded.record.id,
      otId:         objectTypeId,
      pkColumn:     loaded.ot?.primaryKeyColumn ?? null,
      rowColumns:   rows.map(r => r.propertyColumn),
    };
    console.error('[object-handler] MISSING_PK_ROW (create)', diag);
    return errorResponseWithDiag(
      'Create object config has no primary-key row. Re-author the action type from the wizard.',
      'MISSING_PK_ROW',
      diag,
    );
  }

  // Resolve the PK value via the shared resolver. unique_id → fresh
  // UUID, parameter → request.parameters[key], static → literal, etc.
  const pkValue = resolveMapping(pkRow.mapping, request, ctx.userId);
  const finalPkValue = pkValue ?? cryptoRandomUuid();
  const pkColumn = pkRow.propertyColumn;

  // Title row controls the human-readable `name` column on `objects`.
  // If unmapped, fall back to the PK so the row stays insertable.
  const titleRow = rows.find(r => r.isTitle && !r.isPrimaryKey);
  const titleValue = titleRow ? resolveMapping(titleRow.mapping, request, ctx.userId) : undefined;

  // Build properties from non-PK rows. Skip undefined (user didn't map
  // it / parameter not provided) so we don't accidentally write nulls
  // for unrelated columns.
  const properties: Record<string, any> = { [pkColumn]: finalPkValue };
  let mappedCount = 0;
  let skippedCount = 0;
  for (const row of rows) {
    if (row.isPrimaryKey) continue;
    const value = resolveMapping(row.mapping, request, ctx.userId);
    if (value === undefined) {
      skippedCount++;
      continue;
    }
    properties[row.propertyColumn] = value;
    mappedCount++;
  }

  const name = (typeof titleValue === 'string' && titleValue.length > 0)
    ? titleValue
    : String(finalPkValue);

  // Upsert with the table's natural conflict key. Re-running the same
  // action type with the same PK is therefore idempotent at the DB
  // level, complementing the wrapper's idempotency-envelope replay.
  const { data: row, error } = await supabaseAdmin
    .from('objects')
    .upsert(
      {
        workspace_id:       ctx.workspaceId,
        user_id:            ctx.userId,
        object_type_id:     objectTypeId,
        name:               name,
        primary_key:        String(finalPkValue),
        properties,
        confidence:         1.0,
        status:             'active',
        created_by:         'action-type',
      },
      { onConflict: 'object_type_id,user_id,primary_key' },
    )
    .select('id, primary_key, name')
    .single();

  if (error) {
    return errorResponse(`objects upsert failed: ${error.message}`, 'DB_WRITE_FAILED');
  }

  const warnings = buildSchemaWarnings(rows, loaded.ot);

  return {
    success: true,
    data: [{
      operation: 'create',
      objectId: (row as any).id,
      objectTypeId,
      primaryKey: (row as any).primary_key,
      name: (row as any).name,
      mappedProperties: mappedCount,
      skippedProperties: skippedCount,
    }],
    meta: {
      itemsProduced: 1,
      ...(warnings.length > 0 ? { warnings } : {}),
    },
  };
}

// ════════════════════════════════════════════════════════════════════
//  MODIFY
// ════════════════════════════════════════════════════════════════════

interface ModifyArgs {
  ctx: HandlerCtx;
  request: ExecuteRequest;
  loaded: LoadedActionType;
  objectTypeId: string;
  rows: ObjectRow[];
}

async function modifyObject(args: ModifyArgs): Promise<ExecuteResponse> {
  const { ctx, request, loaded, objectTypeId, rows } = args;

  const pkRow = rows.find(r => r.isPrimaryKey)
    ?? (loaded.ot?.primaryKeyColumn
      ? rows.find(r => r.propertyColumn === loaded.ot!.primaryKeyColumn)
      : undefined);

  if (!pkRow) {
    const diag = {
      actionTypeId: loaded.record.id,
      otId:         objectTypeId,
      pkColumn:     loaded.ot?.primaryKeyColumn ?? null,
      rowColumns:   rows.map(r => r.propertyColumn),
    };
    console.error('[object-handler] MISSING_PK_ROW (modify)', diag);
    return errorResponseWithDiag(
      'Modify object config has no primary-key row. Re-author the action type from the wizard.',
      'MISSING_PK_ROW',
      diag,
    );
  }

  // For modify the PK row is a LOOKUP key, not a value to write. It
  // must resolve to something concrete; `unique_id` (fresh UUID per
  // run) is meaningless here and almost certainly a wizard misuse.
  const pkValue = resolveMapping(pkRow.mapping, request, ctx.userId);
  if (pkValue === undefined || pkValue === null || pkValue === '') {
    const diag = {
      actionTypeId:  loaded.record.id,
      pkRow:         { col: pkRow.propertyColumn, mapping: pkRow.mapping },
      requestParams: Object.keys(request.parameters ?? {}),
    };
    console.error('[object-handler] UNRESOLVED_PK (modify)', diag);
    return errorResponseWithDiag(
      'Could not resolve primary-key value for modify lookup. ' +
      `The PK row is mapped via "${pkRow.mapping?.kind ?? 'unmapped'}" — ` +
      'pass the value via parameters or fix the mapping.',
      'UNRESOLVED_PK',
      diag,
    );
  }

  // Build patch from non-PK rows. `undefined` = caller didn't bind
  // this parameter / row is unmapped → preserve existing value
  // (don't write null and erase data the user didn't intend to clear).
  const patch: Record<string, any> = {};
  let mappedCount  = 0;
  let skippedCount = 0;
  for (const row of rows) {
    if (row.isPrimaryKey) continue;
    const value = resolveMapping(row.mapping, request, ctx.userId);
    if (value === undefined) {
      skippedCount++;
      continue;
    }
    patch[row.propertyColumn] = value;
    mappedCount++;
  }

  // Title row → also reflects on `objects.name` (the human-readable
  // column the UI renders). PK is identity — never re-derive it.
  // Pass NULL to the RPC when no title binding so it keeps existing.
  const titleRow = rows.find(r => r.isTitle && !r.isPrimaryKey);
  const titleValue = titleRow ? resolveMapping(titleRow.mapping, request, ctx.userId) : undefined;
  const nameToWrite =
    typeof titleValue === 'string' && titleValue.length > 0 ? titleValue : null;

  // Atomic merge — single SQL statement, no read-modify-write race.
  // The RPC's WHERE clause matches all rows with this PK in the target
  // OT (workspace-scoped). Returns the post-write rows; length=0 means
  // not found, length>1 surfaces a PK-uniqueness anomaly we log.
  const { data: updatedRows, error: rpcErr } = await supabaseAdmin
    .rpc('fn_object_merge_properties_by_pk', {
      p_workspace_id:   ctx.workspaceId,
      p_object_type_id: objectTypeId,
      p_primary_key:    String(pkValue),
      p_patch:          patch,
      p_name:           nameToWrite,
    });

  if (rpcErr) {
    return errorResponse(
      `objects atomic merge failed: ${rpcErr.message}`,
      'DB_WRITE_FAILED',
    );
  }

  const matchedRows = Array.isArray(updatedRows) ? updatedRows : [];
  if (matchedRows.length === 0) {
    return errorResponse(
      `No object found with primary_key='${pkValue}' for this object type.`,
      'OBJECT_NOT_FOUND',
    );
  }
  if (matchedRows.length > 1) {
    // PK uniqueness anomaly — the upsert conflict key in createObject
    // includes user_id, so two users could in theory have created rows
    // with the same PK. Log so the data team can clean it up.
    console.warn('[object-handler] MULTIPLE_PK_MATCHES (modify)', {
      actionTypeId: loaded.record.id,
      otId:         objectTypeId,
      pk:           pkValue,
      ids:          matchedRows.map((r: any) => r.id),
    });
  }
  const updated = matchedRows[0] as { id: string; primary_key: string; name: string };

  const warnings = buildSchemaWarnings(rows, loaded.ot);

  return {
    success: true,
    data: [{
      operation: 'modify',
      objectId: updated.id,
      objectTypeId,
      primaryKey: updated.primary_key,
      name: updated.name,
      mappedProperties: mappedCount,
      skippedProperties: skippedCount,
    }],
    meta: {
      itemsProduced: 1,
      ...(warnings.length > 0 ? { warnings } : {}),
    },
  };
}

// ════════════════════════════════════════════════════════════════════
//  MODIFY_OR_CREATE (UPSERT)
// ════════════════════════════════════════════════════════════════════
//
// Existence is decided BEFORE deciding which path to run, because the
// two paths have different semantics for the `properties` jsonb:
//   · create: writes properties wholesale (fresh row, no merge needed)
//   · modify: merges patch onto existing.properties (preserve unmapped)
//
// Naively delegating both branches to create would cause data loss:
// the upsert in createObject sets `properties = <mapped only>` and
// would erase any pre-existing column the wizard didn't map.
//
// `pkMode`:
//   · 'auto' — system generates the PK (PK row = unique_id mapping).
//              Every run produces a fresh UUID, so a lookup would
//              never match. Skip the lookup, always create.
//   · 'user' — caller provides the PK (parameter / static / etc.).
//              Resolve, lookup, branch.

interface UpsertArgs {
  ctx: HandlerCtx;
  request: ExecuteRequest;
  loaded: LoadedActionType;
  objectTypeId: string;
  rows: ObjectRow[];
  pkMode: 'auto' | 'user';
}

async function upsertObject(args: UpsertArgs): Promise<ExecuteResponse> {
  const { ctx, request, loaded, objectTypeId, rows, pkMode } = args;

  // pkMode='auto' → unconditional create. The PK row's mapping is
  // unique_id by wizard convention, so resolveMapping inside
  // createObject produces a fresh UUID per run.
  if (pkMode === 'auto') {
    const result = await createObject({ ctx, request, loaded, objectTypeId, rows });
    return tagUpsertResult(result, 'created');
  }

  // pkMode='user' — need a resolvable PK to decide the branch.
  const pkRow = rows.find(r => r.isPrimaryKey)
    ?? (loaded.ot?.primaryKeyColumn
      ? rows.find(r => r.propertyColumn === loaded.ot!.primaryKeyColumn)
      : undefined);

  if (!pkRow) {
    const diag = {
      actionTypeId: loaded.record.id,
      otId:         objectTypeId,
      pkColumn:     loaded.ot?.primaryKeyColumn ?? null,
      rowColumns:   rows.map(r => r.propertyColumn),
      pkMode,
    };
    console.error('[object-handler] MISSING_PK_ROW (modify_or_create)', diag);
    return errorResponseWithDiag(
      'modify_or_create config has no primary-key row. Re-author the action type from the wizard.',
      'MISSING_PK_ROW',
      diag,
    );
  }

  const pkValue = resolveMapping(pkRow.mapping, request, ctx.userId);
  if (pkValue === undefined || pkValue === null || pkValue === '') {
    const diag = {
      actionTypeId:  loaded.record.id,
      pkRow:         { col: pkRow.propertyColumn, mapping: pkRow.mapping },
      pkMode,
      requestParams: Object.keys(request.parameters ?? {}),
    };
    console.error('[object-handler] UNRESOLVED_PK (modify_or_create)', diag);
    return errorResponseWithDiag(
      'Could not resolve primary-key value for modify_or_create lookup. ' +
      `pkMode='user' requires the PK row to bind to a real value (parameter/static); ` +
      `current mapping is "${pkRow.mapping?.kind ?? 'unmapped'}".`,
      'UNRESOLVED_PK',
      diag,
    );
  }

  // Existence probe — workspace-scoped (matches modifyObject's lookup
  // semantics), so we route correctly even if the existing row was
  // created by a different user_id than the current caller.
  const { data: existing, error: findErr } = await supabaseAdmin
    .from('objects')
    .select('id')
    .eq('workspace_id',   ctx.workspaceId)
    .eq('object_type_id', objectTypeId)
    .eq('primary_key',    String(pkValue))
    .limit(1);
  if (findErr) {
    return errorResponse(`Object lookup failed: ${findErr.message}`, 'DB_READ_FAILED');
  }

  const exists = (existing?.length ?? 0) > 0;

  if (exists) {
    const result = await modifyObject({ ctx, request, loaded, objectTypeId, rows });
    return tagUpsertResult(result, 'modified');
  }

  const result = await createObject({ ctx, request, loaded, objectTypeId, rows });
  return tagUpsertResult(result, 'created');
}

/** Re-stamps the delegated handler's response so audit + canvas see
 *  the operation as `modify_or_create` (not `create` / `modify`) and
 *  carry an explicit `mode` discriminator. */
function tagUpsertResult(
  result: ExecuteResponse,
  mode: 'created' | 'modified',
): ExecuteResponse {
  if (!result.success || !Array.isArray(result.data) || result.data.length === 0) {
    return result;
  }
  const tagged = result.data.map((d: any) => ({
    ...d,
    operation: 'modify_or_create',
    mode,
  }));
  return { ...result, data: tagged };
}

// ════════════════════════════════════════════════════════════════════
//  DELETE
// ════════════════════════════════════════════════════════════════════
//
// The wizard persists an empty config for delete (variantConfig={})
// — there are no rows to map. Identity comes from runtime params:
//
//   1. parameters.id          → uuid (direct)
//   2. parameters.primaryKey  → natural PK (resolved to uuid via SELECT)
//   3. parameters[pkColumn]   → fallback for callers that pass the
//                                PK keyed by the OT's actual column name
//
// Hard delete (matches /api/model/objects DELETE semantics — Fase v3.3
// of the API): cascades object_links explicitly, then deletes the row.
// Object_count for the OT is intentionally NOT updated here — that's a
// UI projection concern; the action-type executor stays a pure data
// mutation layer. The model UI listens to net_mutations and refreshes.
//
// Idempotent: if no row matches the identity, return success with
// `mode='noop'`. Re-running a delete on an already-deleted object is
// not a failure — wrapper-level idempotency replay would short-circuit
// before us, but at the handler level we still want graceful behavior
// for callers that bypass the envelope.

interface DeleteArgs {
  ctx: HandlerCtx;
  request: ExecuteRequest;
  loaded: LoadedActionType;
  objectTypeId: string;
}

async function deleteObject(args: DeleteArgs): Promise<ExecuteResponse> {
  const { ctx, request, loaded, objectTypeId } = args;
  const params = request.parameters ?? {};

  // 3-source resolution for identity. Prefer `id` (direct uuid),
  // fall back to `primaryKey`, then to `params[pkColumn]` for callers
  // that pass the natural PK using the OT's column name.
  const pkColumn = loaded.ot?.primaryKeyColumn ?? null;
  const idParam = stringParam(params.id);
  const pkParam =
    stringParam(params.primaryKey) ??
    (pkColumn ? stringParam(params[pkColumn]) : undefined);

  if (!idParam && !pkParam) {
    const diag = {
      actionTypeId: loaded.record.id,
      otId:         objectTypeId,
      pkColumn,
      paramKeys:    Object.keys(params),
    };
    console.error('[object-handler] MISSING_IDENTITY (delete)', diag);
    return errorResponseWithDiag(
      'Delete object requires `id` or `primaryKey` in parameters' +
      (pkColumn ? ` (or "${pkColumn}").` : '.'),
      'MISSING_IDENTITY',
      diag,
    );
  }

  // Resolve to a concrete row. Workspace + object_type scope so we
  // never touch a row outside the action type's tenant or OT.
  let lookupQ = supabaseAdmin
    .from('objects')
    .select('id, primary_key, name')
    .eq('workspace_id',   ctx.workspaceId)
    .eq('object_type_id', objectTypeId);
  lookupQ = idParam
    ? lookupQ.eq('id',          idParam)
    : lookupQ.eq('primary_key', pkParam!);

  const { data: matches, error: findErr } = await lookupQ.limit(2);
  if (findErr) {
    return errorResponse(`Object lookup failed: ${findErr.message}`, 'DB_READ_FAILED');
  }

  if (!matches || matches.length === 0) {
    // Idempotent path — nothing to delete is not an error.
    return {
      success: true,
      data: [{
        operation: 'delete',
        mode: 'noop',
        objectTypeId,
        ...(idParam ? { requestedId: idParam } : { requestedPrimaryKey: pkParam }),
      }],
      meta: { itemsProduced: 0 },
    };
  }
  if (matches.length > 1) {
    console.warn('[object-handler] MULTIPLE_PK_MATCHES (delete)', {
      actionTypeId: loaded.record.id,
      otId:         objectTypeId,
      identity:     idParam ?? pkParam,
      ids:          (matches as any[]).map(r => r.id),
    });
  }
  const target = (matches as any[])[0];
  const targetId: string = target.id;

  // Atomic cascade delete: object_links + objects in one Postgres
  // transaction (EX.3). If either DELETE raises, the function rolls
  // back — no orphan state where the object survives but its links
  // are gone or vice versa.
  const { data: deletedRows, error: rpcErr } = await supabaseAdmin
    .rpc('fn_delete_objects_with_links', {
      p_ids:          [targetId],
      p_workspace_id: ctx.workspaceId,
    });

  if (rpcErr) {
    return errorResponse(
      `Atomic delete cascade failed: ${rpcErr.message}`,
      'DB_WRITE_FAILED',
    );
  }

  // Defensive: this should never happen — we just confirmed the row
  // exists in the lookup above. If RPC returns 0 rows it means the
  // row vanished between lookup and delete (another concurrent run
  // beat us). Treat as noop, consistent with the not-found path.
  if (!Array.isArray(deletedRows) || deletedRows.length === 0) {
    return {
      success: true,
      data: [{
        operation: 'delete',
        mode: 'noop',
        objectTypeId,
        ...(idParam ? { requestedId: idParam } : { requestedPrimaryKey: pkParam }),
        notice: 'Row was concurrently deleted between lookup and delete.',
      }],
      meta: { itemsProduced: 0 },
    };
  }

  const deleted = deletedRows[0] as { id: string; primary_key: string; name: string };

  return {
    success: true,
    data: [{
      operation: 'delete',
      mode: 'deleted',
      objectId:   deleted.id,
      objectTypeId,
      primaryKey: deleted.primary_key,
      name:       deleted.name,
    }],
    meta: { itemsProduced: 1 },
  };
}

// ── Helpers ────────────────────────────────────────────────────────

function stringParam(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

function errorResponse(message: string, code: string): ExecuteResponse {
  return {
    success: false,
    error: message,
    meta: { errorCode: code },
  };
}

/**
 * Same as errorResponse but with an attached diagnostic payload that
 * makes it into the persisted audit row (action_type_executions.report
 * → meta.diagnostic). Mirrors the link-handler pattern so a re-occurrence
 * is debuggable from the audit table without cross-referencing logs.
 */
function errorResponseWithDiag(
  message: string,
  code: string,
  diagnostic: Record<string, any>,
): ExecuteResponse {
  return {
    success: false,
    error: message,
    meta: { errorCode: code, diagnostic },
  };
}

/**
 * Returns the column names mapped in `rows` that the OT schema doesn't
 * recognise. Empty list when `ot` is null (loader couldn't resolve the
 * OT) — we don't punish the user with false positives in that case.
 *
 * Unknown columns are warnings, not errors: properties is jsonb, so
 * the value is still written. Use cases this protects against:
 *   · OT property renamed/removed after the action type was authored
 *   · Stale loader cache in dev (worker holds prior schema)
 *   · Forward-compat: don't break a workflow over a schema mismatch
 */
function checkUnknownColumns(
  rows: ObjectRow[],
  ot: LoadedActionType['ot'],
): string[] {
  if (!ot || !Array.isArray(ot.properties) || ot.properties.length === 0) {
    return [];
  }
  const known = new Set(ot.properties.map(p => p.columnName));
  const unknown: string[] = [];
  for (const row of rows) {
    if (row.propertyColumn && !known.has(row.propertyColumn)) {
      unknown.push(row.propertyColumn);
    }
  }
  return unknown;
}

interface SchemaWarning {
  code: 'unknown_columns';
  message: string;
  columns: string[];
}

function buildSchemaWarnings(
  rows: ObjectRow[],
  ot: LoadedActionType['ot'],
): SchemaWarning[] {
  const unknown = checkUnknownColumns(rows, ot);
  if (unknown.length === 0) return [];
  return [{
    code: 'unknown_columns',
    message:
      `${unknown.length} mapped column(s) not present in the OT schema: ${unknown.join(', ')}. ` +
      'Values were still written to the properties jsonb (forward-compat).',
    columns: unknown,
  }];
}
