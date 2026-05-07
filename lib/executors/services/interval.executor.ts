// lib/executors/services/interval.executor.ts
// ============================================================================
// Interval Executor — returns current timestamp payload at each invocation
//
// This node is a TRIGGER — it doesn't do work itself. The actual scheduling
// is handled by lib/triggers/adapters (polling mode with configurable interval).
// When the BullMQ job fires, this executor returns the trigger payload.
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse } from '../types';

// Interval presets in milliseconds
const INTERVAL_PRESETS: Record<string, number> = {
  '1s':  1_000,
  '5s':  5_000,
  '10s': 10_000,
  '30s': 30_000,
  '1m':  60_000,
  '5m':  300_000,
  '15m': 900_000,
  '30m': 1_800_000,
  '1h':  3_600_000,
};

export const intervalExecutor: ServiceExecutor = {
  name: 'Interval',

  supportedOperations: ['interval:trigger'],
  supportedContracts: ['stepped'],

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { parameters } = request;

    try {
      const intervalPreset: string = parameters.interval || '1m';
      const customInterval: number = parameters.customInterval ?? 0;

      // Resolve interval in ms
      const intervalMs = customInterval > 0
        ? customInterval
        : (INTERVAL_PRESETS[intervalPreset] ?? 60_000);

      const now = new Date();

      return {
        success: true,
        data: {
          timestamp: now.toISOString(),
          timestampMs: now.getTime(),
          interval: intervalPreset,
          intervalMs,
          // Fields useful for downstream nodes
          year:    now.getFullYear(),
          month:   now.getMonth() + 1,
          day:     now.getDate(),
          hour:    now.getHours(),
          minute:  now.getMinutes(),
          second:  now.getSeconds(),
          weekday: now.toLocaleDateString('en-US', { weekday: 'long' }),
        },
        meta: { intervalMs, triggeredAt: now.toISOString() },
      };
    } catch (err: any) {
      return { success: false, error: `Interval node error: ${err.message}` };
    }
  },
};
