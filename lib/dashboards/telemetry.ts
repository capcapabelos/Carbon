// lib/dashboards/telemetry.ts
/**
 * Dashboard telemetry — client-safe, never-throws, batched.
 *
 * Four event kinds flow through a single queue:
 *   render | query | error | save
 *
 * Transport:
 *   - Regular flush every 5s or when the queue reaches 50 events, via
 *     fetch(keepalive: true).
 *   - On `visibilitychange: hidden`, flush via `navigator.sendBeacon` so
 *     events survive tab-close and navigation.
 *
 * Every render/query/error event carries `sourceKind` — the ontological
 * dimension (`ontology_backed` | `raw_dataset` | `none`) — so metrics can
 * split adoption of the differentiator path from the day-0 of this module.
 * See: memory/project_dashboards_differentiator.md
 *
 * This module is import-safe server-side: module-level side effects
 * (setTimeout, event listeners) are guarded by runtime checks.
 */

import type { DashboardDataset, DashboardWidget } from '@/components/workspace/tabs/dashboards/builder/types';

// ============================================================================
// TYPES
// ============================================================================

export type TelemetryStatus = 'success' | 'error' | 'loading';
export type SourceKind = 'ontology_backed' | 'raw_dataset' | 'sql_query' | 'none';
export type ErrorScope = 'widget' | 'builder' | 'save';

type BaseEvent = {
  ts: number;
  dashboardId?: string;
  userId?: string;
};

export type RenderEvent = BaseEvent & {
  kind: 'render';
  widgetId: string;
  widgetType: string;
  sourceKind: SourceKind;
  status: TelemetryStatus;
  durationMs?: number;
};

export type QueryEvent = BaseEvent & {
  kind: 'query';
  widgetId: string;
  widgetType: string;
  sourceKind: SourceKind;
  durationMs: number;
  rowCount: number;
  error?: string;
};

export type ErrorEvent = BaseEvent & {
  kind: 'error';
  scope: ErrorScope;
  errorId: string;
  message: string;
  stack?: string;
  widgetId?: string;
  widgetType?: string;
  sourceKind?: SourceKind;
};

export type SaveEvent = BaseEvent & {
  kind: 'save';
  durationMs: number;
  status: TelemetryStatus;
  failureMode?: string;
};

export type CrossFilterAction = 'apply' | 'replace' | 'clear';

export type CrossFilterEvent = BaseEvent & {
  kind: 'crossFilter';
  widgetId: string;
  widgetType: string;
  sourceKind: SourceKind;
  field: string;
  action: CrossFilterAction;
};

export type TelemetryEvent = RenderEvent | QueryEvent | ErrorEvent | SaveEvent | CrossFilterEvent;

// ============================================================================
// QUEUE
// ============================================================================

const QUEUE: TelemetryEvent[] = [];
const FLUSH_INTERVAL_MS = 5_000;
const MAX_BATCH_SIZE = 50;
const ENDPOINT = '/api/dashboards/telemetry';

let flushTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleFlush(): void {
  if (flushTimer) return;
  flushTimer = setTimeout(() => { flush(false); }, FLUSH_INTERVAL_MS);
}

function enqueue(event: TelemetryEvent): void {
  QUEUE.push(event);
  if (QUEUE.length >= MAX_BATCH_SIZE) {
    void flush(false);
  } else {
    scheduleFlush();
  }
}

async function flush(useBeacon: boolean): Promise<void> {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (QUEUE.length === 0) return;
  const batch = QUEUE.splice(0, QUEUE.length);
  const body = JSON.stringify({ events: batch });

  try {
    if (useBeacon && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([body], { type: 'application/json' });
      navigator.sendBeacon(ENDPOINT, blob);
      return;
    }
    if (typeof fetch === 'undefined') return;
    await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    });
  } catch {
    // Never throw: telemetry must never degrade the app.
  }
}

