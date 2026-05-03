// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/link-handler.ts
//
// Internal handler for action types of `kind='link'`. Invoked by the
// wrapper as a short-circuit (after begin/validate, before delegate)
// — link action types do not have an external service, so the standard
// pipeline (input mapping → delegate → output mapping → ot-sync) is
// bypassed. We perform the real DB writes here and return an
// ExecuteResponse the wrapper persists into action_type_executions.
//
// Dispatch matrix (operation × joinMethod):
//
//                        fk                 backing_object        join_table
//   ──────────────────────────────────────────────────────────────────────────
//   add_link         UPDATE source FK    UPSERT backing OT       UPSERT object_links
//                    + UPSERT link       (deterministic PK by    (deterministic by
//                    (workspace + tx)    default; trigger fans   link_type+src+tgt)
//                                        out object_links)
//   ──────────────────────────────────────────────────────────────────────────
//   delete_link      Clear source FK     Find & DELETE backing   DELETE object_links
//                    + DELETE link       + cascade links (RPC    (deterministic by
//                    (atomic merge)      atomic delete)          link_type+src+tgt)
//
// All writes go through `supabaseAdmin` (service role) and explicitly
// scope by `workspace_id` — RLS would otherwise need a JWT we don't
// have at this layer.
//
// EX.7 — IDENTITY CORRECTNESS GUARANTEE
//
// Every add_link path is naturally idempotent against repeated
// execution with identical (source, target) inputs:
//
//   · fk:             upsert on (link_type_id, source, target)
//   · join_table:     same conflict key
//   · backing_object: deterministic PK = `${src.pk}__${tgt.pk}`
//                     when `allowMultipleInstancesPerPair=false`
//                     (default). Upsert dedupes on
//                     (object_type_id, user_id, primary_key).
//
// 500 fires of the same action type therefore produce 1 link row
// (or 1 backing row), not 500 ghost rows. The wrapper-level
// idempotency envelope (24h TTL) is a defense-in-depth for the
// same-window case, but the handler-level identity dedup remains
// correct EVEN AFTER the envelope expires — which is the real
// schema-protection guarantee.
//
// Opt-in `allowMultipleInstancesPerPair=true` (link_type metadata,
// denormalized to action_type metadata at wizard save time) reverts
// the backing path to per-call fresh PK via UUID suffix — for
// link_types whose semantics genuinely require multiple instances
// per pair (e.g., a "purchase" backing that carries amount/date,
// each purchase being its own row).
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '@/lib/db/client';
import type { ExecuteRequest, ExecuteResponse } from '../types';
import type { LoadedActionType } from './types';
import { resolveMapping, cryptoRandomUuid, type RowMapping } from './mapping-resolver';

// ── Types ──────────────────────────────────────────────────────────

type JoinMethod = 'fk' | 'join_table' | 'backing_object';

interface LinkConfig {
  sourceObjectId?: string;
  targetObjectId?: string;
  joinMethod?: JoinMethod;
  foreignKeyColumn?: string;
  /** Denormalized fallback for the link_type id — see configToBody. */
  linkTypeId?: string;
  backing?: {
    objectTypeId: string;
    fkToSourceColumn: string | null;
    fkToTargetColumn: string | null;
    rows?: BackingRow[];
  };
}

interface BackingRow {
  propertyColumn: string;
  propertyDisplayName?: string;
  propertyDataType?: string;
  mapping: RowMapping;
}

interface HandlerCtx {
  workspaceId: string;
  userId: string;
}

// ── Public entry point ─────────────────────────────────────────────

