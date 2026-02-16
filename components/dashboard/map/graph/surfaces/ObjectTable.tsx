// ============================================================================
// components/dashboard/map/surfaces/ObjectTable.tsx — Object Table Surface
// ============================================================================
// THE interactive data table. Palantir Object Explorer equivalent.
//
// Features:
// - Sortable columns (click header)
// - Inline cell editing (double-click)
// - Row selection (checkbox + shift-click range select)
// - Bulk actions toolbar (delete, tag, retype)
// - Custom cell renderers (type badge, confidence bar, tags, date)
// - Infinite scroll pagination
// - Column visibility toggle menu
// - Search bar (searches within table data)
// - Cross-surface sync via SurfaceEventBus
// ============================================================================

'use client';

import React, { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { useObjectTable, type TableColumn, type TableRow, type TableSort } from '@/hooks/useObjectTable';
import { useSurfaceEvents } from '@/hooks/useSurfaceEvents';
import styles from './ObjectTable.module.css';

// ── Props ──

interface ObjectTableProps {
  userId: string;
  typeFilter?: string | null;
  objectSetId?: string | null;
  ontologyTypes?: Array<{
    id: string;
    display_name: string;
    color: string | null;
    icon: string | null;
    expected_properties: any[];
  }>;
  selectedObjectId?: string | null;
  onSelectObject?: (objectId: string) => void;
  onSearchAround?: (objectId: string) => void;
  height?: number | string;
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export function ObjectTable({
  userId, typeFilter, objectSetId, ontologyTypes = [],
  selectedObjectId, onSelectObject, onSearchAround, height,
}: ObjectTableProps) {
  const table = useObjectTable({ userId, typeFilter, objectSetId, ontologyTypes });
  const events = useSurfaceEvents('object-table');

  const [editCell, setEditCell] = useState<{ rowId: string; colId: string } | null>(null);
  const [editValue, setEditValue] = useState('');
  const [showColumnMenu, setShowColumnMenu] = useState(false);
  const [showBulkMenu, setShowBulkMenu] = useState(false);
  const [bulkTagInput, setBulkTagInput] = useState('');

  const scrollRef = useRef<HTMLDivElement>(null);
  const lastClickedRowRef = useRef<string | null>(null);

  // ── Cross-surface event handling ──
  useEffect(() => {
    const unsub1 = events.on('SELECT_OBJECT', (e) => {
      const id = e.payload.objectId as string;
      if (id) table.selectRows([id]);
    });
    const unsub2 = events.on('FILTER_BY_TYPE', (e) => {
      const typeId = e.payload.typeId as string | null;
      if (typeId) {
        table.addFilter({ column: 'type_id', op: 'equals', value: typeId });
      } else {
        table.removeFilter('type_id');
      }
    });
    const unsub3 = events.on('HIGHLIGHT_OBJECTS', (e) => {
      const ids = e.payload.objectIds as string[];
      if (ids?.length) table.selectRows(ids);
    });
    const unsub4 = events.on('DATA_CHANGED', () => {
      table.refresh();
    });
    return () => { unsub1(); unsub2(); unsub3(); unsub4(); };
  }, [events, table]);

  // ── Infinite scroll ──
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const handleScroll = () => {
      if (el.scrollHeight - el.scrollTop - el.clientHeight < 200 && table.hasMore && !table.loadingMore) {
        table.loadMore();
      }
    };
    el.addEventListener('scroll', handleScroll);
    return () => el.removeEventListener('scroll', handleScroll);
  }, [table.hasMore, table.loadingMore, table.loadMore]);

  // ── Row click ──
  const handleRowClick = useCallback((rowId: string, e: React.MouseEvent) => {
    if (e.shiftKey && lastClickedRowRef.current) {
      // Range select
      const startIdx = table.rows.findIndex(r => r.id === lastClickedRowRef.current);
      const endIdx = table.rows.findIndex(r => r.id === rowId);
      if (startIdx >= 0 && endIdx >= 0) {
        const [a, b] = startIdx < endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
        const ids = table.rows.slice(a, b + 1).map(r => r.id);
        table.selectRows(ids);
      }
    } else if (e.metaKey || e.ctrlKey) {
      table.toggleRowSelection(rowId);
    } else {
      table.selectRows([rowId]);
      onSelectObject?.(rowId);
      events.selectObject(rowId);
    }
    lastClickedRowRef.current = rowId;
  }, [table, onSelectObject, events]);

  // ── Sort ──
  const handleSort = useCallback((colId: string) => {
    table.setSort({
      column: colId,
      direction: table.sort.column === colId && table.sort.direction === 'asc' ? 'desc' : 'asc',
    });
    events.emit('SORT_CHANGE', { field: colId, direction: table.sort.direction === 'asc' ? 'desc' : 'asc' });
  }, [table, events]);

  // ── Inline edit ──
  const handleDoubleClick = useCallback((rowId: string, col: TableColumn) => {
    if (!col.editable) return;
    const row = table.rows.find(r => r.id === rowId);
    if (!row) return;
    const currentValue = col.propertyKey
      ? (row.properties[col.propertyKey] || '')
      : (row as any)[col.id] || '';
    setEditCell({ rowId, colId: col.id });
    setEditValue(String(currentValue));
  }, [table.rows]);

  const handleEditSave = useCallback(async () => {
    if (!editCell) return;
    const success = await table.updateCell(editCell.rowId, editCell.colId, editValue);
    if (success) {
      events.dataChanged('update', [editCell.rowId]);
    }
    setEditCell(null);
  }, [editCell, editValue, table, events]);

  const handleEditCancel = useCallback(() => setEditCell(null), []);

  // ── Bulk actions ──
  const selectedCount = table.selectedRowIds.size;
  const selectedIds = useMemo(() => Array.from(table.selectedRowIds), [table.selectedRowIds]);

  const handleBulkDelete = useCallback(async () => {
    if (!confirm(`Delete ${selectedCount} entities?`)) return;
    const ok = await table.bulkDelete(selectedIds);
    if (ok) events.dataChanged('delete', selectedIds);
    setShowBulkMenu(false);
  }, [selectedCount, selectedIds, table, events]);

  const handleBulkTag = useCallback(async () => {
    if (!bulkTagInput.trim()) return;
    const ok = await table.bulkTag(selectedIds, bulkTagInput.trim());
    if (ok) events.dataChanged('update', selectedIds);
    setBulkTagInput('');
    setShowBulkMenu(false);
  }, [bulkTagInput, selectedIds, table, events]);

  // ── Cell renderer ──
  const renderCell = (row: TableRow, col: TableColumn) => {
    // Check if editing
    if (editCell?.rowId === row.id && editCell?.colId === col.id) {
      return (
        <input
          className={styles.editInput}
          value={editValue}
          onChange={e => setEditValue(e.target.value)}
          onBlur={handleEditSave}
          onKeyDown={e => {
            if (e.key === 'Enter') handleEditSave();
            if (e.key === 'Escape') handleEditCancel();
          }}
          autoFocus
        />
      );
    }

    switch (col.type) {
      case 'type':
        return (
          <span className={styles.typeBadge} style={{ '--tc': row.type_color } as React.CSSProperties}>
            <span className={styles.typeDot} />
            {row.type_name}
          </span>
        );

      case 'confidence':
        return (
          <div className={styles.confidenceCell}>
            <div className={styles.confidenceBar}>
              <div className={styles.confidenceFill} style={{ width: `${row.confidence * 100}%` }} />
            </div>
            <span className={styles.confidenceValue}>{Math.round(row.confidence * 100)}%</span>
          </div>
        );

      case 'tags':
        return (
          <div className={styles.tagsCell}>
            {row.tags.slice(0, 3).map(t => (
              <span key={t} className={styles.tagChip}>{t}</span>
            ))}
            {row.tags.length > 3 && <span className={styles.tagMore}>+{row.tags.length - 3}</span>}
          </div>
        );

      case 'date': {
        const d = (row as any)[col.id];
        if (!d) return <span className={styles.muted}>—</span>;
        return <span className={styles.dateCell}>{new Date(d).toLocaleDateString()}</span>;
      }

      case 'number':
        return <span className={styles.numberCell}>{(row as any)[col.id]}</span>;

      case 'actions':
        return (
          <div className={styles.actionsCell}>
            <button
              className={styles.actionBtn}
              onClick={(e) => { e.stopPropagation(); onSelectObject?.(row.id); events.emit('OPEN_OBJECT_VIEW', { objectId: row.id }); }}
              title="Inspect"
            >
              ⬡
            </button>
            <button
              className={styles.actionBtn}
              onClick={(e) => { e.stopPropagation(); onSearchAround?.(row.id); events.searchAround(row.id, row.name); }}
              title="Search Around"
            >
              ⊕
            </button>
          </div>
        );

      default: {
        // String or property column
        const value = col.propertyKey
          ? row.properties[col.propertyKey]
          : (row as any)[col.id];
        if (value === undefined || value === null || value === '') {
          return <span className={styles.muted}>—</span>;
        }
        return <span className={styles.textCell}>{String(value)}</span>;
      }
    }
  };

  return (
    <div className={styles.tableContainer} style={{ height }}>
      {/* ── Toolbar ── */}
      <div className={styles.toolbar}>
        <div className={styles.toolbarLeft}>
          <div className={styles.tableSearch}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>
            <input
              className={styles.tableSearchInput}
              value={table.searchQuery}
              onChange={e => table.setSearchQuery(e.target.value)}
              placeholder="Search table…"
              spellCheck={false}
            />
          </div>
          <span className={styles.rowCount}>
            {table.loading ? '…' : `${table.totalCount.toLocaleString()} rows`}
          </span>
        </div>

        <div className={styles.toolbarRight}>
          {/* Column visibility */}
          <div className={styles.columnMenuWrap}>
            <button
              className={styles.toolbarBtn}
              onClick={() => setShowColumnMenu(!showColumnMenu)}
              title="Columns"
            >
              ☰
            </button>
            {showColumnMenu && (
              <div className={styles.columnMenu}>
                {table.columns.filter(c => c.type !== 'actions').map(c => (
                  <label key={c.id} className={styles.columnMenuItem}>
                    <input
                      type="checkbox"
                      checked={table.visibleColumns.some(vc => vc.id === c.id)}
                      onChange={() => table.toggleColumnVisibility(c.id)}
                    />
                    {c.label}
                  </label>
                ))}
              </div>
            )}
          </div>

          <button className={styles.toolbarBtn} onClick={table.refresh} title="Refresh">↻</button>
        </div>
      </div>

      {/* ── Bulk actions bar ── */}
      {selectedCount > 0 && (
        <div className={styles.bulkBar}>
          <span className={styles.bulkCount}>{selectedCount} selected</span>
          <button className={styles.bulkBtn} onClick={() => setShowBulkMenu(!showBulkMenu)}>Actions ▾</button>
          <button className={styles.bulkClear} onClick={table.clearSelection}>Clear</button>

          {showBulkMenu && (
            <div className={styles.bulkMenu}>
              <div className={styles.bulkMenuItem}>
                <input
                  className={styles.bulkInput}
                  value={bulkTagInput}
                  onChange={e => setBulkTagInput(e.target.value)}
                  placeholder="Tag name…"
                  onKeyDown={e => { if (e.key === 'Enter') handleBulkTag(); }}
                />
                <button className={styles.bulkMenuAction} onClick={handleBulkTag} disabled={!bulkTagInput.trim()}>Add tag</button>
              </div>
              <button className={styles.bulkMenuAction} onClick={handleBulkDelete} data-danger="true">Delete {selectedCount} entities</button>
            </div>
          )}
        </div>
      )}

      {/* ── Filter chips ── */}
      {table.filters.length > 0 && (
        <div className={styles.filterRow}>
          {table.filters.map(f => (
            <span key={f.column} className={styles.filterChip}>
              {table.columns.find(c => c.id === f.column)?.label} {f.op} {f.value}
              <button className={styles.filterChipRemove} onClick={() => table.removeFilter(f.column)}>×</button>
            </span>
          ))}
          <button className={styles.filterClearAll} onClick={table.clearFilters}>Clear all</button>
        </div>
      )}

      {/* ── Table ── */}
      <div ref={scrollRef} className={styles.tableScroll}>
        <table className={styles.table}>
          <thead className={styles.thead}>
            <tr>
              <th className={styles.checkboxTh}>
                <input
                  type="checkbox"
                  checked={selectedCount > 0 && selectedCount === table.rows.length}
                  onChange={() => selectedCount === table.rows.length ? table.clearSelection() : table.selectAll()}
                  className={styles.checkbox}
                />
              </th>
              {table.visibleColumns.map(col => (
                <th
                  key={col.id}
                  className={`${styles.th} ${col.sortable ? styles.thSortable : ''} ${table.sort.column === col.id ? styles.thSorted : ''}`}
                  style={{ width: col.width, minWidth: col.width }}
                  onClick={() => col.sortable && handleSort(col.id)}
                >
                  <span className={styles.thLabel}>{col.label}</span>
                  {col.sortable && table.sort.column === col.id && (
                    <span className={styles.sortArrow}>
                      {table.sort.direction === 'asc' ? '↑' : '↓'}
                    </span>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className={styles.tbody}>
            {table.rows.map(row => {
              const isSelected = table.selectedRowIds.has(row.id);
              const isActive = row.id === selectedObjectId;
              return (
                <tr
                  key={row.id}
                  className={`${styles.tr} ${isSelected ? styles.trSelected : ''} ${isActive ? styles.trActive : ''}`}
                  onClick={(e) => handleRowClick(row.id, e)}
                  data-node-id={row.id}
                >
                  <td className={styles.checkboxTd}>
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => table.toggleRowSelection(row.id)}
                      onClick={e => e.stopPropagation()}
                      className={styles.checkbox}
                    />
                  </td>
                  {table.visibleColumns.map(col => (
                    <td
                      key={col.id}
                      className={`${styles.td} ${col.editable ? styles.tdEditable : ''}`}
                      style={{ width: col.width, maxWidth: col.width }}
                      onDoubleClick={() => handleDoubleClick(row.id, col)}
                    >
                      {renderCell(row, col)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>

        {/* States */}
        {table.loading && table.rows.length === 0 && (
          <div className={styles.loadingState}>
            {[0,1,2,3,4,5].map(i => (
              <div key={i} className={styles.skeletonRow} style={{ animationDelay: `${i * 0.06}s` }} />
            ))}
          </div>
        )}

        {!table.loading && table.rows.length === 0 && (
          <div className={styles.emptyState}>
            <span className={styles.emptyIcon}>⬡</span>
            <span>No entities found</span>
          </div>
        )}

        {table.loadingMore && (
          <div className={styles.loadingMore}>Loading more…</div>
        )}
      </div>
    </div>
  );
}