// Auto-flush on tab hide so in-flight events survive navigation.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flush(true);
  });
}

// ============================================================================
// HELPERS
// ============================================================================

/**
 * Ontological dimension of the widget's data path. Preserve this label
 * on every event so Fase 5 can measure differentiator adoption with
 * historical data already in Prometheus.
 */
export function deriveSourceKind(dataset: DashboardDataset | undefined): SourceKind {
  if (!dataset) return 'none';
  if (dataset.type === 'query') return 'sql_query';
  if (dataset.sourceType === 'object_type') return 'ontology_backed';
  return 'raw_dataset';
}

function now(): number { return Date.now(); }

function newErrorId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `err-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

// ============================================================================
// PUBLIC API — granular trackers
// ============================================================================

export function trackRender(input: {
  widget: DashboardWidget;
  dataset: DashboardDataset | undefined;
  status: TelemetryStatus;
  durationMs?: number;
  dashboardId?: string;
  userId?: string;
}): void {
  enqueue({
    kind: 'render',
    ts: now(),
    widgetId: input.widget.id,
    widgetType: input.widget.type,
    sourceKind: deriveSourceKind(input.dataset),
    status: input.status,
    durationMs: input.durationMs,
    dashboardId: input.dashboardId,
    userId: input.userId,
  });
}

export function trackQuery(input: {
  widget: DashboardWidget;
  dataset: DashboardDataset | undefined;
  durationMs: number;
  rowCount: number;
  error?: string;
  dashboardId?: string;
  userId?: string;
}): void {
  enqueue({
    kind: 'query',
    ts: now(),
    widgetId: input.widget.id,
    widgetType: input.widget.type,
    sourceKind: deriveSourceKind(input.dataset),
    durationMs: input.durationMs,
    rowCount: input.rowCount,
    error: input.error,
    dashboardId: input.dashboardId,
    userId: input.userId,
  });
}

/**
 * Returns the generated errorId so UIs can surface it (Copy Error ID
 * in widget/builder fallbacks) — engineers search that ID in Sentry.
 */
export function trackError(input: {
  scope: ErrorScope;
  error: Error;
  widgetId?: string;
  widgetType?: string;
  sourceKind?: SourceKind;
  dashboardId?: string;
  userId?: string;
}): string {
  const errorId = newErrorId();
  enqueue({
    kind: 'error',
    ts: now(),
    scope: input.scope,
    errorId,
    message: input.error.message,
    stack: input.error.stack,
    widgetId: input.widgetId,
    widgetType: input.widgetType,
    sourceKind: input.sourceKind,
    dashboardId: input.dashboardId,
    userId: input.userId,
  });
  return errorId;
}

export function trackCrossFilter(input: {
  widget: DashboardWidget;
  dataset: DashboardDataset | undefined;
  field: string;
  action: CrossFilterAction;
  dashboardId?: string;
  userId?: string;
}): void {
  enqueue({
    kind: 'crossFilter',
    ts: now(),
    widgetId: input.widget.id,
    widgetType: input.widget.type,
    sourceKind: deriveSourceKind(input.dataset),
    field: input.field,
    action: input.action,
    dashboardId: input.dashboardId,
    userId: input.userId,
  });
}

export function trackSave(input: {
  dashboardId: string;
  durationMs: number;
  status: TelemetryStatus;
  failureMode?: string;
  userId?: string;
}): void {
  enqueue({
    kind: 'save',
    ts: now(),
    dashboardId: input.dashboardId,
    durationMs: input.durationMs,
    status: input.status,
    failureMode: input.failureMode,
    userId: input.userId,
  });
}

// ============================================================================
// TEST HELPERS
// ============================================================================

/** Force a flush. Use in tests only. */
export function __flushTelemetry(): Promise<void> {
  return flush(false);
}

/** Clear the queue without sending. Use in tests only. */
export function __clearTelemetryQueue(): void {
  QUEUE.splice(0, QUEUE.length);
  if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
}