export async function executeLinkActionType(
  loaded: LoadedActionType,
  request: ExecuteRequest,
  ctx: HandlerCtx,
): Promise<ExecuteResponse> {
  const config = (loaded.config ?? {}) as LinkConfig;

  // Resolve linkTypeId across three persisted sources. The DB CHECK
  // constraint guarantees `action_types.target_link_type_id IS NOT NULL`
  // for kind='link', so under normal conditions the record column wins.
  // The fallbacks self-heal against:
  //   · loader projection misses (forgot to SELECT the column)
  //   · stale module cache in Next.js dev (worker process holds an
  //     older loader)
  //   · version snapshot drift if the active version was created
  //     before the column was tracked
  const linkTypeId =
    loaded.record.target_link_type_id ??
    config.linkTypeId ??
    (loaded.record.metadata as any)?.link?.linkTypeId ??
    null;
  const operation = loaded.record.operation;

  if (!linkTypeId) {
    // Diagnostic log — surfaces which sources came back empty so a
    // re-occurrence is debuggable from server logs without a code edit.
    console.error('[link-handler] MISSING_LINK_TYPE', {
      actionTypeId: loaded.record.id,
      recordKeys:   Object.keys(loaded.record ?? {}),
      hasRecordCol: 'target_link_type_id' in (loaded.record ?? {}),
      recordCol:    loaded.record.target_link_type_id ?? null,
      configKey:    config.linkTypeId ?? null,
      metadataKey:  (loaded.record.metadata as any)?.link?.linkTypeId ?? null,
    });
    return errorResponse(
      'Action type has no resolvable linkTypeId (kind=link). Re-save it from the wizard so the new fields are persisted.',
      'MISSING_LINK_TYPE',
    );
  }

  // Resolve source/target object IDs across multiple persisted sources.
  // Like linkTypeId resolution above, this is intentionally redundant:
  //   1. Runtime override from parameters (canvas wiring → upstream node)
  //   2. variantConfig (the wizard's primary persistence target)
  //   3. metadata.link.source/target.objectId (denormalised at save time)
  //
  // The metadata fallback rescues action types saved when the
  // version snapshot was created from a parseConnectorConfig output
  // that stripped link-specific fields (the bug we fixed in loader.ts).
  // No re-save of the action_type required.
  const linkMeta = (loaded.record.metadata as any)?.link ?? {};
  const sourceObjectId =
    stringParam(request.parameters?.sourceObjectId) ??
    config.sourceObjectId ??
    linkMeta.source?.objectId ??
    null;
  const targetObjectId =
    stringParam(request.parameters?.targetObjectId) ??
    config.targetObjectId ??
    linkMeta.target?.objectId ??
    null;

  if (!sourceObjectId || !targetObjectId) {
    // Diagnostic block — surfaces in server logs AND in the response
    // so we don't have to round-trip between traces and code.
    const diag = {
      actionTypeId: loaded.record.id,
      configKeys:   Object.keys(config),
      metadataKeys: Object.keys((loaded.record.metadata as any) ?? {}),
      linkMetaKeys: Object.keys(linkMeta ?? {}),
      configSrc:    config.sourceObjectId ?? null,
      configTgt:    config.targetObjectId ?? null,
      metaSrc:      linkMeta.source?.objectId ?? null,
      metaTgt:      linkMeta.target?.objectId ?? null,
      paramSrc:     request.parameters?.sourceObjectId ?? null,
      paramTgt:     request.parameters?.targetObjectId ?? null,
    };
    console.error('[link-handler] MISSING_PARAM (source/target)', diag);

    const which = !sourceObjectId ? 'sourceObjectId' : 'targetObjectId';
    return {
      success: false,
      error:
        `Action type config is missing \`${which}\` and no recoverable fallback (metadata.link, runtime params) was found. ` +
        `This action type was saved before its persistence shape included link parameters and is no longer executable. ` +
        `Re-create it from the wizard.`,
      meta: {
        errorCode:  'MISSING_PARAM',
        diagnostic: diag,
      },
    };
  }

  // Same fallback chain for joinMethod & friends. metadata.link is
  // populated at wizard save time and survives any config sanitisation,
  // so it's the rescue source for action types created before the
  // loader was made kind-aware.
  const joinMethod: JoinMethod =
    ((config.joinMethod ?? linkMeta.joinMethod ?? 'fk') as JoinMethod);
  const foreignKeyColumn =
    config.foreignKeyColumn ?? null;
  const backing = config.backing
    ?? (linkMeta.backing
      ? {
          objectTypeId:     linkMeta.backing.objectTypeId,
          fkToSourceColumn: linkMeta.backing.fkToSourceColumn ?? null,
          fkToTargetColumn: linkMeta.backing.fkToTargetColumn ?? null,
          rows:             [],   // metadata only carries the count; rows live in config
        }
      : undefined);

  const isAdd =
    operation === 'add_link' ||
    operation === 'add_interface_link';
  const isDelete =
    operation === 'delete_link' ||
    operation === 'delete_interface_link';

  if (!isAdd && !isDelete) {
    return errorResponse(`Unsupported link operation: ${operation}`, 'BAD_OPERATION');
  }

  try {
    if (isAdd) {
      switch (joinMethod) {
        case 'fk':
          return await addLinkFk({
            ctx, linkTypeId, sourceObjectId: sourceObjectId!, targetObjectId: targetObjectId!,
            foreignKeyColumn: foreignKeyColumn ?? undefined,
          });
        case 'backing_object':
          return await addLinkBacking({
            ctx, linkTypeId, sourceObjectId: sourceObjectId!, targetObjectId: targetObjectId!,
            backing,
            request,
            loaded,   // EX.7 — handler reads metadata.link.backing.allowMultipleInstancesPerPair
          });
        case 'join_table':
          return await addLinkJoinTable({
            ctx, linkTypeId, sourceObjectId: sourceObjectId!, targetObjectId: targetObjectId!,
          });
        default:
          return errorResponse(`Unknown joinMethod: ${joinMethod}`, 'BAD_JOIN_METHOD');
      }
    } else {
      switch (joinMethod) {
        case 'fk':
          return await deleteLinkFk({
            ctx, linkTypeId, sourceObjectId: sourceObjectId!, targetObjectId: targetObjectId!,
            foreignKeyColumn: foreignKeyColumn ?? undefined,
          });
        case 'backing_object':
          return await deleteLinkBacking({
            ctx, linkTypeId, sourceObjectId: sourceObjectId!, targetObjectId: targetObjectId!,
            backing,
          });
        case 'join_table':
          return await deleteLinkJoinTable({
            ctx, linkTypeId, sourceObjectId: sourceObjectId!, targetObjectId: targetObjectId!,
          });
        default:
          return errorResponse(`Unknown joinMethod: ${joinMethod}`, 'BAD_JOIN_METHOD');
      }
    }
  } catch (err: any) {
    return errorResponse(err?.message || 'Link execution failed', 'INTERNAL_ERROR');
  }
}

