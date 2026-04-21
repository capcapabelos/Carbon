// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/ot-sync.ts
//
// Writes resolved output items to the `objects` table using PK
// identity for upsert semantics.
//
// Strategy:
//   1. Build the row payloads, dedupe within the batch by the
//      onConflict key (last-write-wins within a single sync call).
//   2. Attempt a SINGLE bulk upsert — one HTTP round-trip per batch.
//      This is ~200× faster than per-row upserts at 500 rows/page.
//   3. If the bulk call fails (transport error, constraint violation
//      on one row, etc.) fall back to per-row upserts for isolation
//      so we can report exactly which rows failed.
//
// Invariants preserved:
//   • Memory bounded to the passed batch.
//   • Raw response preserved in metadata.external_source per row.
//   • Errors never abort the sync — they accumulate in `errors[]`.
// ═══════════════════════════════════════════════════════════════════

import { supabaseRLS } from '@/lib/db/supabase-rls';
import { emitOntologyChange } from '@/lib/chains';
import type { ExecutionContext } from '@/lib/observability';
import { contractBehavior } from './contract';
import type {
  LoadedActionType,
  OtSyncResult,
  ResolvedOutputItem,
} from './types';

// ── Internal row shape fed to Supabase.upsert ─────────────────────

interface PreparedRow {
  conflictKey: string;
  raw: any;                  // original response row (for error reports)
  row: {
    object_type_id: string;
    workspace_id: string;
    user_id: string;
    name: string;
    primary_key: string;
    properties: Record<string, any>;
    status: string;
    created_by: string;
    metadata: Record<string, any>;
    /** Fase 2 — idempotency key de la ejecución que escribe este row. */
    source_idempotency_key: string | null;
  };
}

// ============================================================================
// PUBLIC API
// ============================================================================

export interface SyncContext {
  workspaceId: string;
  userId: string;
  /** Fase 2 — idempotency key de la ejecución que dispara este sync.
   *  Se persiste en cada row como `source_idempotency_key` para
   *  auditoría y futura optimización skip-upsert. */
  sourceIdempotencyKey?: string | null;

  // ── Fase 6 — chain context (optional) ──────────────────────────
  /** action_type.id que causó la mutación (typically loaded.record.id). */
  actionTypeId?: string;
  /** Execution ACTUAL — downstream triggers verán esto como upstream. */
  executionId?: string;
  /** Root de la cadena (propagado desde el wrapper). */
  rootExecutionId?: string;
  /** Trace raíz (propagado desde el wrapper). */
  rootTraceId?: string;
  /** Profundidad de ESTA ejecución (downstream será depth+1). */
  depth?: number;
  /** Context de observabilidad para emitir `ontology.changed` phase. */
  obsContext?: ExecutionContext;
}

export async function syncOutputToOntology(
  loaded: LoadedActionType,
  items: ResolvedOutputItem[],
  ctx: SyncContext,
): Promise<OtSyncResult> {
  const result: OtSyncResult = { upserted: 0, updated: 0, skipped: 0, errors: [] };

  // Fase 8.4 — defensa en profundidad. El caller (index.ts paso 8)
  // ya gatea con contractBehavior.syncsToOt, pero duplicamos aquí el
  // check para que cualquier llamada fuera del pipeline no escriba a
  // OT si el contract no lo permite (outbound/stepped).
  if (!contractBehavior(loaded.contract).syncsToOt) return result;

  if (!loaded.ot) return result;

  // ── 1. Build + dedupe rows ──────────────────────────────────────
  const prepared = buildRows(loaded, items, ctx, result);
  if (prepared.length === 0) return result;

  // ── 2. Attempt bulk upsert (+ emit ontology.changed per row) ────
  const bulkOk = await tryBulkUpsert(prepared, result, loaded, ctx);
  if (bulkOk) return result;

  // ── 3. Fallback: per-row isolation (+ emit per row) ─────────────
  await fallbackPerRow(prepared, result, loaded, ctx);
  return result;
}

// ============================================================================
// INTERNAL
// ============================================================================

function buildRows(
  loaded: LoadedActionType,
  items: ResolvedOutputItem[],
  ctx: { workspaceId: string; userId: string; sourceIdempotencyKey?: string | null },
  result: OtSyncResult,
): PreparedRow[] {
  const ot = loaded.ot!;
  const titleCol = ot.titleColumn;
  const byKey = new Map<string, PreparedRow>();

  for (const item of items) {
    if (!item.identity) { result.skipped++; continue; }

    const primaryKey = String(item.identity.value);
    if (!primaryKey) { result.skipped++; continue; }

    const name = titleCol && item.properties[titleCol] != null
      ? String(item.properties[titleCol])
      : primaryKey;

    const prepared: PreparedRow = {
      conflictKey: `${ot.id}|${ctx.userId}|${primaryKey}`,
      raw: item.raw,
      row: {
        object_type_id: ot.id,
        workspace_id:   ctx.workspaceId,
        user_id:        ctx.userId,
        name,
        primary_key:    primaryKey,
        properties:     item.properties,
        status:         'active',
        created_by:     `action_type:${loaded.record.id}`,
        metadata: {
          external_source: {
            action_type_id:         loaded.record.id,
            action_type_version_id: loaded.version?.id ?? null,
            service:                loaded.config.service,
            resource:               loaded.config.resource,
            operation:              loaded.config.operation,
            synced_at:              new Date().toISOString(),
            idempotency_key:        ctx.sourceIdempotencyKey ?? null,
            raw:                    item.raw,
          },
        },
        source_idempotency_key: ctx.sourceIdempotencyKey ?? null,
      },
    };

    // Dedupe within-batch collisions on the onConflict key.
    byKey.set(prepared.conflictKey, prepared);
  }

  return Array.from(byKey.values());
}

