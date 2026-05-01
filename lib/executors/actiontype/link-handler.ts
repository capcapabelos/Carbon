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
//   add_link         UPDATE source FK    INSERT backing OT       not_implemented
//                    + INSERT link       (trigger creates links)
//   ──────────────────────────────────────────────────────────────────────────
//   delete_link      Clear source FK     Find & DELETE backing   not_implemented
//                    + DELETE link       + DELETE links
//
// All writes go through `supabaseAdmin` (service role) and explicitly
// scope by `workspace_id` — RLS would otherwise need a JWT we don't
// have at this layer.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '@/lib/db/client';
import type { ExecuteRequest, ExecuteResponse } from '../types';
import type { LoadedActionType } from './types';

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
  mapping: BackingMapping;
}

type BackingMapping =
  | { kind: 'parameter'; parameterName?: string; parameterSourceColumn?: string }
  | { kind: 'static'; staticValue?: string }
  | { kind: 'unique_id'; uniqueIdNumber?: number }
  | { kind: 'current_user' }
  | { kind: 'property_ref'; refPropertyColumn?: string };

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
  // Read source + target — we need source.properties to merge the FK and
  // target.primary_key to write into it. Workspace scoped to neutralise
  // cross-tenant lookups.
  const [src, tgt] = await Promise.all([
    fetchObject(ctx.workspaceId, sourceObjectId, 'id, properties, workspace_id'),
    fetchObject(ctx.workspaceId, targetObjectId, 'id, primary_key, workspace_id'),
  ]);
  if (!src) return errorResponse(`Source object not found: ${sourceObjectId}`, 'SOURCE_NOT_FOUND');
  if (!tgt) return errorResponse(`Target object not found: ${targetObjectId}`, 'TARGET_NOT_FOUND');

  const newProps = { ...((src as any).properties ?? {}), [foreignKeyColumn]: (tgt as any).primary_key };

  const { error: upErr } = await supabaseAdmin
    .from('objects')
    .update({ properties: newProps, updated_at: new Date().toISOString() })
    .eq('id', sourceObjectId)
    .eq('workspace_id', ctx.workspaceId);
  if (upErr) return errorResponse(`Source FK update failed: ${upErr.message}`, 'DB_WRITE_FAILED');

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
    fkValue: (tgt as any).primary_key,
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
}

async function addLinkBacking(args: BackingAddArgs): Promise<ExecuteResponse> {
  const { ctx, linkTypeId, sourceObjectId, targetObjectId, backing, request } = args;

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
    const value = resolveBackingValue(row.mapping, request, ctx.userId);
    if (value !== undefined) resolved[row.propertyColumn] = value;
  }

  // Synthetic primary_key — a deterministic blend of source+target PKs
  // makes deletion idempotent (we can find the same instance by FKs)
  // and avoids name collisions across (source, target) pairs.
  const pk = `${(src as any).primary_key}__${(tgt as any).primary_key}__${Date.now().toString(36)}`;

  const { data: newBacking, error: insErr } = await supabaseAdmin
    .from('objects')
    .insert({
      workspace_id:   ctx.workspaceId,
      user_id:        ctx.userId,
      object_type_id: backing.objectTypeId,
      name:           pk,
      primary_key:    pk,
      properties:     resolved,
      status:         'active',
      created_by:     'action-type',
    })
    .select('id, primary_key')
    .single();
  if (insErr) {
    return errorResponse(`Backing instance insert failed: ${insErr.message}`, 'DB_WRITE_FAILED');
  }

  // The AFTER INSERT trigger `trg_instantiate_links_for_new_object`
  // fires automatically and creates object_links rows for the 2 hidden
  // FK link types (backing→source, backing→target) — no manual insert
  // needed. The user-facing link_type_id (this action type's target)
  // is logical, not stored as an object_link itself.

  return successResponse([{
    operation: 'add_link',
    joinMethod: 'backing_object',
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

  const src = await fetchObject(ctx.workspaceId, sourceObjectId, 'id, properties');
  if (!src) return errorResponse(`Source object not found: ${sourceObjectId}`, 'SOURCE_NOT_FOUND');

  // Nullify the FK property (rather than deleting the key) so JSON
  // shape stays stable for any consumer relying on the column existing.
  const newProps = { ...((src as any).properties ?? {}) };
  newProps[foreignKeyColumn] = null;

  const { error: upErr } = await supabaseAdmin
    .from('objects')
    .update({ properties: newProps, updated_at: new Date().toISOString() })
    .eq('id', sourceObjectId)
    .eq('workspace_id', ctx.workspaceId);
  if (upErr) return errorResponse(`Source FK clear failed: ${upErr.message}`, 'DB_WRITE_FAILED');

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

  // Explicit object_links cleanup — even if FK cascades exist on the
  // schema, we don't want to depend on it across migrations.
  await supabaseAdmin
    .from('object_links')
    .delete()
    .eq('workspace_id', ctx.workspaceId)
    .or(`source_object_id.in.(${backingIds.join(',')}),target_object_id.in.(${backingIds.join(',')})`);

  const { error: delErr } = await supabaseAdmin
    .from('objects')
    .delete()
    .eq('workspace_id', ctx.workspaceId)
    .in('id', backingIds);
  if (delErr) return errorResponse(`Backing delete failed: ${delErr.message}`, 'DB_WRITE_FAILED');

  return successResponse([{
    operation: 'delete_link',
    joinMethod: 'backing_object',
    sourceObjectId,
    targetObjectId,
    deletedBackingIds: backingIds,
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

function resolveBackingValue(
  mapping: BackingMapping,
  request: ExecuteRequest,
  userId: string,
): any {
  switch (mapping.kind) {
    case 'parameter': {
      const key = mapping.parameterSourceColumn ?? mapping.parameterName;
      if (!key) return undefined;
      const params = request.parameters ?? {};
      return params[key];
    }
    case 'static':
      return mapping.staticValue ?? null;
    case 'unique_id':
      // Fresh UUID per execution — trumps the wizard's row number,
      // which was only an authoring-time identifier.
      return cryptoRandomUuid();
    case 'current_user':
      return userId;
    case 'property_ref':
      // Not surfaced in the wizard yet — would reference source/target
      // properties. Skip silently for now so rows that slipped through
      // don't break execution.
      return undefined;
    default:
      return undefined;
  }
}

function cryptoRandomUuid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return (crypto as any).randomUUID();
  }
  // RFC 4122 v4 fallback (only hit in non-modern runtimes).
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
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
