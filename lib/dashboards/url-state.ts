// lib/dashboards/url-state.ts
/**
 * Dashboard URL state — shareable links for the builder.
 *
 * The full builder state that survives a paste-into-another-tab is split
 * across these query params:
 *
 *   d   — dashboard id (DashboardTab uses to auto-open the right dashboard)
 *   t   — time range preset: all | last_7d | last_30d | last_90d | this_quarter | ytd | custom
 *   tf  — time range custom `from` (ISO 8601) — only with t=custom
 *   tt  — time range custom `to`   (ISO 8601) — only with t=custom
 *   cf  — base64-encoded JSON array of cross-filters: [{w, f, v}, ...]
 *   w   — selected widget id
 *
 * Default values (`t=all`, no cross-filters, no selection) are NOT emitted —
 * the URL stays clean for the common case.
 *
 * Decoders are defensive: malformed values are dropped silently and the
 * caller gets `undefined` for that slice. Never throws.
 *
 * URL writes go through `replaceUrlParams` which uses `window.history.replaceState`
 * so React state stays the source of truth and there is no Next router round trip.
 */

const PARAM_DASHBOARD = 'd';
const PARAM_TIME = 't';
const PARAM_TIME_FROM = 'tf';
const PARAM_TIME_TO = 'tt';
const PARAM_CROSS_FILTERS = 'cf';
const PARAM_SELECTED_WIDGET = 'w';
const PARAM_DRILL_STATES = 'dr';

const ALL_BUILDER_PARAMS = [
  PARAM_TIME, PARAM_TIME_FROM, PARAM_TIME_TO,
  PARAM_CROSS_FILTERS, PARAM_SELECTED_WIDGET, PARAM_DRILL_STATES,
] as const;

const VALID_TIME_PRESETS = new Set([
  'all', 'last_7d', 'last_30d', 'last_90d', 'this_quarter', 'ytd', 'custom',
]);

// ============================================================================
// TYPES (kept loose — the consumer's TimeRange / CrossFilter live in the
// component file; this module only deals with URL-safe shapes)
// ============================================================================

export interface UrlTimeRange {
  preset: string;
  from?: string;
  to?: string;
}

export interface UrlCrossFilter {
  sourceWidgetId: string;
  field: string;
  value: any;
}

export interface UrlDrillStep {
  field: string;
  value: any;
}

/** Drill states keyed by widget id; each value is the path of clicked rungs. */
export type UrlDrillStates = Record<string, UrlDrillStep[]>;

export interface UrlBuilderState {
  timeRange?: UrlTimeRange;
  crossFilters?: UrlCrossFilter[];
  selectedWidgetId?: string;
  drillStates?: UrlDrillStates;
}

// ============================================================================
// DECODE — read from a URLSearchParams (or window.location.search)
// ============================================================================

export function readDashboardIdFromUrl(search: string = (typeof window !== 'undefined' ? window.location.search : '')): string | null {
  if (!search) return null;
  try {
    const params = new URLSearchParams(search);
    const v = params.get(PARAM_DASHBOARD);
    return v && v.length > 0 ? v : null;
  } catch {
    return null;
  }
}

export function decodeBuilderState(search: string = (typeof window !== 'undefined' ? window.location.search : '')): UrlBuilderState {
  const out: UrlBuilderState = {};
  if (!search) return out;
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(search);
  } catch {
    return out;
  }

  // Time range
  const presetRaw = params.get(PARAM_TIME);
  if (presetRaw && VALID_TIME_PRESETS.has(presetRaw)) {
    if (presetRaw === 'custom') {
      const from = params.get(PARAM_TIME_FROM) ?? undefined;
      const to = params.get(PARAM_TIME_TO) ?? undefined;
      if (from && to) {
        out.timeRange = { preset: 'custom', from, to };
      }
    } else if (presetRaw !== 'all') {
      out.timeRange = { preset: presetRaw };
    }
  }

  // Cross-filters: base64(json)
  const cfRaw = params.get(PARAM_CROSS_FILTERS);
  if (cfRaw) {
    try {
      const json = typeof atob === 'function'
        ? atob(cfRaw)
        : Buffer.from(cfRaw, 'base64').toString('utf-8');
      const parsed = JSON.parse(json);
      if (Array.isArray(parsed)) {
        const cleaned: UrlCrossFilter[] = [];
        for (const item of parsed) {
          if (item && typeof item.w === 'string' && typeof item.f === 'string' && item.v !== undefined) {
            cleaned.push({ sourceWidgetId: item.w, field: item.f, value: item.v });
          }
        }
        if (cleaned.length > 0) out.crossFilters = cleaned;
      }
    } catch {
      // malformed → drop silently
    }
  }

  // Selected widget
  const wRaw = params.get(PARAM_SELECTED_WIDGET);
  if (wRaw && wRaw.length > 0) out.selectedWidgetId = wRaw;

  // Drill states: base64(json) — { widgetId: [{f, v}, ...] }
  const drRaw = params.get(PARAM_DRILL_STATES);
  if (drRaw) {
    try {
      const json = typeof atob === 'function'
        ? atob(drRaw)
        : Buffer.from(drRaw, 'base64').toString('utf-8');
      const parsed = JSON.parse(json);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const cleaned: UrlDrillStates = {};
        for (const [widgetId, path] of Object.entries(parsed)) {
          if (typeof widgetId !== 'string' || !widgetId || !Array.isArray(path)) continue;
          const validPath: UrlDrillStep[] = [];
          for (const step of path) {
            if (step && typeof step.f === 'string' && step.v !== undefined) {
              validPath.push({ field: step.f, value: step.v });
            }
          }
          if (validPath.length > 0) cleaned[widgetId] = validPath;
        }
        if (Object.keys(cleaned).length > 0) out.drillStates = cleaned;
      }
    } catch {
      // malformed → drop silently
    }
  }

  return out;
}

