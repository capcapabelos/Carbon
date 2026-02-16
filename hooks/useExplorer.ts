// ============================================================================
// hooks/useExplorer.ts — Explorer State & Search Hook
// ============================================================================
// Core hook for the Object Explorer. Manages:
// - Search query (debounced)
// - Compound filters (type, property, date, confidence, relationship, tags)
// - Results with pagination (infinite scroll ready)
// - Facets (type distribution, property names, relationships)
// - Sorting (relevance, name, confidence, date, link_count)
// - Active filter chips (for UI display/removal)
// ============================================================================

import { useState, useCallback, useEffect, useRef, useMemo } from 'react';

// ── Types ──

export interface PropertyFilter {
  id: string;  // unique ID for UI key/removal
  key: string;
  op: 'equals' | 'contains' | 'gt' | 'lt' | 'exists' | 'not_exists';
  value?: string;
}

export interface ExplorerFilters {
  types: string[];
  confidenceMin: number | null;
  confidenceMax: number | null;
  dateFrom: string | null;
  dateTo: string | null;
  propertyFilters: PropertyFilter[];
  relationship: string | null;
  linkedTo: string | null;
  tags: string[];
  createdBy: string | null;
}

export interface ExplorerItem {
  id: string;
  name: string;
  type_id: string;
  confidence: number;
  description: string | null;
  category: string | null;
  link_count: number;
  property_count: number;
  annotation_count: number;
  tags: string[];
  created_at: string;
  updated_at: string;
  created_by: string;
  metadata: Record<string, any> | null;
  match_rank: number;
}

export interface ExplorerFacets {
  types: Record<string, number>;
  properties: Array<{ name: string; count: number; samples: string[] }>;
  relationships: Array<{ name: string; count: number }>;
}

export type SortField = 'relevance' | 'name' | 'confidence' | 'created_at' | 'link_count';
export type SortDir = 'asc' | 'desc';

interface ExplorerState {
  items: ExplorerItem[];
  total: number;
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
  facets: ExplorerFacets | null;
  hasMore: boolean;
}

// ── Default empty filters ──

const DEFAULT_FILTERS: ExplorerFilters = {
  types: [],
  confidenceMin: null,
  confidenceMax: null,
  dateFrom: null,
  dateTo: null,
  propertyFilters: [],
  relationship: null,
  linkedTo: null,
  tags: [],
  createdBy: null,
};

const PAGE_SIZE = 30;

// ── Hook ──

