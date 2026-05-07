// lib/executors/services/wait.executor.ts
// ============================================================================
// Wait Executor — pauses execution for a short interval (<= 60s)
// In-memory only — no external API, no credentials required
//
// Long waits (> 60s), specificTime and webhook resume require a pause/resume
// engine that persists job state and rehydrates it on a scheduled trigger.
// Until that engine exists, those modes return an explanatory error so users
// don't silently get a no-op.
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse } from '../types';

const MAX_INLINE_WAIT_MS = 60_000;

const UNIT_TO_MS: Record<string, number> = {
  seconds: 1_000,
  minutes: 60_000,
  hours:   3_600_000,
  days:    86_400_000,
};

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('Wait aborted'));
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(new Error('Wait aborted'));
    }, { once: true });
  });
}

export const waitExecutor: ServiceExecutor = {
  name: 'Wait',

  supportedOperations: ['wait:pause'],
  supportedContracts: ['stepped'],

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { parameters } = request;

    try {
      const resume: 'timeInterval' | 'specificTime' | 'webhook' = parameters.resume || 'timeInterval';

      if (resume === 'specificTime' || resume === 'webhook') {
        return {
          success: false,
          error: `Wait mode '${resume}' requires the pause/resume engine, which is not yet available. Use 'timeInterval' with a duration <= 60s, or use a Schedule trigger for longer waits.`,
        };
      }

      const amount = Number(parameters.amount ?? 0);
      const unit: string = parameters.unit || 'seconds';
      const unitMs = UNIT_TO_MS[unit];

      if (!unitMs) {
        return { success: false, error: `Unknown wait unit: ${unit}` };
      }
      if (!Number.isFinite(amount) || amount < 0) {
        return { success: false, error: `Wait amount must be a non-negative number, got: ${parameters.amount}` };
      }

      const totalMs = Math.round(amount * unitMs);

      if (totalMs > MAX_INLINE_WAIT_MS) {
        const seconds = Math.round(totalMs / 1000);
        return {
          success: false,
          error: `Wait of ${seconds}s exceeds the max inline wait (${MAX_INLINE_WAIT_MS / 1000}s). Long waits require the pause/resume engine; use a Schedule trigger instead.`,
        };
      }

      const startedAt = Date.now();
      await sleep(totalMs);
      const elapsedMs = Date.now() - startedAt;

      return {
        success: true,
        data: {
          waited: true,
          amount,
          unit,
          totalMs,
          elapsedMs,
          inputData: parameters.inputData ?? null,
        },
        meta: { resume, totalMs },
      };
    } catch (err: any) {
      return { success: false, error: `Wait node error: ${err.message}` };
    }
  },
};