/**
 * Single bulk upsert — one HTTP round-trip for the whole batch.
 * Returns true on success; false means the caller should fall back
 * to per-row so per-row errors can be isolated.
 *
 * Fase 6.4 — emite `ontology.changed` per row exitoso al Redis Stream.
 * Best-effort (emitOntologyChange nunca throws).
 */
async function tryBulkUpsert(
  prepared: PreparedRow[],
  result:   OtSyncResult,
  loaded:   LoadedActionType,
  ctx:      SyncContext,
): Promise<boolean> {
  try {
    const { data, error } = await supabaseRLS
      .from('objects')
      .upsert(prepared.map(p => p.row), { onConflict: 'object_type_id,user_id,primary_key' })
      .select('id, created_at, updated_at');

    if (error) {
      console.error('[ot-sync] bulk upsert failed — falling back to per-row:', {
        message: error.message,
        code:    (error as any).code,
        details: (error as any).details,
        hint:    (error as any).hint,
        batchSize: prepared.length,
      });
      return false;
    }

    // Count upserted vs updated + emit ontology.changed per row.
    // Supabase preserva orden → pair data[i] ↔ prepared[i].
    const rows = data || [];
    const pairable = Math.min(rows.length, prepared.length);
    for (let i = 0; i < pairable; i++) {
      const r = rows[i];
      const p = prepared[i];
      const isUpdate = r?.created_at && r?.updated_at
        ? Math.abs(Date.parse(r.updated_at) - Date.parse(r.created_at)) >= 1000
        : false;

      if (isUpdate) result.updated++;
      else          result.upserted++;

      // Fase 6.4 — emit al Redis Stream (best-effort).
      await emitOntologyChange({
        eventType:           isUpdate ? 'objects.updated' : 'objects.upserted',
        workspaceId:         ctx.workspaceId,
        objectTypeId:        loaded.ot!.id,
        objectId:            r?.id ?? null,
        primaryKey:          p.row.primary_key,
        properties:          p.row.properties,
        actionTypeId:        ctx.actionTypeId        ?? loaded.record.id,
        executedBy:          ctx.userId,
        upstreamExecutionId: ctx.executionId         ?? null,
        rootExecutionId:     ctx.rootExecutionId     ?? null,
        rootTraceId:         ctx.rootTraceId         ?? null,
        depth:               typeof ctx.depth === 'number' ? ctx.depth : 0,
        obsContext:          ctx.obsContext,
      });
    }

    // Silently-skipped rows (delta > 0): contamos como upserted
    // pero NO emitimos (no tenemos su id final → downstream no podría filtrar).
    const delta = prepared.length - rows.length;
    if (delta > 0) result.upserted += delta;
    return true;
  } catch (err: any) {
    console.error('[ot-sync] bulk upsert threw — falling back to per-row:', err?.message || err);
    return false;
  }
}

/**
 * Isolating fallback: per-row upsert so a single bad row doesn't
 * poison the rest of the batch.  Only invoked when the bulk path
 * fails.
 *
 * Fase 6.4 — emite `ontology.changed` per row exitoso.
 */
async function fallbackPerRow(
  prepared: PreparedRow[],
  result:   OtSyncResult,
  loaded:   LoadedActionType,
  ctx:      SyncContext,
) {
  for (const p of prepared) {
    try {
      const { data, error } = await supabaseRLS
        .from('objects')
        .upsert(p.row, { onConflict: 'object_type_id,user_id,primary_key' })
        .select('id, created_at, updated_at')
        .single();

      if (error) {
        if (result.errors.length === 0) {
          console.error('[ot-sync] per-row upsert failed:', {
            message: error.message,
            code:    (error as any).code,
            details: (error as any).details,
            hint:    (error as any).hint,
            primaryKey: p.row.primary_key,
          });
        }
        result.errors.push({ row: p.raw, error: error.message });
        continue;
      }

      const isUpdate = data?.created_at && data?.updated_at
        ? Math.abs(Date.parse(data.updated_at) - Date.parse(data.created_at)) >= 1000
        : false;

      if (isUpdate) result.updated++;
      else          result.upserted++;

      // Fase 6.4 — emit al Redis Stream (best-effort).
      await emitOntologyChange({
        eventType:           isUpdate ? 'objects.updated' : 'objects.upserted',
        workspaceId:         ctx.workspaceId,
        objectTypeId:        loaded.ot!.id,
        objectId:            data?.id ?? null,
        primaryKey:          p.row.primary_key,
        properties:          p.row.properties,
        actionTypeId:        ctx.actionTypeId        ?? loaded.record.id,
        executedBy:          ctx.userId,
        upstreamExecutionId: ctx.executionId         ?? null,
        rootExecutionId:     ctx.rootExecutionId     ?? null,
        rootTraceId:         ctx.rootTraceId         ?? null,
        depth:               typeof ctx.depth === 'number' ? ctx.depth : 0,
        obsContext:          ctx.obsContext,
      });
    } catch (err: any) {
      result.errors.push({ row: p.raw, error: err?.message || 'Unknown upsert error' });
    }
  }
}