export function useExplorer(userId: string | undefined) {
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<ExplorerFilters>({ ...DEFAULT_FILTERS });
  const [sortBy, setSortBy] = useState<SortField>('relevance');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [state, setState] = useState<ExplorerState>({
    items: [],
    total: 0,
    loading: false,
    loadingMore: false,
    error: null,
    facets: null,
    hasMore: false,
  });

  const abortRef = useRef<AbortController | null>(null);
  const offsetRef = useRef(0);
  const debounceRef = useRef<NodeJS.Timeout | null>(null);

  // ── Search execution ──

  const executeSearch = useCallback(async (
    searchQuery: string,
    searchFilters: ExplorerFilters,
    sort: SortField,
    dir: SortDir,
    offset: number,
    append: boolean,
  ) => {
    if (!userId) return;

    // Abort previous request
    abortRef.current?.abort();
    abortRef.current = new AbortController();

    setState(prev => ({
      ...prev,
      loading: !append,
      loadingMore: append,
      error: null,
    }));

    try {
      const body: Record<string, any> = {
        sortBy: sort,
        sortDir: dir,
        limit: PAGE_SIZE,
        offset,
        includeFacets: !append, // only fetch facets on first page
      };

      if (searchQuery.trim()) body.query = searchQuery.trim();
      if (searchFilters.types.length) body.types = searchFilters.types;
      if (searchFilters.confidenceMin !== null) body.confidenceMin = searchFilters.confidenceMin;
      if (searchFilters.confidenceMax !== null) body.confidenceMax = searchFilters.confidenceMax;
      if (searchFilters.dateFrom) body.dateFrom = searchFilters.dateFrom;
      if (searchFilters.dateTo) body.dateTo = searchFilters.dateTo;
      if (searchFilters.propertyFilters.length) {
        body.propertyFilters = searchFilters.propertyFilters.map(f => ({
          key: f.key, op: f.op, value: f.value,
        }));
      }
      if (searchFilters.relationship) body.relationship = searchFilters.relationship;
      if (searchFilters.linkedTo) body.linkedTo = searchFilters.linkedTo;
      if (searchFilters.tags.length) body.tags = searchFilters.tags;
      if (searchFilters.createdBy) body.createdBy = searchFilters.createdBy;

      const res = await fetch('/api/data-map/explorer', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-User-Id': userId,
        },
        body: JSON.stringify(body),
        signal: abortRef.current.signal,
      });

      if (!res.ok) throw new Error(`Search failed: ${res.status}`);

      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Search failed');

      const { items, pagination, facets } = json.data;
      offsetRef.current = offset + items.length;

      setState(prev => ({
        items: append ? [...prev.items, ...items] : items,
        total: pagination.total,
        loading: false,
        loadingMore: false,
        error: null,
        facets: facets || prev.facets,
        hasMore: pagination.hasMore,
      }));
    } catch (err: any) {
      if (err.name === 'AbortError') return;
      setState(prev => ({
        ...prev,
        loading: false,
        loadingMore: false,
        error: err.message,
      }));
    }
  }, [userId]);

  // ── Debounced search on query/filter/sort change ──

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      offsetRef.current = 0;
      executeSearch(query, filters, sortBy, sortDir, 0, false);
    }, query ? 300 : 50); // Faster for filter changes, slower for typing

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [query, filters, sortBy, sortDir, executeSearch]);

  // ── Load more (infinite scroll) ──

  const loadMore = useCallback(() => {
    if (state.loadingMore || !state.hasMore) return;
    executeSearch(query, filters, sortBy, sortDir, offsetRef.current, true);
  }, [state.loadingMore, state.hasMore, query, filters, sortBy, sortDir, executeSearch]);

  // ── Refresh ──

  const refresh = useCallback(() => {
    offsetRef.current = 0;
    executeSearch(query, filters, sortBy, sortDir, 0, false);
  }, [query, filters, sortBy, sortDir, executeSearch]);

  // ── Filter management ──

  const addTypeFilter = useCallback((type: string) => {
    setFilters(prev => ({
      ...prev,
      types: prev.types.includes(type) ? prev.types : [...prev.types, type],
    }));
  }, []);

  const removeTypeFilter = useCallback((type: string) => {
    setFilters(prev => ({
      ...prev,
      types: prev.types.filter(t => t !== type),
    }));
  }, []);

  const setTypeFilters = useCallback((types: string[]) => {
    setFilters(prev => ({ ...prev, types }));
  }, []);

  const addPropertyFilter = useCallback((filter: Omit<PropertyFilter, 'id'>) => {
    const id = `pf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setFilters(prev => ({
      ...prev,
      propertyFilters: [...prev.propertyFilters, { ...filter, id }],
    }));
  }, []);

  const removePropertyFilter = useCallback((filterId: string) => {
    setFilters(prev => ({
      ...prev,
      propertyFilters: prev.propertyFilters.filter(f => f.id !== filterId),
    }));
  }, []);

  const setConfidenceRange = useCallback((min: number | null, max: number | null) => {
    setFilters(prev => ({ ...prev, confidenceMin: min, confidenceMax: max }));
  }, []);

  const setDateRange = useCallback((from: string | null, to: string | null) => {
    setFilters(prev => ({ ...prev, dateFrom: from, dateTo: to }));
  }, []);

  const setRelationshipFilter = useCallback((rel: string | null) => {
    setFilters(prev => ({ ...prev, relationship: rel }));
  }, []);

  const setLinkedToFilter = useCallback((objectId: string | null) => {
    setFilters(prev => ({ ...prev, linkedTo: objectId }));
  }, []);

  const addTagFilter = useCallback((tag: string) => {
    setFilters(prev => ({
      ...prev,
      tags: prev.tags.includes(tag) ? prev.tags : [...prev.tags, tag],
    }));
  }, []);

  const removeTagFilter = useCallback((tag: string) => {
    setFilters(prev => ({
      ...prev,
      tags: prev.tags.filter(t => t !== tag),
    }));
  }, []);

  const setCreatedByFilter = useCallback((by: string | null) => {
    setFilters(prev => ({ ...prev, createdBy: by }));
  }, []);

  const clearAllFilters = useCallback(() => {
    setFilters({ ...DEFAULT_FILTERS });
    setQuery('');
  }, []);

  const clearFiltersOnly = useCallback(() => {
    setFilters({ ...DEFAULT_FILTERS });
  }, []);

  // ── Active filters (for chip display) ──

  const activeFilters = useMemo(() => {
    const chips: Array<{ id: string; label: string; type: string; onRemove: () => void }> = [];

    for (const t of filters.types) {
      chips.push({
        id: `type-${t}`, label: t, type: 'type',
        onRemove: () => removeTypeFilter(t),
      });
    }

    for (const pf of filters.propertyFilters) {
      const opLabel = { equals: '=', contains: '~', gt: '>', lt: '<', exists: '∃', not_exists: '∄' }[pf.op];
      chips.push({
        id: pf.id,
        label: `${pf.key} ${opLabel} ${pf.value || ''}`,
        type: 'property',
        onRemove: () => removePropertyFilter(pf.id),
      });
    }

    if (filters.confidenceMin !== null || filters.confidenceMax !== null) {
      chips.push({
        id: 'confidence',
        label: `Confidence: ${filters.confidenceMin ?? 0}–${filters.confidenceMax ?? 100}%`,
        type: 'confidence',
        onRemove: () => setConfidenceRange(null, null),
      });
    }

    if (filters.dateFrom || filters.dateTo) {
      const from = filters.dateFrom ? new Date(filters.dateFrom).toLocaleDateString() : '∞';
      const to = filters.dateTo ? new Date(filters.dateTo).toLocaleDateString() : '∞';
      chips.push({
        id: 'date',
        label: `Date: ${from} → ${to}`,
        type: 'date',
        onRemove: () => setDateRange(null, null),
      });
    }

    if (filters.relationship) {
      chips.push({
        id: 'rel',
        label: `Rel: ${filters.relationship}`,
        type: 'relationship',
        onRemove: () => setRelationshipFilter(null),
      });
    }

    if (filters.linkedTo) {
      chips.push({
        id: 'linked',
        label: `Linked to: ${filters.linkedTo.slice(0, 8)}…`,
        type: 'linkedTo',
        onRemove: () => setLinkedToFilter(null),
      });
    }

    for (const tag of filters.tags) {
      chips.push({
        id: `tag-${tag}`, label: `#${tag}`, type: 'tag',
        onRemove: () => removeTagFilter(tag),
      });
    }

    if (filters.createdBy) {
      chips.push({
        id: 'createdBy',
        label: `By: ${filters.createdBy}`,
        type: 'createdBy',
        onRemove: () => setCreatedByFilter(null),
      });
    }

    return chips;
  }, [filters, removeTypeFilter, removePropertyFilter, setConfidenceRange, setDateRange, setRelationshipFilter, setLinkedToFilter, removeTagFilter, setCreatedByFilter]);

  // ── Get current query params (for saving as object set) ──

  const getQueryParams = useCallback(() => {
    const params: Record<string, any> = {};
    if (query.trim()) params.query = query.trim();
    if (filters.types.length) params.types = filters.types;
    if (filters.confidenceMin !== null) params.confidenceMin = filters.confidenceMin;
    if (filters.confidenceMax !== null) params.confidenceMax = filters.confidenceMax;
    if (filters.dateFrom) params.dateFrom = filters.dateFrom;
    if (filters.dateTo) params.dateTo = filters.dateTo;
    if (filters.propertyFilters.length) {
      params.propertyFilters = filters.propertyFilters.map(f => ({
        key: f.key, op: f.op, value: f.value,
      }));
    }
    if (filters.relationship) params.relationship = filters.relationship;
    if (filters.linkedTo) params.linkedTo = filters.linkedTo;
    if (filters.tags.length) params.tags = filters.tags;
    if (filters.createdBy) params.createdBy = filters.createdBy;
    return params;
  }, [query, filters]);

  const hasActiveFilters = activeFilters.length > 0 || query.trim().length > 0;

  return {
    // Search
    query, setQuery,
    // Filters
    filters,
    addTypeFilter, removeTypeFilter, setTypeFilters,
    addPropertyFilter, removePropertyFilter,
    setConfidenceRange, setDateRange,
    setRelationshipFilter, setLinkedToFilter,
    addTagFilter, removeTagFilter,
    setCreatedByFilter,
    clearAllFilters, clearFiltersOnly,
    activeFilters, hasActiveFilters,
    // Sort
    sortBy, setSortBy, sortDir, setSortDir,
    // Results
    items: state.items,
    total: state.total,
    loading: state.loading,
    loadingMore: state.loadingMore,
    error: state.error,
    facets: state.facets,
    hasMore: state.hasMore,
    // Actions
    loadMore, refresh,
    getQueryParams,
  };
}