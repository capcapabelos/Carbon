// lib/workers/lakehouse/canary-scheduler.ts
//
// Scheduled lakehouse parity canary (Stage 0b · P2). Runs runCanary() on a cron,
// recording sustained parity evidence to lakehouse_read_parity and surfacing real
// mismatches + wedged datasets in the logs. OPT-IN via ENABLE_LAKEHOUSE_CANARY —
// off by default, like the Iceberg dual-write poller.

import * as cron from 'node-cron';
import { workerLogger } from '@/lib/logger';
import { runCanary } from '@/lib/lakehouse/canary';

let task: ReturnType<typeof cron.schedule> | null = null;

async function runCycle(): Promise<void> {
  const s = await runCanary({ limit: 50, spotCheck: true });
  if (s.realMismatches > 0) {
    workerLogger.error(
      { realMismatches: s.realMismatches, checked: s.checked },
      '🛰️ [canary] REAL parity mismatches — caught-up datasets disagree PG↔Iceberg',
    );
  }
  if (s.wedged.length > 0) {
    workerLogger.warn(
      { wedged: s.wedged.length, sample: s.wedged.slice(0, 5) },
      '🛰️ [canary] wedged sync datasets (STRICT readers stay pinned to Postgres)',
    );
  }
  workerLogger.info(
    { checked: s.checked, ok: s.ok, lagging: s.lagging, realMismatches: s.realMismatches, wedged: s.wedged.length },
    '🛰️ [canary] cycle complete',
  );
}

export function startCanaryScheduler(cronExpression: string = '*/15 * * * *'): void {
  if (task) {
    workerLogger.warn({}, '[canary] scheduler already running');
    return;
  }
  task = cron.schedule(
    cronExpression,
    () => {
      runCycle().catch((e) => workerLogger.error({ error: e.message }, '[canary] cycle error'));
    },
    { timezone: 'UTC' },
  );
  workerLogger.info({ cronExpression }, '🛰️ [canary] scheduler started');
}

export function stopCanaryScheduler(): void {
  if (task) {
    task.stop();
    task = null;
    workerLogger.info({}, '🛰️ [canary] scheduler stopped');
  }
}
