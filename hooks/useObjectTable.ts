// ============================================================================
// hooks/useObjectTable.ts — Object Table Data Hook
// ============================================================================
// Manages the data pipeline for the Object Table surface:
// - Fetches paginated objects via explorer API
// - Auto-generates columns from ontology types
// - Manages sort, selection, inline edit state
// - Integrates with SurfaceEventBus for cross-surface sync
// ============================================================================

'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';

// ── Types ──

export interface TableColumn {
  id: string;
  label: string;
  type: 'string' | 'number' | 'date' | 'confidence' | 'type' | 'tags' | 'links' | 'actions';
  width?: number;
  sortable?: boolean;
  filterable?: boolean;
  editable?: boolean;
  /** Property name if this column maps to an object_property */
  propertyKey?: string;
  /** Show by default? */
  visible?: boolean;
  /** Fixed position (left/right)? */
  pin?: 'left' | 'right' | null;
}

export interface TableRow {
  id: string;
  name: string;
  type_id: string;
  type_name: string;
  type_color: string;
  confidence: number;
  created_at: string;
  updated_at: string;
  description: string | null;
  link_count: number;
  property_count: number;
  annotation_count: number;
  tags: string[];
  properties: Record<string, string>;
  /** Match rank from search (if applicable) */
  match_rank?: number;
}

export interface TableSort {
  column: string;
  direction: 'asc' | 'desc';
}

export interface TableFilter {
  column: string;
  op: 'equals' | 'contains' | 'gt' | 'lt' | 'empty' | 'not_empty';
  value?: string;
}

interface OntologyType {
  id: string;
  display_name: string;
  color: string | null;
  icon: string | null;
  expected_properties: Array<{ name: string; type?: string }>;
}

interface UseObjectTableOptions {
  userId: string;
  /** Pre-filter by type */
  typeFilter?: string | null;
  /** Pre-filter by object set */
  objectSetId?: string | null;
  /** Initial page size */
  pageSize?: number;
  /** Ontology types for column generation */
  ontologyTypes?: OntologyType[];
}

interface UseObjectTableReturn {
  // Data
  rows: TableRow[];
  columns: TableColumn[];
  visibleColumns: TableColumn[];
  totalCount: number;

  // State
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
  sort: TableSort;
  filters: TableFilter[];
  searchQuery: string;
  selectedRowIds: Set<string>;
  page: number;
  pageSize: number;
  hasMore: boolean;

  // Actions
  setSort: (sort: TableSort) => void;
  setSearchQuery: (q: string) => void;
  addFilter: (f: TableFilter) => void;
  removeFilter: (column: string) => void;
  clearFilters: () => void;
  toggleRowSelection: (id: string) => void;
  selectAll: () => void;
  clearSelection: () => void;
  selectRows: (ids: string[]) => void;
  loadMore: () => void;
  refresh: () => void;
  toggleColumnVisibility: (columnId: string) => void;
  setPageSize: (size: number) => void;

  // Inline edit
  updateCell: (rowId: string, columnId: string, value: string) => Promise<boolean>;

  // Bulk actions
  bulkDelete: (ids: string[]) => Promise<boolean>;
  bulkTag: (ids: string[], tag: string) => Promise<boolean>;
  bulkRetype: (ids: string[], newTypeId: string) => Promise<boolean>;

  // Export
  getExportData: () => Record<string, unknown>[];
}

// ── Default columns (always present) ──

const BASE_COLUMNS: TableColumn[] = [
  { id: 'name', label: 'Name', type: 'string', sortable: true, filterable: true, editable: true, pin: 'left', visible: true, width: 220 },
  { id: 'type_id', label: 'Type', type: 'type', sortable: true, filterable: true, visible: true, width: 120 },
  { id: 'confidence', label: 'Confidence', type: 'confidence', sortable: true, visible: true, width: 100 },
  { id: 'link_count', label: 'Links', type: 'number', sortable: true, visible: true, width: 70 },
  { id: 'tags', label: 'Tags', type: 'tags', filterable: true, visible: true, width: 150 },
  { id: 'created_at', label: 'Created', type: 'date', sortable: true, visible: true, width: 110 },
  { id: 'updated_at', label: 'Updated', type: 'date', sortable: true, visible: false, width: 110 },
  { id: 'property_count', label: 'Props', type: 'number', sortable: false, visible: false, width: 60 },
  { id: 'annotation_count', label: 'Notes', type: 'number', sortable: false, visible: false, width: 60 },
  { id: 'description', label: 'Description', type: 'string', editable: true, visible: false, width: 250 },
  { id: '_actions', label: '', type: 'actions', pin: 'right', visible: true, width: 80 },
];

// ============================================================================
// HOOK
// ============================================================================

