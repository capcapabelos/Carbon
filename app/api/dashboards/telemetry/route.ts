// app/api/dashboards/telemetry/route.ts
/**
 * Dashboard client telemetry sink
 *
 * POST batches of client-emitted events (render, query, error, save) and
 * fans them out to:
 *   - Prometheus counters/histograms (labelled by `source_kind` for the
 *     ontological adoption dimension)
 *   - Sentry (only for `error` events — everything else stays in metrics
 *     to avoid alert fatigue)
 *   - Structured log (pino) as an auditable replay channel
 *
 * Never-throws per event: a malformed event is dropped individually so a
 * single bad record cannot poison the whole batch.
 *
 * Body shape:  { events: TelemetryEvent[] }
 * Response:    { ok: boolean, accepted: number, dropped: number }
 */

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import {
  recordDashboardWidgetRender,
  recordDashboardQuery,
  recordDashboardQueryError,
  recordDashboardClientError,
  recordDashboardSave,
  recordDashboardCrossFilter,
} from '@/lib/monitoring';
import { captureApiError } from '@/lib/monitoring/sentry';
import { logger } from '@/lib/logger';

const routeLogger = logger.child({ component: 'api-dashboards-telemetry' });

const MAX_EVENTS_PER_BATCH = 100;
const MAX_MESSAGE_LENGTH = 2_000;
const MAX_STACK_LENGTH = 8_000;

function classifyQueryError(msg: string): string {
  const m = (msg || '').toLowerCase();
  if (/timeout|abort/.test(m)) return 'timeout';
  if (/syntax|parse/.test(m)) return 'sql_syntax';
  if (/permission|forbidden|unauthorized|not allowed/.test(m)) return 'auth';
  if (/not found|does not exist/.test(m)) return 'not_found';
  if (/network|failed to fetch|connection/.test(m)) return 'network';
  if (/malformed|invalid response/.test(m)) return 'malformed';
  return 'other';
}

function truncate(s: string | undefined, max: number): string | undefined {
  if (!s) return s;
  return s.length > max ? s.slice(0, max) + '…[truncated]' : s;
}

export async function POST(request: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON' }, { status: 400 });
  }

  const raw = (body as { events?: unknown })?.events;
  const events: any[] = Array.isArray(raw) ? raw.slice(0, MAX_EVENTS_PER_BATCH) : [];

  let accepted = 0;
  let dropped = 0;

  for (const ev of events) {
    try {
      const widgetType: string = typeof ev?.widgetType === 'string' ? ev.widgetType : 'unknown';
      const sourceKind: string = typeof ev?.sourceKind === 'string' ? ev.sourceKind : 'none';

      switch (ev?.kind) {
        case 'render': {
          const status = typeof ev.status === 'string' ? ev.status : 'unknown';
          recordDashboardWidgetRender(widgetType, sourceKind, status);
          accepted++;
          break;
        }

        case 'query': {
          const durationMs = Number(ev.durationMs) || 0;
          const rowCount = Number(ev.rowCount) || 0;
          recordDashboardQuery(widgetType, sourceKind, durationMs / 1000);
          if (ev.error) {
            recordDashboardQueryError(widgetType, sourceKind, classifyQueryError(String(ev.error)));
          }
          // Row count is not in a metric (cardinality) — surfaced in logs only.
          routeLogger.debug({ widgetType, sourceKind, durationMs, rowCount }, 'widget query');
          accepted++;
          break;
        }

        case 'error': {
          const scope = typeof ev.scope === 'string' ? ev.scope : 'unknown';
          recordDashboardClientError(scope, widgetType, sourceKind);

          const message = truncate(typeof ev.message === 'string' ? ev.message : 'Dashboard client error', MAX_MESSAGE_LENGTH) || 'Dashboard client error';
          const errorId = typeof ev.errorId === 'string' ? ev.errorId : undefined;

          routeLogger.error({
            errorId,
            scope,
            message,
            widgetId: ev.widgetId,
            widgetType,
            sourceKind,
            dashboardId: ev.dashboardId,
            userId: ev.userId,
          }, 'dashboard client error');

          const syntheticError = new Error(message);
          syntheticError.name = `DashboardError[${scope}]`;
          if (ev.stack) syntheticError.stack = truncate(String(ev.stack), MAX_STACK_LENGTH);

          captureApiError(syntheticError, {
            service: 'dashboards',
            endpoint: `client:${scope}`,
            errorId,
            widgetId: ev.widgetId,
            widgetType,
            sourceKind,
            dashboardId: ev.dashboardId,
            userId: ev.userId,
          });
          accepted++;
          break;
        }

        case 'save': {
          const status = typeof ev.status === 'string' ? ev.status : 'unknown';
          const durationMs = Number(ev.durationMs) || 0;
          const failureMode = typeof ev.failureMode === 'string' ? ev.failureMode : undefined;
          recordDashboardSave(status, durationMs / 1000, failureMode);
          if (status === 'error') {
            routeLogger.warn({
              dashboardId: ev.dashboardId,
              failureMode,
              userId: ev.userId,
            }, 'dashboard save failed');
          }
          accepted++;
          break;
        }

        case 'crossFilter': {
          const action = typeof ev.action === 'string' ? ev.action : 'apply';
          recordDashboardCrossFilter(widgetType, sourceKind, action);
          accepted++;
          break;
        }

        default:
          dropped++;
      }
    } catch (err) {
      dropped++;
      routeLogger.warn({ err, event: ev }, 'failed to process telemetry event');
    }
  }

  return NextResponse.json({ ok: true, accepted, dropped });
}