// ════════════════════════════════════════════════════════════════════
//  ADD — FK
// ════════════════════════════════════════════════════════════════════

interface FkAddArgs {
  ctx: HandlerCtx;
  linkTypeId: string;
  sourceObjectId: string;
  targetObjectId: string;
  foreignKeyColumn: string | undefined;
}

async function addLinkFk(args: FkAddArgs): Promise<ExecuteResponse> {
  const { ctx, linkTypeId, sourceObjectId, targetObjectId, foreignKeyColumn } = args;

  // ─── Logical-link fallback ───────────────────────────────────────
  // A link_type may declare `joinMethod='fk'` (or default to it
  // because no `metadata.join_method` was set) yet have a NULL
  // `foreign_key_column`. That's a perfectly valid "logical" link:
  // the relationship lives only in `object_links`, no source-side
  // property mirrors it. The `fn_instantiate_links_for_new_objects`
  // trigger explicitly skips link types without an FK column, so we
  // do the same here — write the link row, skip the property mirror.
  if (!foreignKeyColumn) {
    const { error: linkErr } = await supabaseAdmin
      .from('object_links')
      .upsert(
        {
          workspace_id:     ctx.workspaceId,
          user_id:          ctx.userId,
          link_type_id:     linkTypeId,
          source_object_id: sourceObjectId,
          target_object_id: targetObjectId,
          confidence:       1.0,
          created_by:       'action-type',
        },
        { onConflict: 'link_type_id,source_object_id,target_object_id' },
      );
    if (linkErr) {
      return errorResponse(`object_links upsert failed: ${linkErr.message}`, 'DB_WRITE_FAILED');
    }
    return {
      success: true,
      data: [{
        operation: 'add_link',
        joinMethod: 'fk',
        mode: 'logical',
        sourceObjectId,
        targetObjectId,
        linkTypeId,
      }],
      meta: {
        itemsProduced: 1,
        notice:
          'Link type has no foreign_key_column — link materialised in object_links only (logical mode). No property mirror was written on the source object.',
      },
    };
  }

  // ─── Materialised FK path ────────────────────────────────────────
  // We still need to fetch the target to read its primary_key (the value
  // to write into the source's FK column), but the source's properties
  // no longer need to be read in TS — the merge happens atomically
  // inside fn_object_merge_properties_by_id. Saves a round-trip and
  // closes the read-modify-write race window (EX.2).
  const tgt = await fetchObject(ctx.workspaceId, targetObjectId, 'id, primary_key, workspace_id');
  if (!tgt) return errorResponse(`Target object not found: ${targetObjectId}`, 'TARGET_NOT_FOUND');

  const fkValue = (tgt as any).primary_key;

  const { data: mergedRows, error: rpcErr } = await supabaseAdmin
    .rpc('fn_object_merge_properties_by_id', {
      p_id:           sourceObjectId,
      p_workspace_id: ctx.workspaceId,
      p_patch:        { [foreignKeyColumn]: fkValue },
      p_name:         null,
    });
  if (rpcErr) {
    return errorResponse(`Source FK atomic merge failed: ${rpcErr.message}`, 'DB_WRITE_FAILED');
  }
  if (!Array.isArray(mergedRows) || mergedRows.length === 0) {
    return errorResponse(`Source object not found: ${sourceObjectId}`, 'SOURCE_NOT_FOUND');
  }

  // Idempotent — if the link already exists we treat it as success.
  const { error: linkErr } = await supabaseAdmin
    .from('object_links')
    .upsert(
      {
        workspace_id:     ctx.workspaceId,
        user_id:          ctx.userId,
        link_type_id:     linkTypeId,
        source_object_id: sourceObjectId,
        target_object_id: targetObjectId,
        confidence:       1.0,
        created_by:       'action-type',
      },
      { onConflict: 'link_type_id,source_object_id,target_object_id' },
    );
  if (linkErr) {
    return errorResponse(
      `object_links insert failed (FK update succeeded — manual reconciliation may be needed): ${linkErr.message}`,
      'DB_WRITE_FAILED',
    );
  }

  return successResponse([{
    operation: 'add_link',
    joinMethod: 'fk',
    mode: 'materialised',
    sourceObjectId,
    targetObjectId,
    foreignKeyColumn,
    fkValue,
  }]);
}

