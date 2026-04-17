// components/workspace/tabs/dashboards/builder/hooks/useWidgetData.ts — v2.1
/**
 * useWidgetData — Fetches data for a dashboard widget (hybrid model)
 *
 * v2.1: queryParams support
 *   - Propagates dataset.queryParams into the request body
 *   - buildWidgetRequest() merges params from dataset
 *
 * Supports two dataset types:
 *   1. Reference datasets: sends sourceId + fieldX/Y/agg to /api/dashboards/query
 *   2. Query datasets: sends the embedded SQL/Cypher + fieldX/Y/agg + params
 *
 * The hook resolves the widget's datasetId → DashboardDataset, determines which
 * path to take, and returns chart-ready rows.
 *
 * Features:
 *   - In-memory cache with 30s TTL + stale-while-revalidate
 *   - 150ms debounce on config changes
 *   - Request deduplication + abort on unmount
 *   - Global filter merging
 *   - Query parameter injection
 */

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import type { DashboardDataset, DashboardWidget, WidgetFilter } from '../types';

// ============================================================================
// TYPES
// ============================================================================

export type Aggregation = 'SUM' | 'AVG' | 'COUNT' | 'MIN' | 'MAX' | 'COUNT_DISTINCT' | 'NONE';

export interface WidgetDataRequest {
  userId: string;

  // Reference path
  sourceId?: string;

  // Query path
  datasetQuery?: string;
  datasetLanguage?: 'sql' | 'cypher';

  // Query parameters (substituted into the query)
  queryParams?: Record<string, string>;

  // Widget bindings
  fieldX?: string;
  fieldY?: string;
  fieldColor?: string;
  fieldSize?: string;
  fieldTooltip?: string;
  fields?: string[];
  aggregation?: Aggregation;
  filters?: WidgetFilter[];
  orderBy?: { field: string; direction: 'ASC' | 'DESC' };
  limit?: number;
  mode?: 'aggregate' | 'raw' | 'kpi' | 'distinct_values';
}

export interface WidgetDataResult {
  rows: Record<string, any>[];
  rowCount: number;
  executionTimeMs: number;
  dataset?: { id: string; name: string };
}

export interface UseWidgetDataReturn {
  data: WidgetDataResult | null;
  loading: boolean;
  error: string | null;
  refetch: () => void;
}

// ============================================================================
// CACHE
// ============================================================================

const cache = new Map<string, { data: WidgetDataResult; timestamp: number }>();
const CACHE_TTL_MS = 30_000;

function getCacheKey(req: WidgetDataRequest): string {
  return JSON.stringify({
    s: req.sourceId, q: req.datasetQuery, l: req.datasetLanguage,
    x: req.fieldX, y: req.fieldY, c: req.fieldColor,
    sz: req.fieldSize, tt: req.fieldTooltip,
    a: req.aggregation, f: req.filters, m: req.mode,
    o: req.orderBy, lm: req.limit, p: req.queryParams,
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

  // Determine mode — only aggregate when both X+Y are present and aggregation is active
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

  // Merge filters
  const filters: WidgetFilter[] = [...globalFilters];
  if (widget.config?.filters) filters.push(...widget.config.filters);

  const base = {
    userId,
    fieldX: widget.fieldX,
    fieldY: widget.fieldY,
    fieldColor: widget.fieldColor,
    fieldSize: widget.fieldSize,
    fieldTooltip: widget.fieldTooltip,
    aggregation: agg as Aggregation,
    filters: filters.length > 0 ? filters : undefined,
    mode,
    limit: widget.type === 'table' ? 200 : widget.type === 'point_map' ? 1000 : 100,
  };

  if (dataset.type === 'query' && dataset.query) {
    // Query-based: send the embedded SQL/Cypher + params
    return {
      ...base,
      datasetQuery: dataset.query,
      datasetLanguage: dataset.queryLanguage || 'sql',
      queryParams: dataset.queryParams,
    };
  }

  if (dataset.type === 'reference' && dataset.sourceId) {
    // Reference-based: send sourceId
    return {
      ...base,
      sourceId: dataset.sourceId,
    };
  }

  return null;
}

// ============================================================================
// HOOK
// ============================================================================

export function useWidgetData(request: WidgetDataRequest | null): UseWidgetDataReturn {
  const [data, setData] = useState<WidgetDataResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const requestRef = useRef<string>('');

  const fetchData = useCallback(async (req: WidgetDataRequest) => {
    if (abortRef.current) abortRef.current.abort();

    const key = getCacheKey(req);
    const cached = cache.get(key);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
      setData(cached.data);
      setError(null);
      setLoading(false);
      return;
    }
    if (cached) setData(cached.data); // stale while revalidate

    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError(null);

    try {
      const resp = await fetch('/api/dashboards/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req),
        signal: controller.signal,
      });

      if (!resp.ok) {
        const errBody = await resp.json().catch(() => ({ error: 'Query failed' }));
        throw new Error(errBody.error || `HTTP ${resp.status}`);
      }

      const result = await resp.json();
      if (!result.success) throw new Error(result.error || 'Query returned no data');

      const widgetData: WidgetDataResult = {
        rows: result.rows || [],
        rowCount: result.rowCount || 0,
        executionTimeMs: result.executionTimeMs || 0,
        dataset: result.dataset,
      };

      cache.set(key, { data: widgetData, timestamp: Date.now() });
      setData(widgetData);
      setError(null);
    } catch (err: any) {
      if (err.name === 'AbortError') return;
      setError(err.message || 'Failed to fetch data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!request || !request.userId || (!request.sourceId && !request.datasetQuery)) {
      setData(null); setError(null); setLoading(false);
      return;
    }
    const newKey = getCacheKey(request);
    if (newKey === requestRef.current) return;

    // Set ref INSIDE the timer so that if cleanup cancels it (e.g. StrictMode
    // double-render), the next effect will correctly re-fire the fetch
    const timer = setTimeout(() => {
      requestRef.current = newKey;
      fetchData(request);
    }, 150);
    return () => clearTimeout(timer);
  }, [request, fetchData]);

  useEffect(() => {
    return () => { if (abortRef.current) abortRef.current.abort(); };
  }, []);

  const refetch = useCallback(() => {
    if (request) {
      cache.delete(getCacheKey(request));
      requestRef.current = '';
      fetchData(request);
    }
  }, [request, fetchData]);

  return { data, loading, error, refetch };
}

// ============================================================================
// UTILITY
// ============================================================================

export function clearWidgetDataCache() {
  cache.clear();
}
