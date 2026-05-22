// components/workspace/tabs/dashboards/builder/hooks/useWidgetData.ts — v2.2
/**
 * useWidgetData — Fetches data for a dashboard widget (hybrid model)
 *
 * v2.2: reliability floor
 *   - 15s timeout per fetch (distinct from user-triggered abort)
 *   - Response-shape validation: reject malformed payloads explicitly
 *   - 1 retry with 500±100ms jittered backoff, only for transient errors
 *     (network failure, HTTP 5xx). SQL/auth/not-found are terminal.
 *   - Split loading semantics: `loading` is first-fetch-only,
 *     `isValidating` is any in-flight fetch — proper SWR UX.
 *   - Telemetry: emits trackQuery on success/error with source_kind,
 *     preserving the ontological dimension in every observation.
 *
 * v2.1: queryParams support — propagates dataset.queryParams to the API.
 *
 * Supports two dataset types:
 *   1. Reference datasets → sourceId + fieldX/Y/agg
 *   2. Query datasets     → embedded SQL + fieldX/Y/agg + params
 */

import { useState, useEffect, useRef, useCallback } from 'react';
import type { DashboardDataset, DashboardWidget, WidgetFilter } from '../types';
import { useDashboardTelemetry } from '../TelemetryContext';

// ============================================================================
// TYPES
// ============================================================================

export type Aggregation = 'SUM' | 'AVG' | 'COUNT' | 'MIN' | 'MAX' | 'COUNT_DISTINCT' | 'NONE';

export interface WidgetDataRequest {
  userId: string;

  /** Reference path type — 'dataset' uses SQL endpoint, 'object_type' uses ontology endpoint. */
  sourceType?: 'dataset' | 'object_type';

  // Reference path
  sourceId?: string;

  // Query path (SQL only)
  datasetQuery?: string;

  // Query parameters (substituted into the query)
  queryParams?: Record<string, string>;

  // Widget bindings
  fieldX?: string;
  fieldY?: string;
  fieldColor?: string;
  fieldSize?: string;
  fields?: string[];
  aggregation?: Aggregation;
  filters?: WidgetFilter[];
  orderBy?: { field: string; direction: 'ASC' | 'DESC' };
  limit?: number;
  mode?: 'aggregate' | 'raw' | 'kpi' | 'distinct_values';
  /**
   * Ontology display resolution (5.B). Maps a key column name → the column
   * whose value should be rendered in its place (typically PK → title).
   * The API SELECTs the display column AS `__display_<key>` and includes
   * it in GROUP BY for aggregate paths so the result preserves the alias.
   */
  displayResolution?: Record<string, string>;
}

export interface WidgetDataResult {
  rows: Record<string, any>[];
  rowCount: number;
  executionTimeMs: number;
  dataset?: { id: string; name: string };
}

export interface UseWidgetDataReturn {
  data: WidgetDataResult | null;
  /** True only during the FIRST fetch (no data yet). */
  loading: boolean;
  /** True during ANY in-flight fetch, including revalidations with stale data visible. */
  isValidating: boolean;
  error: string | null;
  refetch: () => void;
}

/** Optional telemetry context for emitting enriched events. */
export interface WidgetDataContext {
  widget: DashboardWidget;
  dataset: DashboardDataset | undefined;
}

// ============================================================================
// CONSTANTS
// ============================================================================

const ENDPOINT = '/api/dashboards/query';
const ENDPOINT_ONTOLOGY = '/api/dashboards/query/ontology';
const CACHE_TTL_MS = 30_000;
const FETCH_TIMEOUT_MS = 15_000;
const RETRY_BACKOFF_MS = 500;
const RETRY_JITTER_MS = 100;
const DEBOUNCE_MS = 150;

// ============================================================================
// CACHE
// ============================================================================

const cache = new Map<string, { data: WidgetDataResult; timestamp: number }>();

function getCacheKey(req: WidgetDataRequest): string {
  return JSON.stringify({
    st: req.sourceType, s: req.sourceId, q: req.datasetQuery,
    x: req.fieldX, y: req.fieldY, c: req.fieldColor,
    sz: req.fieldSize,
    a: req.aggregation, f: req.filters, m: req.mode,
    o: req.orderBy, lm: req.limit, p: req.queryParams,
    dr: req.displayResolution,
  });
}

// ============================================================================
// BUILD REQUEST FROM WIDGET + DATASET
// ============================================================================