// ════════════════════════════════════════════════════════════════════
//  ADD — BACKING OBJECT
// ════════════════════════════════════════════════════════════════════

interface BackingAddArgs {
  ctx: HandlerCtx;
  linkTypeId: string;
  sourceObjectId: string;
  targetObjectId: string;
  backing: LinkConfig['backing'];
  request: ExecuteRequest;
  /** EX.7 — used to read `metadata.link.backing.allowMultipleInstancesPerPair`. */
  loaded: LoadedActionType;
}

async function addLinkBacking(args: BackingAddArgs): Promise<ExecuteResponse> {
  const { ctx, linkTypeId, sourceObjectId, targetObjectId, backing, request, loaded } = args;

  if (!backing) {
    return errorResponse('backing_object variant missing backing config', 'MISSING_BACKING');
  }
  if (!backing.fkToSourceColumn || !backing.fkToTargetColumn) {
    return errorResponse(
      'backing_object variant missing fkToSource/fkToTarget columns',
      'MISSING_BACKING_FKS',
    );
  }

  // The backing FK columns hold the *primary_key* (text) of the related
  // objects — same convention `fn_instantiate_links_for_new_objects`
  // uses when matching FK→PK to auto-create object_links rows.
  const [src, tgt] = await Promise.all([
    fetchObject(ctx.workspaceId, sourceObjectId, 'id, primary_key'),
    fetchObject(ctx.workspaceId, targetObjectId, 'id, primary_key'),
  ]);
  if (!src) return errorResponse(`Source object not found: ${sourceObjectId}`, 'SOURCE_NOT_FOUND');
  if (!tgt) return errorResponse(`Target object not found: ${targetObjectId}`, 'TARGET_NOT_FOUND');

  // Resolve mapped property values for the new backing instance.
  const resolved: Record<string, any> = {
    [backing.fkToSourceColumn]: (src as any).primary_key,
    [backing.fkToTargetColumn]: (tgt as any).primary_key,
  };

  for (const row of backing.rows ?? []) {
    const value = resolveMapping(row.mapping, request, ctx.userId);
    if (value !== undefined) resolved[row.propertyColumn] = value;
  }

  // ─── EX.7 — Ontologically-correct backing identity ────────────────
  //
  // The backing instance's primary_key MUST be deterministic in
  // (source.primary_key, target.primary_key) space when the link
  // semantically supports only one instance per pair (the default).
  // The previous timestamp-based PK was non-deterministic per-call,
  // so re-firing the same action type repeatedly produced ghost
  // backings + auto-trigger spam in `object_links` — schema break.
  //
  // Default behavior (single-instance per pair):
  //   pk = `${src.pk}__${tgt.pk}` — upsert dedupes via the
  //   `(object_type_id, user_id, primary_key)` conflict key. 500
  //   fires = 1 backing row. Properties reflect the latest
  //   reconciliation (upsert update).
  //
  // Opt-in (multi-instance per pair):
  //   `metadata.link.backing.allowMultipleInstancesPerPair = true`
  //   on the action_type record (denormalized at wizard save time
  //   from the link_type metadata). PK gets a UUID suffix so each
  //   call inserts a fresh backing row — meaningful for relationships
  //   that carry per-instance state (e.g., a "purchase" backing with
  //   amount/date — each purchase IS its own row).
  //
  // The toggle defaults to false. Existing link_types pre-EX.7
  // therefore inherit the SAFE behavior automatically.
  const allowMulti = Boolean(
    (loaded.record.metadata as any)?.link?.backing?.allowMultipleInstancesPerPair,
  );
  const pk = allowMulti
    ? `${(src as any).primary_key}__${(tgt as any).primary_key}__${cryptoRandomUuid()}`
    : `${(src as any).primary_key}__${(tgt as any).primary_key}`;

  const { data: newBacking, error: upsertErr } = await supabaseAdmin
    .from('objects')
    .upsert(
      {
        workspace_id:   ctx.workspaceId,
        user_id:        ctx.userId,
        object_type_id: backing.objectTypeId,
        name:           pk,
        primary_key:    pk,
        properties:     resolved,
        status:         'active',
        created_by:     'action-type',
      },
      { onConflict: 'object_type_id,user_id,primary_key' },
    )
    .select('id, primary_key')
    .single();
  if (upsertErr) {
    return errorResponse(`Backing instance upsert failed: ${upsertErr.message}`, 'DB_WRITE_FAILED');
  }

  // The AFTER INSERT trigger `trg_instantiate_links_for_new_object`
  // fires when the backing is INSERTED, creating object_links rows
  // for the 2 hidden FK link types (backing→source, backing→target).
  // On UPSERT-update (re-run hitting the same deterministic PK), the
  // trigger does NOT re-fire — the row already exists and only its
  // jsonb properties are touched. Object_links from the first INSERT
  // remain valid and unique. No duplication, no schema break.

  return successResponse([{
    operation: 'add_link',
    joinMethod: 'backing_object',
    multiInstance: allowMulti,
    sourceObjectId,
    targetObjectId,
    backingObjectId: (newBacking as any).id,
    backingPrimaryKey: (newBacking as any).primary_key,
    backingTypeId: backing.objectTypeId,
    linkTypeId,
  }]);
}

