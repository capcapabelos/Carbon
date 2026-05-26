'use client';

// lib/ml/runs/use-cancel-run.ts
//
// Mutation hook for `DELETE /api/ml/runs/:runId`. Wraps the cancel
// endpoint so the Overview's PhaseTimeline can fire a click → cancel
// flow with one call, with optimistic invalidation of the detail
// query and the workspace runs list.

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { keys } from '@/lib/query/keys';

interface CancelRunResponse {
  run: {
    id: string;
    status: 'cancelled';
    error: string | null;
    error_code: string | null;
    finished_at: string | null;
    duration_ms: number | null;
  };
}

export class CancelRunError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'CancelRunError';
  }
}

/**
 * Pure fetcher — exported so tests can exercise the wire contract
 * without mounting a hook.
 */
export async function cancelRun(runId: string): Promise<CancelRunResponse['run']> {
  const res = await fetch(`/api/ml/runs/${encodeURIComponent(runId)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({} as any));
    throw new CancelRunError(
      typeof body?.error === 'string' ? body.error : 'cancel_failed',
      typeof body?.message === 'string'
        ? body.message
        : typeof body?.status === 'string'
          ? `Run already terminal (status: ${body.status})`
          : `HTTP ${res.status}`,
      res.status,
    );
  }
  const body = (await res.json()) as CancelRunResponse;
  return body.run;
}

/**
 * React Query mutation. On success, invalidates the run detail +
 * workspace runs list keys so the UI refreshes without forcing the
 * caller to refetch.
 */
export function useCancelRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: cancelRun,
    onSuccess: (_data, runId) => {
      qc.invalidateQueries({ queryKey: keys.ml.runs.detail(runId) });
      // Lists are status-filtered; widening to the whole runs subtree
      // is the cheap correct thing here.
      qc.invalidateQueries({ queryKey: keys.ml.runs.all });
    },
  });
}