export function useObjectTable({
  userId,
  typeFilter,
  objectSetId,
  pageSize: initialPageSize = 50,
  ontologyTypes = [],
}: UseObjectTableOptions): UseObjectTableReturn {

  const [rows, setRows] = useState<TableRow[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sort, setSort] = useState<TableSort>({ column: 'created_at', direction: 'desc' });
  const [filters, setFilters] = useState<TableFilter[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(initialPageSize);
  const [hiddenColumns, setHiddenColumns] = useState<Set<string>>(new Set());

  const abortRef = useRef<AbortController | null>(null);

  // ── Auto-generate property columns from ontology ──
  const propertyColumns = useMemo<TableColumn[]>(() => {
    const propSet = new Map<string, { count: number; type?: string }>();

    for (const ot of ontologyTypes) {
      if (!ot.expected_properties) continue;
      for (const prop of ot.expected_properties) {
        const key = prop.name || (prop as any).key;
        if (!key) continue;
        const existing = propSet.get(key);
        propSet.set(key, {
          count: (existing?.count || 0) + 1,
          type: prop.type || existing?.type,
        });
      }
    }

    return Array.from(propSet.entries())
      .sort((a, b) => b[1].count - a[1].count)
      .slice(0, 15) // Max 15 property columns
      .map(([key, meta]) => ({
        id: `prop_${key}`,
        label: key.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()),
        type: (meta.type === 'number' ? 'number' : 'string') as TableColumn['type'],
        sortable: false,
        filterable: true,
        editable: true,
        propertyKey: key,
        visible: meta.count >= 2, // Show if used by 2+ types
        width: 130,
      }));
  }, [ontologyTypes]);

  // ── All columns ──
  const columns = useMemo(() => [...BASE_COLUMNS, ...propertyColumns], [propertyColumns]);

  const visibleColumns = useMemo(
    () => columns.filter(c => {
      const baseVisible = c.visible !== false;
      return hiddenColumns.has(c.id) ? false : baseVisible;
    }),
    [columns, hiddenColumns]
  );

  // ── Map sort column to API sort field ──
  const apiSortField = useMemo(() => {
    const col = sort.column;
    if (col === 'link_count') return 'link_count';
    if (col === 'name') return 'name';
    if (col === 'confidence') return 'confidence';
    if (col === 'created_at') return 'created_at';
    if (col === 'updated_at') return 'created_at'; // fallback
    return 'created_at';
  }, [sort.column]);

  // ── Fetch ──
  const fetchRows = useCallback(async (reset = false) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const offset = reset ? 0 : page * pageSize;
    if (reset) {
      setLoading(true);
      setPage(0);
    } else {
      setLoadingMore(true);
    }

    try {
      // Build API request body for explorer_search
      const body: Record<string, unknown> = {
        query: searchQuery || undefined,
        types: typeFilter ? [typeFilter] : undefined,
        sortBy: apiSortField,
        sortDir: sort.direction,
        limit: pageSize,
        offset: reset ? 0 : offset,
      };

      // Add column-level filters as property filters
      const propFilters = filters
        .filter(f => f.column.startsWith('prop_'))
        .map(f => ({
          key: columns.find(c => c.id === f.column)?.propertyKey || f.column.replace('prop_', ''),
          op: f.op,
          value: f.value,
        }));

      if (propFilters.length > 0) {
        body.propertyFilters = propFilters;
      }

      // Type filter from column filter
      const typeColumnFilter = filters.find(f => f.column === 'type_id');
      if (typeColumnFilter?.value) {
        body.types = [typeColumnFilter.value];
      }

      // Tag filter
      const tagFilter = filters.find(f => f.column === 'tags');
      if (tagFilter?.value) {
        body.tags = [tagFilter.value];
      }

      const res = await fetch('/api/data-map/explorer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-User-Id': userId },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Failed');

      const newRows: TableRow[] = (json.data?.items || []).map((item: any) => {
        const typeInfo = ontologyTypes.find(t => t.id === item.type_id);
        // Build properties map for property columns
        const propsMap: Record<string, string> = {};
        if (item.properties) {
          for (const [k, v] of Object.entries(item.properties)) {
            propsMap[k] = String(v);
          }
        }
        return {
          id: item.id,
          name: item.name,
          type_id: item.type_id || '',
          type_name: typeInfo?.display_name || item.type_id || 'untyped',
          type_color: typeInfo?.color || '#607D8B',
          confidence: item.confidence,
          created_at: item.created_at,
          updated_at: item.updated_at,
          description: item.description,
          link_count: item.link_count || 0,
          property_count: item.property_count || 0,
          annotation_count: item.annotation_count || 0,
          tags: item.tags || [],
          properties: propsMap,
          match_rank: item.match_rank,
        };
      });

      if (reset) {
        setRows(newRows);
      } else {
        setRows(prev => [...prev, ...newRows]);
      }

      setTotalCount(json.data?.pagination?.total || newRows.length);
      setError(null);
    } catch (e: any) {
      if (e.name !== 'AbortError') {
        setError(e.message);
      }
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [userId, searchQuery, typeFilter, apiSortField, sort.direction, pageSize, page, filters, columns, ontologyTypes]);

  // ── Auto-fetch on changes ──
  useEffect(() => {
    const timer = setTimeout(() => fetchRows(true), 150);
    return () => clearTimeout(timer);
  }, [searchQuery, typeFilter, sort, filters, pageSize]);

  // ── Actions ──
  const loadMore = useCallback(() => {
    if (loadingMore || rows.length >= totalCount) return;
    setPage(p => p + 1);
    fetchRows(false);
  }, [loadingMore, rows.length, totalCount, fetchRows]);

  const refresh = useCallback(() => fetchRows(true), [fetchRows]);

  const addFilter = useCallback((f: TableFilter) => {
    setFilters(prev => [...prev.filter(x => x.column !== f.column), f]);
  }, []);

  const removeFilter = useCallback((column: string) => {
    setFilters(prev => prev.filter(x => x.column !== column));
  }, []);

  const clearFilters = useCallback(() => setFilters([]), []);

  const toggleRowSelection = useCallback((id: string) => {
    setSelectedRowIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const selectAll = useCallback(() => {
    setSelectedRowIds(new Set(rows.map(r => r.id)));
  }, [rows]);

  const clearSelection = useCallback(() => setSelectedRowIds(new Set()), []);

  const selectRows = useCallback((ids: string[]) => {
    setSelectedRowIds(new Set(ids));
  }, []);

  const toggleColumnVisibility = useCallback((columnId: string) => {
    setHiddenColumns(prev => {
      const next = new Set(prev);
      if (next.has(columnId)) next.delete(columnId);
      else next.add(columnId);
      return next;
    });
  }, []);

  // ── Inline edit ──
  const updateCell = useCallback(async (rowId: string, columnId: string, value: string): Promise<boolean> => {
    try {
      const col = columns.find(c => c.id === columnId);
      if (!col) return false;

      if (col.propertyKey) {
        // Update property
        await fetch(`/api/data-map/objects/${rowId}/properties`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-User-Id': userId },
          body: JSON.stringify({ key: col.propertyKey, value }),
        });
      } else if (columnId === 'name' || columnId === 'description') {
        // Update object field
        await fetch(`/api/data-map/objects/${rowId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', 'X-User-Id': userId },
          body: JSON.stringify({ [columnId]: value }),
        });
      } else {
        return false;
      }

      // Update local row
      setRows(prev => prev.map(r => {
        if (r.id !== rowId) return r;
        if (col.propertyKey) {
          return { ...r, properties: { ...r.properties, [col.propertyKey]: value } };
        }
        return { ...r, [columnId]: value };
      }));

      return true;
    } catch {
      return false;
    }
  }, [columns, userId]);

  // ── Bulk actions ──
  const bulkDelete = useCallback(async (ids: string[]): Promise<boolean> => {
    try {
      await Promise.all(ids.map(id =>
        fetch(`/api/data-map/objects/${id}`, {
          method: 'DELETE',
          headers: { 'X-User-Id': userId },
        })
      ));
      setRows(prev => prev.filter(r => !ids.includes(r.id)));
      setSelectedRowIds(new Set());
      return true;
    } catch { return false; }
  }, [userId]);

  const bulkTag = useCallback(async (ids: string[], tag: string): Promise<boolean> => {
    try {
      await Promise.all(ids.map(id =>
        fetch(`/api/data-map/objects/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', 'X-User-Id': userId },
          body: JSON.stringify({ add_tag: tag }),
        })
      ));
      refresh();
      return true;
    } catch { return false; }
  }, [userId, refresh]);

  const bulkRetype = useCallback(async (ids: string[], newTypeId: string): Promise<boolean> => {
    try {
      await Promise.all(ids.map(id =>
        fetch(`/api/data-map/objects/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', 'X-User-Id': userId },
          body: JSON.stringify({ type_id: newTypeId }),
        })
      ));
      refresh();
      return true;
    } catch { return false; }
  }, [userId, refresh]);

  // ── Export ──
  const getExportData = useCallback(() => {
    return rows.map(r => {
      const row: Record<string, unknown> = {
        id: r.id, name: r.name, type: r.type_name,
        confidence: r.confidence, links: r.link_count,
        tags: r.tags.join(', '), created: r.created_at,
        description: r.description,
      };
      for (const [k, v] of Object.entries(r.properties)) {
        row[`prop_${k}`] = v;
      }
      return row;
    });
  }, [rows]);

  const hasMore = rows.length < totalCount;

  return {
    rows, columns, visibleColumns, totalCount,
    loading, loadingMore, error, sort, filters, searchQuery,
    selectedRowIds, page, pageSize, hasMore,
    setSort, setSearchQuery, addFilter, removeFilter, clearFilters,
    toggleRowSelection, selectAll, clearSelection, selectRows,
    loadMore, refresh, toggleColumnVisibility, setPageSize,
    updateCell, bulkDelete, bulkTag, bulkRetype, getExportData,
  };
}