// ════════════════════════════════════════════════════════════════════
//  DELETE — FK
// ════════════════════════════════════════════════════════════════════

interface FkDeleteArgs {
  ctx: HandlerCtx;
  linkTypeId: string;
  sourceObjectId: string;
  targetObjectId: string;
  foreignKeyColumn: string | undefined;
}

async function deleteLinkFk(args: FkDeleteArgs): Promise<ExecuteResponse> {
  const { ctx, linkTypeId, sourceObjectId, targetObjectId, foreignKeyColumn } = args;

  // Logical-link fallback — symmetric to addLinkFk: when the link
  // type has no FK column, only object_links is the truth source.
  if (!foreignKeyColumn) {
    const { error: linkErr } = await supabaseAdmin
      .from('object_links')
      .delete()
      .eq('workspace_id', ctx.workspaceId)
      .eq('link_type_id', linkTypeId)
      .eq('source_object_id', sourceObjectId)
      .eq('target_object_id', targetObjectId);
    if (linkErr) return errorResponse(`object_links delete failed: ${linkErr.message}`, 'DB_WRITE_FAILED');
    return {
      success: true,
      data: [{
        operation: 'delete_link',
        joinMethod: 'fk',
        mode: 'logical',
        sourceObjectId,
        targetObjectId,
        linkTypeId,
      }],
      meta: { itemsProduced: 1 },
    };
  }

  // Nullify the FK property (rather than deleting the key) so JSON
  // shape stays stable for any consumer relying on the column existing.
  // The atomic merge with `{ [fk]: null }` overwrites that single key
  // and leaves every other property untouched — eliminates the
  // read-modify-write race vs concurrent FK adds (EX.2).
  const { data: mergedRows, error: rpcErr } = await supabaseAdmin
    .rpc('fn_object_merge_properties_by_id', {
      p_id:           sourceObjectId,
      p_workspace_id: ctx.workspaceId,
      p_patch:        { [foreignKeyColumn]: null },
      p_name:         null,
    });
  if (rpcErr) {
    return errorResponse(`Source FK atomic clear failed: ${rpcErr.message}`, 'DB_WRITE_FAILED');
  }
  if (!Array.isArray(mergedRows) || mergedRows.length === 0) {
    return errorResponse(`Source object not found: ${sourceObjectId}`, 'SOURCE_NOT_FOUND');
  }

  const { error: linkErr } = await supabaseAdmin
    .from('object_links')
    .delete()
    .eq('workspace_id', ctx.workspaceId)
    .eq('link_type_id', linkTypeId)
    .eq('source_object_id', sourceObjectId)
    .eq('target_object_id', targetObjectId);
  if (linkErr) return errorResponse(`object_links delete failed: ${linkErr.message}`, 'DB_WRITE_FAILED');

  return successResponse([{
    operation: 'delete_link',
    joinMethod: 'fk',
    sourceObjectId,
    targetObjectId,
    foreignKeyColumn,
  }]);
}

