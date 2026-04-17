// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/persist.ts
//
// Appends an ActionTypeExecutionReport to the `action_type_executions`
// audit table.  Failures to persist are LOGGED but NEVER thrown — the
// execution result is the user-facing contract, the audit is a side
// concern.  We denormalise a few counters so the UI can query them
// cheaply without scanning the jsonb.
// ═══════════════════════════════════════════════════════════════════

import { supabaseRLS } from '@/lib/db/supabase-rls';
import type { ActionTypeExecutionReport, LoadedActionType, OtSyncResult } from './types';

interface PersistContext {
  workspaceId: string;
  userId: string;
  loaded: LoadedActionType | null;
  executionId?: string;
  succeeded: boolean;
  error?: string | null;
  report: ActionTypeExecutionReport;
}

export interface StreamingExecutionHandle {
  /** DB row id — use with updateProgress / finalize. */
  rowId: string | null;
}

/**
 * Start a streaming execution row up-front so the UI can observe
 * progress while batches run.  Returns the row id used by
 * updateProgress / finalize; null on failure (persistence is
 * best-effort — never blocks execution).
 */
export async function beginExecution(
  loaded: LoadedActionType,
  ctx: {
    workspaceId: string;
    userId: string;
    executionId?: string;
  },
): Promise<StreamingExecutionHandle> {
  try {
    const { data, error } = await supabaseRLS
      .from('action_type_executions')
      .insert({
        workspace_id:          ctx.workspaceId,
        action_type_id:        loaded.record.id,
        target_object_type_id: loaded.ot?.id ?? null,
        executed_by:           ctx.userId,
        execution_id:          ctx.executionId ?? null,
        service:               loaded.config.service,
        resource:              loaded.config.resource,
        operation:             loaded.config.operation,
        succeeded:             false,
        report:                { progress: { status: 'running' } },
      })
      .select('id')
      .single();
    if (error) {
      console.error('[ActionType persist] begin failed:', error.message);
      return { rowId: null };
    }
    return { rowId: data?.id ?? null };
  } catch (err: any) {
    console.error('[ActionType persist] begin unexpected:', err?.message || err);
    return { rowId: null };
  }
}

export interface ProgressSnapshot {
  pagesProcessed: number;
  itemsProduced:  number;
  totalEstimated: number | null;
  sync:           OtSyncResult;
  elapsedMs:      number;
}

/**
 * Best-effort partial update of a running execution row — never
 * throws.  Called between batches so the UI can render a progress
 * bar.
 */
export async function updateProgress(
  rowId: string | null,
  snapshot: ProgressSnapshot,
): Promise<void> {
  if (!rowId) return;
  try {
    await supabaseRLS
      .from('action_type_executions')
      .update({
        items_produced:   snapshot.itemsProduced,
        objects_upserted: snapshot.sync.upserted,
        objects_updated:  snapshot.sync.updated,
        objects_skipped:  snapshot.sync.skipped,
        error_count:      snapshot.sync.errors.length,
        duration_ms:      snapshot.elapsedMs,
        report: {
          progress: {
            status:          'running',
            pagesProcessed:  snapshot.pagesProcessed,
            itemsProduced:   snapshot.itemsProduced,
            totalEstimated:  snapshot.totalEstimated,
            upserted:        snapshot.sync.upserted,
            updated:         snapshot.sync.updated,
            skipped:         snapshot.sync.skipped,
            errors:          snapshot.sync.errors.length,
            elapsedMs:       snapshot.elapsedMs,
          },
        },
      })
      .eq('id', rowId);
  } catch (err: any) {
    console.error('[ActionType persist] progress failed:', err?.message || err);
  }
}

/**
 * Finalize a streaming execution row with the full report and
 * denormalised counters.  Best-effort — never throws.
 */
export async function finalizeExecution(
  rowId: string | null,
  ctx: PersistContext,
): Promise<void> {
  if (!rowId) {
    // No row to update — fall back to insert (non-streaming path or
    // streaming begin failed).
    await persistExecutionReport(ctx);
    return;
  }
  try {
    const counters = computeCounters(ctx.report);
    const { error } = await supabaseRLS
      .from('action_type_executions')
      .update({
        succeeded:        ctx.succeeded,
        error:            ctx.error ?? null,
        items_produced:   counters.items_produced,
        objects_upserted: counters.objects_upserted,
        objects_updated:  counters.objects_updated,
        objects_skipped:  counters.objects_skipped,
        error_count:      counters.error_count,
        duration_ms:      counters.duration_ms,
        report:           ctx.report,
      })
      .eq('id', rowId);
    if (error) console.error('[ActionType persist] finalize failed:', error.message);
  } catch (err: any) {
    console.error('[ActionType persist] finalize unexpected:', err?.message || err);
  }
}

// ============================================================================
// Shared helpers
// ============================================================================

function computeCounters(report: ActionTypeExecutionReport) {
  const sync = report.otSync;
  return {
    items_produced:   Array.isArray(report.serviceResponse?.data) ? report.serviceResponse.data.length
                      : (sync ? sync.upserted + sync.updated + sync.skipped + sync.errors.length : 0),
    objects_upserted: sync?.upserted ?? 0,
    objects_updated:  sync?.updated  ?? 0,
    objects_skipped:  sync?.skipped  ?? 0,
    error_count:      sync?.errors.length ?? 0,
    duration_ms:      report.timing?.totalMs ?? 0,
  };
}

/**
 * Best-effort write — never throws.  Returns true if persisted.
 */
export async function persistExecutionReport(ctx: PersistContext): Promise<boolean> {
  try {
    const { loaded, report } = ctx;
    const counters = computeCounters(report);

    const row = {
      workspace_id:          ctx.workspaceId,
      action_type_id:        report.actionTypeId,
      target_object_type_id: loaded?.ot?.id ?? null,
      executed_by:           ctx.userId,
      execution_id:          ctx.executionId ?? null,
      service:               report.service,
      resource:              report.resource,
      operation:             report.operation,
      succeeded:             ctx.succeeded,
      error:                 ctx.error ?? null,
      ...counters,
      report,
    };

    const { error } = await supabaseRLS
      .from('action_type_executions')
      .insert(row);

    if (error) {
      console.error('[ActionType persist] failed:', error.message);
      return false;
    }
    return true;
  } catch (err: any) {
    console.error('[ActionType persist] unexpected:', err?.message || err);
    return false;
  }
}