export function buildWidgetRequest(
  widget: DashboardWidget,
  dataset: DashboardDataset | undefined,
  userId: string,
  globalFilters: WidgetFilter[] = [],
): WidgetDataRequest | null {
  if (!dataset) return null;
  if (widget.type === 'text') return null;

  const agg = widget.aggregation || 'SUM';
  let mode: 'aggregate' | 'raw' | 'kpi' = 'raw';
  if (widget.type === 'kpi') {
    mode = 'kpi';
  } else if (widget.type === 'table' || widget.type === 'point_map') {
    mode = 'raw';
  } else if (widget.type === 'choropleth' && widget.fieldX && widget.fieldY) {
    mode = 'aggregate';
  } else if (widget.fieldX && widget.fieldY && agg !== 'NONE') {
    mode = 'aggregate';
  }

  const filters: WidgetFilter[] = [...globalFilters];
  if (widget.config?.filters) filters.push(...widget.config.filters);

  // Display resolution (5.B) — wire when an X / color binding lands on the
  // ontology PK and a title column exists. Skip for KPI mode (single
  // aggregated value, nothing to label) and for the table widget (which
  // shows raw columns faithfully and shouldn't silently rewrite values).
  let displayResolution: Record<string, string> | undefined;
  const onto = dataset.ontology;
  if (onto?.titleColumn && onto.primaryKeyColumn && mode !== 'kpi' && widget.type !== 'table') {
    const out: Record<string, string> = {};
    if (widget.fieldX && widget.fieldX === onto.primaryKeyColumn) out[widget.fieldX] = onto.titleColumn;
    if (widget.fieldColor && widget.fieldColor === onto.primaryKeyColumn) out[widget.fieldColor] = onto.titleColumn;
    if (Object.keys(out).length > 0) displayResolution = out;
  }

  const base = {
    userId,
    fieldX: widget.fieldX,
    fieldY: widget.fieldY,
    fieldColor: widget.fieldColor,
    fieldSize: widget.fieldSize,
    aggregation: agg as Aggregation,
    filters: filters.length > 0 ? filters : undefined,
    mode,
    limit: widget.type === 'table' ? 200 : widget.type === 'point_map' ? 1000 : 100,
    displayResolution,
  };

  if (dataset.type === 'query' && dataset.query) {
    return {
      ...base,
      datasetQuery: dataset.query,
      queryParams: dataset.queryParams,
    };
  }

  if (dataset.type === 'reference' && dataset.sourceId) {
    // sourceType: 'object_type' for ontology references, 'dataset' for SQL
    const sourceType = dataset.sourceType === 'object_type' ? 'object_type' : 'dataset';
    return {
      ...base,
      sourceType,
      sourceId: dataset.sourceId,
    };
  }

  return null;
}

// ============================================================================
// FETCH PRIMITIVES
// ============================================================================

/**
 * Error with HTTP status attached — enables retry-policy decisions
 * without string-matching the message.
 */
class QueryFetchError extends Error {
  readonly httpStatus: number | undefined;
  readonly kind: 'network' | 'http' | 'backend' | 'malformed';
  constructor(message: string, kind: QueryFetchError['kind'], httpStatus?: number) {
    super(message);
    this.name = 'QueryFetchError';
    this.kind = kind;
    this.httpStatus = httpStatus;
  }
}

async function fetchOnce(req: WidgetDataRequest, signal: AbortSignal): Promise<WidgetDataResult> {
  // Route to ontology endpoint for object_type sources, SQL endpoint otherwise
  const endpoint = req.sourceType === 'object_type' ? ENDPOINT_ONTOLOGY : ENDPOINT;

  let resp: Response;
  try {
    resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
      signal,
    });
  } catch (err: any) {
    if (err?.name === 'AbortError') throw err;
    throw new QueryFetchError(err?.message || 'Network error', 'network');
  }

  if (!resp.ok) {
    const body = await resp.json().catch(() => ({}));
    const message = (body && typeof body.error === 'string') ? body.error : `HTTP ${resp.status}`;
    throw new QueryFetchError(message, 'http', resp.status);
  }

  let payload: any;
  try {
    payload = await resp.json();
  } catch {
    throw new QueryFetchError('Malformed response: invalid JSON', 'malformed');
  }

  if (!payload || typeof payload !== 'object') {
    throw new QueryFetchError('Malformed response: body not an object', 'malformed');
  }
  if (payload.success === false) {
    throw new QueryFetchError(typeof payload.error === 'string' ? payload.error : 'Query failed', 'backend');
  }
  if (!Array.isArray(payload.rows)) {
    throw new QueryFetchError('Malformed response: rows not an array', 'malformed');
  }

  return {
    rows: payload.rows,
    rowCount: typeof payload.rowCount === 'number' ? payload.rowCount : payload.rows.length,
    executionTimeMs: typeof payload.executionTimeMs === 'number' ? payload.executionTimeMs : 0,
    dataset: payload.dataset,
  };
}