// ════════════════════════════════════════════════════════════════════
//  DELETE — BACKING OBJECT
// ════════════════════════════════════════════════════════════════════

interface BackingDeleteArgs {
  ctx: HandlerCtx;
  linkTypeId: string;
  sourceObjectId: string;
  targetObjectId: string;
  backing: LinkConfig['backing'];
}

async function deleteLinkBacking(args: BackingDeleteArgs): Promise<ExecuteResponse> {
  const { ctx, linkTypeId, sourceObjectId, targetObjectId, backing } = args;

  if (!backing) {
    return errorResponse('backing_object variant missing backing config', 'MISSING_BACKING');
  }
  if (!backing.fkToSourceColumn || !backing.fkToTargetColumn) {
    return errorResponse(
      'backing_object variant missing fkToSource/fkToTarget columns',
      'MISSING_BACKING_FKS',
    );
  }

  const [src, tgt] = await Promise.all([
    fetchObject(ctx.workspaceId, sourceObjectId, 'id, primary_key'),
    fetchObject(ctx.workspaceId, targetObjectId, 'id, primary_key'),
  ]);
  if (!src) return errorResponse(`Source object not found: ${sourceObjectId}`, 'SOURCE_NOT_FOUND');
  if (!tgt) return errorResponse(`Target object not found: ${targetObjectId}`, 'TARGET_NOT_FOUND');

  // Locate the backing instance(s) connecting source and target by
  // matching their FK columns to the source/target primary keys.
  // Two PostgREST `properties->>col` filters AND-combine to give an
  // exact match on the (source, target) pair.
  const { data: matches, error: findErr } = await supabaseAdmin
    .from('objects')
    .select('id, primary_key')
    .eq('workspace_id',   ctx.workspaceId)
    .eq('object_type_id', backing.objectTypeId)
    .eq(`properties->>${backing.fkToSourceColumn}`, (src as any).primary_key)
    .eq(`properties->>${backing.fkToTargetColumn}`, (tgt as any).primary_key)
    .neq('status', 'archived');
  if (findErr) return errorResponse(`Backing lookup failed: ${findErr.message}`, 'DB_READ_FAILED');

  if (!matches || matches.length === 0) {
    return errorResponse(
      'No active backing instance connecting source and target',
      'BACKING_NOT_FOUND',
    );
  }

  const backingIds = matches.map(b => (b as any).id);

  // Atomic cascade delete: object_links + objects in one Postgres
  // transaction (EX.3). If either DELETE raises, the function rolls
  // back — no orphan backing rows whose links were already cleared.
  const { data: deletedRows, error: rpcErr } = await supabaseAdmin
    .rpc('fn_delete_objects_with_links', {
      p_ids:          backingIds,
      p_workspace_id: ctx.workspaceId,
    });
  if (rpcErr) {
    return errorResponse(
      `Backing atomic delete cascade failed: ${rpcErr.message}`,
      'DB_WRITE_FAILED',
    );
  }

  const deletedIds = Array.isArray(deletedRows)
    ? deletedRows.map((r: any) => r.id)
    : [];

  return successResponse([{
    operation: 'delete_link',
    joinMethod: 'backing_object',
    sourceObjectId,
    targetObjectId,
    deletedBackingIds: deletedIds,
    linkTypeId,
  }]);
}

