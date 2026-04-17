// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/background.ts
//
// Tier-3 entry point: enqueues a streaming action type execution on
// the BullMQ `ACTION_TYPE_EXECUTION` queue so the HTTP request that
// triggered it can return immediately without blocking.
//
// The row inside `action_type_executions` is created here, BEFORE
// the job is dispatched, so the UI can start polling progress from
// the History tab the moment the wrapper returns.
// ═══════════════════════════════════════════════════════════════════

import type { ResolvedCredentials } from '../types';
import type { LoadedActionType } from './types';
import { getActionTypeExecutionQueue } from '@/lib/queues/definitions';
import { beginExecution } from './persist';

// ── Job payload — MUST be serializable, lives in Redis ────────────

export interface ActionTypeJobData {
  actionTypeId: string;
  workspaceId: string;
  userId: string;
  executionRowId: string;

  /** Pre-resolved credentials.  Travel via Redis — same pattern as the
   *  canvas-execution-worker uses today. */
  credentials: ResolvedCredentials;

  /** Merged executor parameters (after input mapping + form params). */
  parameters: Record<string, any>;

  /** Estimated total from the size probe, if available. */
  totalEstimated: number | null;

  enqueuedAt: string;
}

export interface BackgroundEnqueueResult {
  executionRowId: string | null;
  jobId: string | null;
  enqueued: boolean;
  error?: string;
}

/**
 * Create the audit row up-front + enqueue a worker job.
 * Returns the row id so the caller can surface it in the response
 * meta and the UI can poll /api/actiontypes/executions?id=... for
 * progress.
 */
export async function enqueueBackgroundExecution(
  loaded: LoadedActionType,
  ctx: {
    workspaceId: string;
    userId: string;
    executionId?: string;
    credentials: ResolvedCredentials;
    parameters: Record<string, any>;
    totalEstimated: number | null;
  },
): Promise<BackgroundEnqueueResult> {
  const handle = await beginExecution(loaded, {
    workspaceId: ctx.workspaceId,
    userId:      ctx.userId,
    executionId: ctx.executionId,
  });

  if (!handle.rowId) {
    return { executionRowId: null, jobId: null, enqueued: false, error: 'Failed to create execution row' };
  }

  try {
    const queue = getActionTypeExecutionQueue();
    const jobData: ActionTypeJobData = {
      actionTypeId:   loaded.record.id,
      workspaceId:    ctx.workspaceId,
      userId:         ctx.userId,
      executionRowId: handle.rowId,
      credentials:    ctx.credentials,
      parameters:     ctx.parameters,
      totalEstimated: ctx.totalEstimated,
      enqueuedAt:     new Date().toISOString(),
    };
    const job = await queue.add(
      `action-type:${loaded.record.id}:${handle.rowId}`,
      jobData,
      { jobId: handle.rowId },
    );
    return {
      executionRowId: handle.rowId,
      jobId: job.id ?? handle.rowId,
      enqueued: true,
    };
  } catch (err: any) {
    return {
      executionRowId: handle.rowId,
      jobId: null,
      enqueued: false,
      error: err?.message || 'Queue unavailable',
    };
  }
}