/**
 * Retry only on transient failures. SQL syntax, auth, not-found are the
 * user's problem — no point re-asking the same bad question.
 */
function isRetryable(err: unknown): boolean {
  if (!(err instanceof QueryFetchError)) return false;
  if (err.kind === 'network') return true;
  if (err.kind === 'http' && err.httpStatus != null && err.httpStatus >= 500) return true;
  return false;
}

function sleepJitter(baseMs: number, jitterMs: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const delay = baseMs + Math.random() * jitterMs;
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, delay);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    if (signal.aborted) { onAbort(); return; }
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

async function fetchWithRetry(req: WidgetDataRequest, signal: AbortSignal): Promise<WidgetDataResult> {
  try {
    return await fetchOnce(req, signal);
  } catch (err) {
    if (signal.aborted) throw err;
    if (!isRetryable(err)) throw err;
    await sleepJitter(RETRY_BACKOFF_MS, RETRY_JITTER_MS, signal);
    return await fetchOnce(req, signal);
  }
}

// ============================================================================
// HOOK
// ============================================================================

export function useWidgetData(
  request: WidgetDataRequest | null,
  context?: WidgetDataContext,
): UseWidgetDataReturn {
  const telemetry = useDashboardTelemetry();

  const [data, setData] = useState<WidgetDataResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [isValidating, setIsValidating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const requestRef = useRef<string>('');
  // Context kept in a ref so telemetry reads the latest without re-creating fetchData.
  const contextRef = useRef(context);
  contextRef.current = context;

  const fetchData = useCallback(async (req: WidgetDataRequest) => {
    if (abortRef.current) abortRef.current.abort();

    const key = getCacheKey(req);
    const cached = cache.get(key);
    const now = Date.now();

    // Fresh cache hit → serve from memory, no network.
    if (cached && now - cached.timestamp < CACHE_TTL_MS) {
      setData(cached.data);
      setError(null);
      setLoading(false);
      setIsValidating(false);
      return;
    }
    // Stale cache → show it while revalidating (SWR).
    if (cached) {
      setData(cached.data);
    }

    const controller = new AbortController();
    abortRef.current = controller;

    // Timeout is distinct from user-abort. A flag lets us turn an
    // AbortError into a meaningful "timeout" message downstream.
    let timedOut = false;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, FETCH_TIMEOUT_MS);

    // Only show first-load spinner if we have nothing to show.
    if (!cached) setLoading(true);
    setIsValidating(true);
    setError(null);

    const start = Date.now();

    try {
      const result = await fetchWithRetry(req, controller.signal);
      cache.set(key, { data: result, timestamp: Date.now() });
      setData(result);
      setError(null);

      const ctx = contextRef.current;
      if (ctx) telemetry.trackQuery(ctx.widget, ctx.dataset, Date.now() - start, result.rows.length);
    } catch (err: any) {
      // User-triggered cancellation (new request arrived) — silent.
      if (err?.name === 'AbortError' && !timedOut) return;

      const durationMs = Date.now() - start;
      const message = timedOut
        ? `Query timed out after ${Math.round(FETCH_TIMEOUT_MS / 1000)}s`
        : (err?.message || 'Failed to fetch data');
      setError(message);

      const ctx = contextRef.current;
      if (ctx) telemetry.trackQuery(ctx.widget, ctx.dataset, durationMs, 0, message);
    } finally {
      clearTimeout(timeoutId);
      setLoading(false);
      setIsValidating(false);
    }
  }, [telemetry]);

  useEffect(() => {
    if (!request || !request.userId || (!request.sourceId && !request.datasetQuery)) {
      setData(null); setError(null); setLoading(false); setIsValidating(false);
      return;
    }
    const newKey = getCacheKey(request);
    if (newKey === requestRef.current) return;

    // Ref is set inside the timer so StrictMode's cleanup-then-rerun
    // doesn't leave us stuck with a stale requestRef.
    const timer = setTimeout(() => {
      requestRef.current = newKey;
      void fetchData(request);
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [request, fetchData]);

  useEffect(() => {
    return () => { if (abortRef.current) abortRef.current.abort(); };
  }, []);

  const refetch = useCallback(() => {
    if (!request) return;
    cache.delete(getCacheKey(request));
    requestRef.current = '';
    void fetchData(request);
  }, [request, fetchData]);

  return { data, loading, isValidating, error, refetch };
}

// ============================================================================
// UTILITY
// ============================================================================

export function clearWidgetDataCache() {
  cache.clear();
}
