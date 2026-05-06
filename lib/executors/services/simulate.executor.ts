// lib/executors/services/simulate.executor.ts
// ============================================================================
// Simulate Executor — generates mock/test data or introduces delays
// Useful for: testing workflows without real API calls, load testing,
// placeholder nodes while waiting for real integrations
// In-memory only — no external API, no credentials required
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse } from '../types';

// Sample data generators
const SAMPLE_NAMES  = ['Alice Johnson', 'Bob Smith', 'Carol Williams', 'David Brown', 'Eva Martinez'];
const SAMPLE_EMAILS = ['alice@example.com', 'bob@example.com', 'carol@example.com', 'david@example.com', 'eva@example.com'];
const SAMPLE_STATUSES = ['active', 'inactive', 'pending', 'suspended'];
const SAMPLE_COMPANIES = ['Acme Corp', 'Globex', 'Initech', 'Umbrella Ltd', 'Hooli'];

function randomItem<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function randomInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function generateRecord(index: number): Record<string, any> {
  return {
    id:        `sim_${String(index + 1).padStart(4, '0')}`,
    name:      SAMPLE_NAMES[index % SAMPLE_NAMES.length],
    email:     SAMPLE_EMAILS[index % SAMPLE_EMAILS.length],
    company:   randomItem(SAMPLE_COMPANIES),
    status:    randomItem(SAMPLE_STATUSES),
    score:     randomInt(0, 100),
    createdAt: new Date(Date.now() - randomInt(0, 30) * 86400000).toISOString(),
    tags:      Array.from({ length: randomInt(1, 3) }, (_, i) => `tag_${i + 1}`),
    metadata:  { source: 'simulate', index },
  };
}

export const simulateExecutor: ServiceExecutor = {
  name: 'Simulate',

  supportedOperations: [
    'simulate:returnCustomData',
    'simulate:randomData',
    'simulate:delay',
  ],
  supportedContracts: ['stepped'],

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { parameters } = request;

    try {
      const mode: 'returnCustomData' | 'randomData' | 'delay' =
        parameters.mode || 'randomData';

      // ── Delay mode — sleep for N ms ────────────────────────────────────
      if (mode === 'delay') {
        const delayMs: number = Math.min(parameters.delayMs ?? 500, 30_000); // cap at 30s
        await new Promise(resolve => setTimeout(resolve, delayMs));
        return {
          success: true,
          data: {
            delayed: true,
            delayMs,
            timestamp: new Date().toISOString(),
          },
          meta: { mode: 'delay', delayMs },
        };
      }

      // ── Return custom data ─────────────────────────────────────────────
      if (mode === 'returnCustomData') {
        let customData: any;
        const rawData = parameters.customData;

        if (typeof rawData === 'string') {
          try { customData = JSON.parse(rawData); }
          catch { customData = rawData; }
        } else {
          customData = rawData ?? {};
        }

        return {
          success: true,
          data: customData,
          meta: { mode: 'returnCustomData' },
        };
      }

      // ── Random data mode (default) ─────────────────────────────────────
      const count: number = Math.min(Math.max(1, parameters.count ?? 5), 100);
      const items = Array.from({ length: count }, (_, i) => generateRecord(i));

      return {
        success: true,
        data: items,
        meta: { mode: 'randomData', itemCount: count },
      };
    } catch (err: any) {
      return { success: false, error: `Simulate node error: ${err.message}` };
    }
  },
};