// ============================================================================
// ENCODE — write into a URLSearchParams in-place (preserves unrelated params)
// ============================================================================

function encodeCrossFilters(crossFilters: UrlCrossFilter[]): string {
  const compact = crossFilters.map(f => ({ w: f.sourceWidgetId, f: f.field, v: f.value }));
  const json = JSON.stringify(compact);
  return typeof btoa === 'function'
    ? btoa(json)
    : Buffer.from(json, 'utf-8').toString('base64');
}

function encodeDrillStates(drillStates: UrlDrillStates): string {
  const compact: Record<string, Array<{ f: string; v: any }>> = {};
  for (const [widgetId, path] of Object.entries(drillStates)) {
    if (!path || path.length === 0) continue;
    compact[widgetId] = path.map(s => ({ f: s.field, v: s.value }));
  }
  const json = JSON.stringify(compact);
  return typeof btoa === 'function'
    ? btoa(json)
    : Buffer.from(json, 'utf-8').toString('base64');
}

/**
 * Mutate the given URLSearchParams to reflect the builder state. Drops
 * params for default/empty values so the URL stays compact.
 */
export function applyBuilderStateToParams(params: URLSearchParams, state: UrlBuilderState): void {
  // Time range
  for (const k of [PARAM_TIME, PARAM_TIME_FROM, PARAM_TIME_TO]) params.delete(k);
  if (state.timeRange && state.timeRange.preset !== 'all') {
    params.set(PARAM_TIME, state.timeRange.preset);
    if (state.timeRange.preset === 'custom' && state.timeRange.from && state.timeRange.to) {
      params.set(PARAM_TIME_FROM, state.timeRange.from);
      params.set(PARAM_TIME_TO, state.timeRange.to);
    }
  }

  // Cross-filters
  params.delete(PARAM_CROSS_FILTERS);
  if (state.crossFilters && state.crossFilters.length > 0) {
    params.set(PARAM_CROSS_FILTERS, encodeCrossFilters(state.crossFilters));
  }

  // Selected widget
  params.delete(PARAM_SELECTED_WIDGET);
  if (state.selectedWidgetId) params.set(PARAM_SELECTED_WIDGET, state.selectedWidgetId);

  // Drill states
  params.delete(PARAM_DRILL_STATES);
  if (state.drillStates && Object.keys(state.drillStates).length > 0) {
    const hasAnyPath = Object.values(state.drillStates).some(p => p && p.length > 0);
    if (hasAnyPath) {
      params.set(PARAM_DRILL_STATES, encodeDrillStates(state.drillStates));
    }
  }
}

// ============================================================================
// BROWSER WRITES — replaceState only, no Next router (no full reload)
// ============================================================================

/**
 * Replace the current URL's query string in-place. Mutator receives the live
 * URLSearchParams; whatever you set/delete is reflected in the URL. Other
 * unrelated params survive.
 *
 * No-op when running server-side.
 */
export function replaceUrlParams(mutate: (params: URLSearchParams) => void): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  mutate(url.searchParams);
  const next = url.pathname + (url.searchParams.toString() ? '?' + url.searchParams.toString() : '') + url.hash;
  if (next !== window.location.pathname + window.location.search + window.location.hash) {
    window.history.replaceState(window.history.state, '', next);
  }
}

/**
 * Convenience: write the dashboard id only. Pass `null` to remove it.
 */
export function writeDashboardIdToUrl(dashboardId: string | null): void {
  replaceUrlParams(params => {
    if (dashboardId) params.set(PARAM_DASHBOARD, dashboardId);
    else params.delete(PARAM_DASHBOARD);
  });
}

/**
 * Convenience: write the full builder state (preserving the dashboard id and
 * any unrelated params).
 */
export function writeBuilderStateToUrl(state: UrlBuilderState): void {
  replaceUrlParams(params => applyBuilderStateToParams(params, state));
}

/**
 * Strip every builder-only param. Use when navigating back to the listing so
 * a "Share link" copied while editing doesn't leak filters into the listing
 * URL.
 */
export function clearBuilderStateFromUrl(): void {
  replaceUrlParams(params => {
    for (const k of ALL_BUILDER_PARAMS) params.delete(k);
  });
}