// ════════════════════════════════════════════════════════════════════
//  ADD / DELETE — JOIN TABLE
// ════════════════════════════════════════════════════════════════════
//
// `join_table` link types derive their relationships from rows in an
// external dataset (see `link_types.metadata.join_dataset_id`). That
// dataset is the immutable truth source — its contents are owned by
// the data ingest pipeline, not by ad-hoc action-type invocations.
//
// What we DO at execution time:
//   · Add:    UPSERT into `object_links` so the relationship is
//             queryable by every consumer that reads through the
//             generic graph layer (kuzu / pg-executor / API).
//   · Delete: DELETE the corresponding `object_links` row.
//
// What we INTENTIONALLY DO NOT DO:
//   · Mutate the underlying dataset rows. Mixing action-type writes
//     with ingest data would corrupt provenance — the dataset is
//     supposed to reflect what came from the upstream system.
//
// The `meta.joinTableNotice` field surfaces this caveat to callers so
// the audit + UI can show it ("link materialized; source dataset not
// modified — edit the dataset directly to mirror this change").

const JOIN_TABLE_NOTICE =
  'Link materialized in object_links. The backing join dataset is the truth source for ingestion-driven relationships and was NOT modified — mutate it via the dataset pipeline if persistence beyond the link layer is required.';

async function addLinkJoinTable(args: {
  ctx: HandlerCtx;
  linkTypeId: string;
  sourceObjectId: string;
  targetObjectId: string;
}): Promise<ExecuteResponse> {
  const { ctx, linkTypeId, sourceObjectId, targetObjectId } = args;

  // Existence check on both sides — RLS-aware via workspace filter.
  const [src, tgt] = await Promise.all([
    fetchObject(ctx.workspaceId, sourceObjectId, 'id'),
    fetchObject(ctx.workspaceId, targetObjectId, 'id'),
  ]);
  if (!src) return errorResponse(`Source object not found: ${sourceObjectId}`, 'SOURCE_NOT_FOUND');
  if (!tgt) return errorResponse(`Target object not found: ${targetObjectId}`, 'TARGET_NOT_FOUND');

  const { error: linkErr } = await supabaseAdmin
    .from('object_links')
    .upsert(
      {
        workspace_id:     ctx.workspaceId,
        user_id:          ctx.userId,
        link_type_id:     linkTypeId,
        source_object_id: sourceObjectId,
        target_object_id: targetObjectId,
        confidence:       1.0,
        created_by:       'action-type',
      },
      { onConflict: 'link_type_id,source_object_id,target_object_id' },
    );
  if (linkErr) return errorResponse(`object_links upsert failed: ${linkErr.message}`, 'DB_WRITE_FAILED');

  return {
    success: true,
    data: [{
      operation: 'add_link',
      joinMethod: 'join_table',
      sourceObjectId,
      targetObjectId,
      linkTypeId,
    }],
    meta: { itemsProduced: 1, joinTableNotice: JOIN_TABLE_NOTICE },
  };
}

async function deleteLinkJoinTable(args: {
  ctx: HandlerCtx;
  linkTypeId: string;
  sourceObjectId: string;
  targetObjectId: string;
}): Promise<ExecuteResponse> {
  const { ctx, linkTypeId, sourceObjectId, targetObjectId } = args;

  const { error: linkErr } = await supabaseAdmin
    .from('object_links')
    .delete()
    .eq('workspace_id',     ctx.workspaceId)
    .eq('link_type_id',     linkTypeId)
    .eq('source_object_id', sourceObjectId)
    .eq('target_object_id', targetObjectId);
  if (linkErr) return errorResponse(`object_links delete failed: ${linkErr.message}`, 'DB_WRITE_FAILED');

  return {
    success: true,
    data: [{
      operation: 'delete_link',
      joinMethod: 'join_table',
      sourceObjectId,
      targetObjectId,
      linkTypeId,
    }],
    meta: { itemsProduced: 1, joinTableNotice: JOIN_TABLE_NOTICE },
  };
}

// ════════════════════════════════════════════════════════════════════
//  HELPERS
// ════════════════════════════════════════════════════════════════════

async function fetchObject(workspaceId: string, id: string, columns: string) {
  const { data } = await supabaseAdmin
    .from('objects')
    .select(columns)
    .eq('id', id)
    .eq('workspace_id', workspaceId)
    .maybeSingle();
  return data;
}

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

function successResponse(items: any[]): ExecuteResponse {
  return {
    success: true,
    data: items,
    meta: { itemsProduced: items.length },
  };
}
