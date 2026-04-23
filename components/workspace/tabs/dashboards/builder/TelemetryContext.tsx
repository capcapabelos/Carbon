// components/workspace/tabs/dashboards/builder/TelemetryContext.tsx
/**
 * Dashboard telemetry context
 *
 * Binds `dashboardId` and `userId` once at the builder root so every
 * call-site inside the builder can emit enriched events without
 * re-passing that context manually.
 *
 * Usage:
 *   <TelemetryProvider dashboardId={dash.id} userId={userId}>
 *     ...builder tree...
 *   </TelemetryProvider>
 *
 *   const { trackRender, trackError } = useDashboardTelemetry();
 *
 * If consumed outside a provider (shouldn't happen in prod), returns a
 * no-op API so components never crash — graceful degradation is the
 * rule for telemetry.
 */

'use client';

import React, { createContext, useContext, useMemo } from 'react';
import * as T from '@/lib/dashboards/telemetry';
import type { DashboardDataset, DashboardWidget } from './types';

export interface DashboardTelemetryAPI {
  trackRender: (
    widget: DashboardWidget,
    dataset: DashboardDataset | undefined,
    status: T.TelemetryStatus,
    durationMs?: number,
  ) => void;
  trackQuery: (
    widget: DashboardWidget,
    dataset: DashboardDataset | undefined,
    durationMs: number,
    rowCount: number,
    error?: string,
  ) => void;
  trackError: (
    scope: T.ErrorScope,
    error: Error,
    context?: { widget?: DashboardWidget; dataset?: DashboardDataset },
  ) => string;
  trackSave: (
    durationMs: number,
    status: T.TelemetryStatus,
    failureMode?: string,
  ) => void;
  trackCrossFilter: (
    widget: DashboardWidget,
    dataset: DashboardDataset | undefined,
    field: string,
    action: T.CrossFilterAction,
  ) => void;
}

const NOOP: DashboardTelemetryAPI = {
  trackRender: () => {},
  trackQuery: () => {},
  trackError: () => '',
  trackSave: () => {},
  trackCrossFilter: () => {},
};

const TelemetryContext = createContext<DashboardTelemetryAPI | null>(null);

interface ProviderProps {
  dashboardId: string | undefined;
  userId: string;
  children: React.ReactNode;
}

export function TelemetryProvider({ dashboardId, userId, children }: ProviderProps) {
  const api = useMemo<DashboardTelemetryAPI>(() => ({
    trackRender: (widget, dataset, status, durationMs) =>
      T.trackRender({ widget, dataset, status, durationMs, dashboardId, userId }),

    trackQuery: (widget, dataset, durationMs, rowCount, error) =>
      T.trackQuery({ widget, dataset, durationMs, rowCount, error, dashboardId, userId }),

    trackError: (scope, error, context) =>
      T.trackError({
        scope,
        error,
        widgetId: context?.widget?.id,
        widgetType: context?.widget?.type,
        sourceKind: T.deriveSourceKind(context?.dataset),
        dashboardId,
        userId,
      }),

    trackSave: (durationMs, status, failureMode) =>
      T.trackSave({
        dashboardId: dashboardId ?? 'unknown',
        durationMs,
        status,
        failureMode,
        userId,
      }),

    trackCrossFilter: (widget, dataset, field, action) =>
      T.trackCrossFilter({ widget, dataset, field, action, dashboardId, userId }),
  }), [dashboardId, userId]);

  return <TelemetryContext.Provider value={api}>{children}</TelemetryContext.Provider>;
}

export function useDashboardTelemetry(): DashboardTelemetryAPI {
  return useContext(TelemetryContext) ?? NOOP;
}
