'use client';

// components/workspace/tabs/pipelines/ManualTableEditor.tsx
// Full-screen (canvas-scoped) editor for the "Enter data manually" flow: the
// user defines a table's schema as compact rows in the left rail — each "Add
// column" appends one (grip · type · name) — and fills the spreadsheet grid in
// the centre. "Generate notional data" seeds sample rows from the column types.
// Apply spawns the table as a dataset-like artifact on the canvas.

import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useUser } from '@clerk/nextjs';
import { renderIconByName, renderDataTypeIcon } from '../modelmanager/objecttype/IconColorPicker';
import FileBrowserModal, { type BrowsedItem } from '../modelmanager/FileBrowserModal';
import { useDarkMode } from '@/context/DarkModeContext';
import { DATASET_TYPES, getTypeLabel } from '@/lib/types/base-types';

export interface ManualColumn {
  id: string;
  name: string;
  type: string;
}

export interface ManualTableResult {
  name: string;
  description: string;
  columns: ManualColumn[];
  rows: Record<string, string>[];
}

interface Props {
  onClose: () => void;
  onApply: (table: ManualTableResult) => void;
  /** Seed for the EDIT flow — re-opening an existing manual table. Absent for
   *  the create flow (a blank editor). */
  initial?: ManualTableResult;
}

// Spreadsheet shows a generous block of empty rows to type into; trailing empty
// rows are dropped on Apply.
const VISIBLE_ROWS = 1000;
// Compact data rows — half the previous height ("el doble de finas").
const ROW_H = 18;
const ROWNUM_W = 44;
// A column's initial (default) width is "a bit more than a quarter" of the grid
// width. Columns hold that width — leaving blank canvas to the right — until
// they'd overflow, then compress gradually down to exactly HALF of it (≈1/8,
// the comfortable read width); below that the grid scrolls horizontally instead
// of compressing further.
const INITIAL_COL_FRACTION = 0.28;

let colSeq = 0;
function newColumn(): ManualColumn {
  colSeq += 1;
  return { id: `col-${colSeq}`, name: colSeq === 1 ? 'new_column' : `new_column_${colSeq}`, type: 'String' };
}

function notionalValue(type: string, rowIdx: number, colIdx: number): string {
  const n = (rowIdx * 7 + colIdx * 13) % 1000;
  switch (type) {
    case 'Integer':
    case 'Long': return String(100 + n);
    case 'Double': return (n + (rowIdx % 100) / 100).toFixed(2);
    case 'Boolean': return (rowIdx + colIdx) % 2 === 0 ? 'true' : 'false';
    case 'Date': return `2026-${String(1 + (n % 12)).padStart(2, '0')}-${String(1 + (n % 28)).padStart(2, '0')}`;
    case 'Timestamp': return `2026-06-15T${String(n % 24).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}:00Z`;
    default: return `value_${rowIdx + 1}`;
  }
}

const S = {
  // Scoped to the canvas body (same level as PipelineTransformView), NOT a
  // full-viewport overlay — the pipeline's top/bottom bars + right rail stay.
  overlay: { position: 'absolute', inset: 0, zIndex: 20, background: 'var(--ws-bg-elevated)', display: 'flex', flexDirection: 'column', fontFamily: 'inherit', color: 'var(--ws-text)' } as React.CSSProperties,

  topbar: { display: 'flex', alignItems: 'center', height: 48, padding: '0 14px', borderBottom: '1px solid var(--ws-text-tertiary)', flexShrink: 0 } as React.CSSProperties,
  tab: (active: boolean): React.CSSProperties => ({
    display: 'inline-flex', alignItems: 'center', gap: 7, padding: '6px 11px', fontSize: 13, fontWeight: 500,
    cursor: 'pointer', border: '1px solid transparent', borderRadius: 4, background: 'none',
    color: active ? 'var(--ws-text)' : 'var(--ws-text-secondary)',
    boxShadow: active ? 'inset 0 0 0 1px var(--ws-text-tertiary)' : 'none',
  }),
  topRight: { marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 8 } as React.CSSProperties,
  btn: { display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px', fontSize: 13, fontWeight: 500, border: '1px solid var(--ws-text-tertiary)', background: 'var(--ws-bg-elevated)', borderRadius: 4, cursor: 'pointer', color: 'var(--ws-text)' } as React.CSSProperties,
  closeBtn: { display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px', fontSize: 13, fontWeight: 500, border: 'none', background: 'none', borderRadius: 4, cursor: 'pointer', color: 'var(--ws-text-secondary)' } as React.CSSProperties,

  body: { display: 'flex', flex: 1, minHeight: 0 } as React.CSSProperties,
  sidebar: { width: 304, flexShrink: 0, borderRight: '1px solid var(--ws-text-tertiary)', display: 'flex', flexDirection: 'column' } as React.CSSProperties,
  sideHeader: { display: 'flex', alignItems: 'center', padding: '12px 14px 10px' } as React.CSSProperties,
  sideTitle: { fontSize: 13, fontWeight: 600, color: 'var(--ws-text)', flex: 1 } as React.CSSProperties,
  fromBtn: { display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 9px', fontSize: 12, fontWeight: 500, border: '1px solid var(--ws-text-tertiary)', background: 'var(--ws-bg-elevated)', borderRadius: 4, cursor: 'pointer', color: 'var(--ws-text-secondary)' } as React.CSSProperties,
  searchWrap: { display: 'flex', alignItems: 'center', gap: 7, margin: '0 14px 8px', padding: '1px 9px', border: '1px solid var(--ws-text-tertiary)', borderRadius: 4, background: 'var(--ws-bg-elevated)' } as React.CSSProperties,
  searchInput: { flex: 1, border: 'none', outline: 'none', background: 'none', fontSize: 13, color: 'var(--ws-text)', fontFamily: 'inherit' } as React.CSSProperties,

  colList: { flex: 1, minHeight: 0, overflowY: 'auto', padding: '4px 12px 12px' } as React.CSSProperties,
  colRow: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 7 } as React.CSSProperties,
  grip: { display: 'inline-flex', cursor: 'grab', color: 'var(--ws-text-quaternary)', flexShrink: 0 } as React.CSSProperties,
  typeBtn: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 26, height: 24, border: '1px solid var(--ws-text-tertiary)', borderRadius: 4, background: 'var(--ws-bg-elevated)', cursor: 'pointer', flexShrink: 0 } as React.CSSProperties,
  nameInput: { flex: 1, minWidth: 0, height: 24, padding: '0 9px', border: '1px solid var(--ws-text-tertiary)', borderRadius: 4, fontSize: 13, color: 'var(--ws-text)', background: 'var(--ws-bg-elevated)', fontFamily: 'inherit' } as React.CSSProperties,
  iconBtn: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 26, height: 26, border: 'none', background: 'none', color: 'var(--ws-text-tertiary)', cursor: 'pointer', borderRadius: 3, flexShrink: 0 } as React.CSSProperties,
  typeMenu: { position: 'absolute', top: 'calc(100% + 4px)', left: 0, background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-text-tertiary)', borderRadius: 4, boxShadow: '0 8px 24px rgba(0,0,0,.18)', zIndex: 5, padding: 4, minWidth: 210, maxHeight: 320, overflowY: 'auto' } as React.CSSProperties,
  typeMenuItem: { display: 'flex', alignItems: 'center', gap: 8, padding: '6px 9px', fontSize: 12.5, borderRadius: 3, cursor: 'pointer', color: 'var(--ws-text)' } as React.CSSProperties,

  addColBtn: { display: 'inline-flex', alignItems: 'center', gap: 7, padding: '4px 13px', fontSize: 13, fontWeight: 500, border: '1px solid var(--ws-text-tertiary)', background: 'var(--ws-bg-elevated)', borderRadius: 4, cursor: 'pointer', color: 'var(--ws-text-secondary)' } as React.CSSProperties,
  emptyAdd: { padding: '40px 14px 14px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 } as React.CSSProperties,
  sideFooter: { padding: 12, borderTop: '1px solid var(--ws-text-tertiary)' } as React.CSSProperties,
  clearBtn: { display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7, width: '100%', padding: '8px 12px', fontSize: 13, fontWeight: 500, border: '1px solid var(--ws-text-tertiary)', background: 'var(--ws-bg-elevated)', borderRadius: 4, cursor: 'pointer', color: '#c0392b' } as React.CSSProperties,

  main: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' } as React.CSSProperties,
  mainEmpty: { flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, color: 'var(--ws-text-tertiary)' } as React.CSSProperties,
  gridScroll: { flex: 1, minHeight: 0, minWidth: 0, overflow: 'auto', background: 'var(--ws-bg)' } as React.CSSProperties,
  descArea: { flex: 1, margin: 16, padding: 12, border: '1px solid var(--ws-text-tertiary)', borderRadius: 4, fontSize: 13, color: 'var(--ws-text)', fontFamily: 'inherit', resize: 'none', outline: 'none' } as React.CSSProperties,

  bottombar: { display: 'flex', alignItems: 'center', height: 36, padding: '0 14px', borderTop: '1px solid var(--ws-text-tertiary)', flexShrink: 0 } as React.CSSProperties,
  notional: { display: 'inline-flex', alignItems: 'center', gap: 7, border: 'none', background: 'none', cursor: 'pointer', fontSize: 12.5, fontWeight: 500, color: '#7C3AED', fontFamily: 'inherit' } as React.CSSProperties,
};

// Same hairline the canvas uses to outline its artifacts (ArtifactCard's --ac-border).
const LINE = '1px solid var(--ws-text-tertiary)';

interface GridRowProps {
  rowIdx: number;
  cols: ManualColumn[];
  values: Record<string, string> | undefined;
  rowH: number;
  cellBg: string;
  numBg: string;
  onChange: (rowIdx: number, colId: string, value: string) => void;
  onKeyDown: (rowIdx: number, colIdx: number, e: React.KeyboardEvent<HTMLInputElement>) => void;
  onPaste: (rowIdx: number, colIdx: number, e: React.ClipboardEvent<HTMLInputElement>) => void;
}

// One spreadsheet row, memoised so a keystroke re-renders only the edited row
// (its `values` object is the sole prop that changes) — the other 999 rows skip
// rendering entirely, which is what keeps typing fluid. Column widths come from
// the parent's <colgroup>, so colW never enters here and a resize doesn't ripple.
const GridRow = memo(function GridRow({ rowIdx, cols, values, rowH, cellBg, numBg, onChange, onKeyDown, onPaste }: GridRowProps) {
  return (
    <tr>
      <td style={{ width: 44, height: rowH, padding: '0 10px', textAlign: 'right', borderBottom: LINE, borderRight: LINE, borderLeft: LINE, color: 'var(--ws-text-tertiary)', background: numBg, fontSize: 11 }}>{rowIdx + 1}</td>
      {cols.map((c, ci) => (
        <td key={c.id} className="mtCell" style={{ borderBottom: LINE, borderRight: LINE, padding: 0, background: cellBg }}>
          <input
            data-r={rowIdx}
            data-c={c.id}
            className="mtInput"
            value={values?.[c.id] ?? ''}
            onChange={(e) => onChange(rowIdx, c.id, e.target.value)}
            onKeyDown={(e) => onKeyDown(rowIdx, ci, e)}
            onPaste={(e) => onPaste(rowIdx, ci, e)}
            style={{ width: '100%', height: rowH, lineHeight: `${rowH}px`, boxSizing: 'border-box', border: 'none', outline: 'none', padding: '0 12px', fontSize: 12.5, color: 'var(--ws-text)', background: 'none', fontFamily: 'inherit' }}
          />
        </td>
      ))}
    </tr>
  );
});

export default function ManualTableEditor({ onClose, onApply, initial }: Props) {
  const { darkMode } = useDarkMode();
  const { user } = useUser();
  const [showDatasetBrowser, setShowDatasetBrowser] = useState(false);
  const [name, setName] = useState(initial?.name ?? 'Manually entered table');
  const [tab, setTab] = useState<'table' | 'description'>('table');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [columns, setColumns] = useState<ManualColumn[]>(initial?.columns ?? []);
  const [rows, setRows] = useState<Record<string, string>[]>(initial?.rows ?? []);
  const [search, setSearch] = useState('');
  const [typeMenuColId, setTypeMenuColId] = useState<string | null>(null);
  // Measure the grid viewport so column widths can be a fraction of it. A ref
  // (set alongside the state) lets the stable keyboard-nav callbacks reach the
  // DOM without re-subscribing every render.
  const gridRef = useRef<HTMLDivElement | null>(null);
  const [gridEl, setGridEl] = useState<HTMLDivElement | null>(null);
  const setGridRef = useCallback((el: HTMLDivElement | null) => { gridRef.current = el; setGridEl(el); }, []);
  const [gridW, setGridW] = useState(0);
  // Mirror the latest columns/rowCount so the cell callbacks below stay
  // referentially stable → memoised rows re-render only the one being edited.
  const columnsRef = useRef(columns);
  columnsRef.current = columns;
  const rowCountRef = useRef(0);
  useEffect(() => {
    if (!gridEl) return;
    const update = () => setGridW(gridEl.clientWidth);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(gridEl);
    return () => ro.disconnect();
  }, [gridEl]);

  const visibleColumns = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? columns.filter((c) => c.name.toLowerCase().includes(q)) : columns;
  }, [columns, search]);

  const addColumn = () => setColumns((prev) => [...prev, newColumn()]);
  const clearColumns = () => { setColumns([]); setRows([]); };

  // "From dataset" — adopt an existing dataset's schema (its columns + base
  // types) as this table's template. Schema ONLY: no rows are imported, the
  // data stays the user's to enter. Replaces the current column set.
  const adoptDatasetSchema = useCallback(async (items: BrowsedItem[]) => {
    setShowDatasetBrowser(false);
    const item = items[0];
    if (!item) return;
    try {
      const r = await fetch(`/api/datasets?fileId=${encodeURIComponent(item.id)}`);
      if (!r.ok) return;
      const { dataset } = await r.json();
      const ds: Array<{ name: string; type?: string }> = Array.isArray(dataset?.schema) ? dataset.schema : [];
      if (ds.length === 0) return;
      // Session-local ids (index-based — never derived from the column name,
      // which could carry chars that break the cell querySelector).
      setColumns(ds.map((c, i) => ({ id: `ds-${i}`, name: c.name, type: c.type || 'String' })));
      setRows([]);
    } catch { /* picker just closes */ }
  }, []);
  const removeColumn = (id: string) => {
    setColumns((prev) => prev.filter((c) => c.id !== id));
    setRows((prev) => prev.map((r) => { const { [id]: _drop, ...rest } = r; return rest; }));
  };
  const renameColumn = (id: string, value: string) => setColumns((prev) => prev.map((c) => (c.id === id ? { ...c, name: value } : c)));
  const retypeColumn = (id: string, type: string) => setColumns((prev) => prev.map((c) => (c.id === id ? { ...c, type } : c)));

  // ── Cell editing — stable callbacks (refs read the latest columns/grid) ──
  const onCellChange = useCallback((rowIdx: number, colId: string, value: string) => {
    setRows((prev) => {
      const next = [...prev];
      while (next.length <= rowIdx) next.push({});
      next[rowIdx] = { ...next[rowIdx], [colId]: value };
      return next;
    });
  }, []);

  // Move focus to a cell (clamped), selecting its text so typing replaces.
  const focusCell = useCallback((rowIdx: number, colIdx: number) => {
    const cols = columnsRef.current;
    if (colIdx < 0 || colIdx >= cols.length) return;
    const r = Math.max(0, Math.min(rowIdx, rowCountRef.current - 1));
    const el = gridRef.current?.querySelector<HTMLInputElement>(`input[data-r="${r}"][data-c="${cols[colIdx].id}"]`);
    if (el) { el.focus(); el.select(); }
  }, []);

  // Spreadsheet keyboard model: Enter/↑↓ move vertically, Tab/⇧Tab walk cells
  // (wrapping rows), ←→ jump columns only when the caret sits at the edge.
  const onCellKeyDown = useCallback((rowIdx: number, colIdx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    const input = e.currentTarget;
    const atStart = input.selectionStart === 0 && input.selectionEnd === 0;
    const atEnd = input.selectionStart === input.value.length && input.selectionEnd === input.value.length;
    switch (e.key) {
      case 'Enter': e.preventDefault(); focusCell(rowIdx + (e.shiftKey ? -1 : 1), colIdx); break;
      case 'ArrowDown': e.preventDefault(); focusCell(rowIdx + 1, colIdx); break;
      case 'ArrowUp': e.preventDefault(); focusCell(rowIdx - 1, colIdx); break;
      case 'ArrowLeft': if (atStart) { e.preventDefault(); focusCell(rowIdx, colIdx - 1); } break;
      case 'ArrowRight': if (atEnd) { e.preventDefault(); focusCell(rowIdx, colIdx + 1); } break;
      case 'Tab': {
        e.preventDefault();
        const cols = columnsRef.current;
        const dir = e.shiftKey ? -1 : 1;
        let ni = colIdx + dir, nr = rowIdx;
        if (ni >= cols.length) { ni = 0; nr += 1; } else if (ni < 0) { ni = cols.length - 1; nr -= 1; }
        focusCell(nr, ni);
        break;
      }
    }
  }, [focusCell]);

  // Excel-style block paste: a TSV clipboard fans out from the focused cell, in
  // a single state update (one re-render, not one per cell).
  const onCellPaste = useCallback((rowIdx: number, colIdx: number, e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    if (!text || (!text.includes('\t') && !text.includes('\n'))) return;
    e.preventDefault();
    const matrix = text.replace(/\r/g, '').replace(/\n+$/, '').split('\n').map((line) => line.split('\t'));
    const cols = columnsRef.current;
    setRows((prev) => {
      const next = [...prev];
      matrix.forEach((cells, dr) => {
        const r = rowIdx + dr;
        while (next.length <= r) next.push({});
        const cur = { ...next[r] };
        cells.forEach((val, dc) => { const ci = colIdx + dc; if (ci < cols.length) cur[cols[ci].id] = val; });
        next[r] = cur;
      });
      return next;
    });
  }, []);

  const generateNotional = () => {
    if (columns.length === 0) return;
    const next: Record<string, string>[] = [];
    for (let r = 0; r < 10; r++) {
      const row: Record<string, string> = {};
      columns.forEach((c, ci) => { row[c.id] = notionalValue(c.type, r, ci); });
      next.push(row);
    }
    setRows(next);
  };

  const canApply = name.trim().length > 0 && columns.length > 0 && columns.every((c) => c.name.trim().length > 0);
  const apply = () => {
    if (!canApply) return;
    // Preserve row POSITIONS: a value typed in row 16 must stay at row 16, with
    // rows 1–15 kept as (null-celled) blank rows. Only TRAILING blanks are
    // dropped — interior blanks are real rows. A wholly-empty table → no rows.
    let lastFilled = -1;
    rows.forEach((r, i) => {
      if (r && columns.some((c) => (r[c.id] ?? '').trim() !== '')) lastFilled = i;
    });
    const kept = rows.slice(0, lastFilled + 1).map((r) => r ?? {});
    onApply({ name: name.trim(), description, columns, rows: kept });
  };

  const rowCount = Math.max(rows.length + 1, VISIBLE_ROWS);
  rowCountRef.current = rowCount;

  // Warm off-white palette — layered for elegance: cream bands (top/bottom),
  // bone schema rail, parchment grid canvas, crisp white data cells. Dark mode
  // keeps the neutral --ws-* surfaces.
  const pal = darkMode ? {
    band: 'var(--ws-bg-elevated)',
    rail: 'var(--ws-bg-elevated)',
    header: 'var(--ws-bg-elevated)',
    rownum: 'var(--ws-bg-elevated)',
    canvas: 'var(--ws-bg)',
    cell: 'var(--ws-bg-elevated)',
  } : {
    band: '#faf8f3',     // cream
    rail: '#ffffff',     // white schema rail
    header: '#f6f8fa',   // whitish cool — the "properties" frame (headers + row numbers)
    rownum: '#f6f8fa',   // same whitish cool
    canvas: '#f1ece3',   // parchment
    cell: '#faf8f3',     // cream data cells
  };

  // Responsive column width: hold the initial width (blank canvas to the right)
  // until columns would overflow, then compress to a min of half the initial,
  // then let the table overflow → horizontal scroll.
  const gridContentW = Math.max(gridW - ROWNUM_W, 0);
  const maxColW = gridContentW > 0 ? Math.round(gridContentW * INITIAL_COL_FRACTION) : 220;
  const minColW = Math.round(maxColW / 2);
  const n = columns.length;
  const colW = n > 0 && gridContentW > 0
    ? Math.min(maxColW, Math.max(minColW, Math.round(gridContentW / n)))
    : maxColW;
  const tableW = ROWNUM_W + n * colW;

  const applyStyle: React.CSSProperties = canApply
    ? { display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 14px', fontSize: 13, fontWeight: 600, border: '1px solid #2d72d2', background: '#2d72d2', borderRadius: 4, cursor: 'pointer', color: '#fff' }
    : { display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 14px', fontSize: 13, fontWeight: 600, border: '1px solid #e6b96b', background: '#fbe9cf', borderRadius: 4, cursor: 'not-allowed', color: '#92610f' };

  return (
    <div style={S.overlay}>
      {/* Focus ring drawn in pure CSS (:focus-within) so moving between cells
          never touches React state — the highlight follows the caret instantly. */}
      <style>{`
        .mtCell { transition: box-shadow .12s ease; }
        .mtCell:focus-within { box-shadow: inset 0 0 0 2px #2d72d2; }
        .mtInput::selection { background: rgba(45,114,210,.22); }
      `}</style>
      {/* ── TOP BAR ── */}
      <div style={{ ...S.topbar, background: pal.band }}>
        <button type="button" style={S.tab(tab === 'table')} onClick={() => setTab('table')}>
          {renderIconByName('th', 14, '#2D8659')}
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onClick={(e) => e.stopPropagation()}
            style={{ border: 'none', outline: 'none', background: 'none', fontSize: 13, fontWeight: 500, color: 'inherit', width: 170, fontFamily: 'inherit' }}
          />
        </button>
        <button type="button" style={S.tab(tab === 'description')} onClick={() => setTab('description')}>
          {renderIconByName('edit', 14, 'currentColor')}
          Description
        </button>

        <div style={S.topRight}>
          <button type="button" style={S.btn} onClick={generateNotional} disabled={columns.length === 0}>
            {renderIconByName('clean', 14, '#7C3AED')}
            Generate notional data
          </button>
          <button type="button" style={applyStyle} onClick={apply}>
            {renderIconByName('floppy-disk', 14, canApply ? '#fff' : '#92610f')}
            Apply
          </button>
          <button type="button" style={S.closeBtn} onClick={onClose}>
            {renderIconByName('cross', 14, 'currentColor')}
            Close
          </button>
        </div>
      </div>

      {/* ── BODY ── */}
      <div style={S.body}>
        {/* LEFT — Schema */}
        <div style={{ ...S.sidebar, background: pal.rail }}>
          <div style={S.sideHeader}>
            <span style={S.sideTitle}>Schema</span>
            <button type="button" style={S.fromBtn} title="Use an existing dataset's schema as this table's template" onClick={() => setShowDatasetBrowser(true)}>
              {renderIconByName('th-derived', 13, 'currentColor')}
              From dataset
            </button>
          </div>
          <div style={S.searchWrap}>
            {renderIconByName('search', 13, 'var(--ws-text-tertiary)')}
            <input style={S.searchInput} placeholder="Search columns…" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>

          <div style={S.colList}>
            {columns.length === 0 ? (
              <div style={S.emptyAdd}>
                <span style={{ fontSize: 12.5, color: 'var(--ws-text-tertiary)' }}>Add columns to this schema</span>
                <button type="button" style={S.addColBtn} onClick={addColumn}>
                  {renderIconByName('add', 14, 'currentColor')}
                  Add column
                </button>
              </div>
            ) : (
              <>
                {visibleColumns.map((c) => (
                  <div key={c.id} style={S.colRow}>
                    <span style={S.grip}>{renderIconByName('drag-handle-vertical', 13, 'currentColor')}</span>
                    <div style={{ position: 'relative' }}>
                      <button type="button" style={S.typeBtn} title={c.type} onClick={() => setTypeMenuColId((id) => (id === c.id ? null : c.id))}>
                        {renderDataTypeIcon(c.type, 14)}
                      </button>
                      {typeMenuColId === c.id && (
                        <>
                          <div style={{ position: 'fixed', inset: 0, zIndex: 4 }} onClick={() => setTypeMenuColId(null)} />
                          <div style={S.typeMenu}>
                            {DATASET_TYPES.map((t) => (
                              <div
                                key={t.value}
                                title={t.description}
                                style={{ ...S.typeMenuItem, background: t.value === c.type ? 'var(--ws-bg)' : 'transparent' }}
                                onClick={() => { retypeColumn(c.id, t.value); setTypeMenuColId(null); }}
                              >
                                {renderDataTypeIcon(t.value, 14)}
                                <span style={{ flex: 1 }}>{t.label ?? t.value}</span>
                                <span style={{ fontSize: 10.5, color: 'var(--ws-text-tertiary)' }}>{t.group}</span>
                              </div>
                            ))}
                          </div>
                        </>
                      )}
                    </div>
                    <input style={S.nameInput} value={c.name} onChange={(e) => renameColumn(c.id, e.target.value)} placeholder="column name" />
                    <button type="button" style={S.iconBtn} aria-label="Remove column" onClick={() => removeColumn(c.id)}>
                      {renderIconByName('cross', 13, 'currentColor')}
                    </button>
                  </div>
                ))}
                {visibleColumns.length === 0 && (
                  <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary)', padding: '8px 2px' }}>No columns match “{search}”.</div>
                )}
                <div style={{ display: 'flex', justifyContent: 'center', marginTop: 4 }}>
                  <button type="button" style={S.addColBtn} onClick={addColumn}>
                    {renderIconByName('add', 14, 'currentColor')}
                    Add column
                  </button>
                </div>
              </>
            )}
          </div>

          {columns.length > 0 && (
            <div style={S.sideFooter}>
              <button type="button" style={S.clearBtn} onClick={clearColumns}>
                {renderIconByName('trash', 14, '#c0392b')}
                Clear columns
              </button>
            </div>
          )}
        </div>

        {/* CENTRE — grid / empty / description */}
        <div style={S.main}>
          {tab === 'description' ? (
            <textarea style={S.descArea} placeholder="Describe this table…" value={description} onChange={(e) => setDescription(e.target.value)} />
          ) : columns.length === 0 ? (
            <div style={S.mainEmpty}>
              {renderIconByName('th', 40, 'var(--ws-text-quaternary)')}
              <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--ws-text-secondary)', marginTop: 6 }}>Manually entered table</div>
              <div style={{ fontSize: 12.5 }}>Add columns to your schema in the left sidebar to get started</div>
            </div>
          ) : (
            <>
              <div style={{ ...S.gridScroll, background: pal.canvas }} ref={setGridRef}>
                {/* Fixed layout with explicit, responsive column widths (see
                    colW). Table is exactly ROWNUM + N·colW: narrower than the
                    viewport → blank canvas to the right; wider → scroll. */}
                <table style={{ borderCollapse: 'collapse', tableLayout: 'fixed', width: tableW, fontSize: 13 }}>
                  <colgroup>
                    <col style={{ width: ROWNUM_W }} />
                    {columns.map((c) => <col key={c.id} style={{ width: colW }} />)}
                  </colgroup>
                  <thead>
                    <tr>
                      <th style={{ width: 44, padding: '7px 10px', borderBottom: '1px solid var(--ws-text-tertiary)', borderRight: '1px solid var(--ws-text-tertiary)', borderLeft: '1px solid var(--ws-text-tertiary)', background: pal.header, position: 'sticky', top: 0, zIndex: 1 }} />
                      {columns.map((c) => (
                        <th key={c.id} style={{ padding: '7px 12px', borderBottom: '1px solid var(--ws-text-tertiary)', borderRight: '1px solid var(--ws-text-tertiary)', background: pal.header, textAlign: 'left', position: 'sticky', top: 0, zIndex: 1 }}>
                          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6 }}>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ fontWeight: 600, color: 'var(--ws-text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.name || 'column'}</div>
                              <div style={{ fontSize: 11, color: 'var(--ws-text-tertiary)', marginTop: 1 }}>{getTypeLabel(c.type)}</div>
                            </div>
                            <span style={{ color: 'var(--ws-text-quaternary)', flexShrink: 0 }}>{renderIconByName('chevron-down', 12, 'currentColor')}</span>
                          </div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {Array.from({ length: rowCount }).map((_, ri) => (
                      <GridRow
                        key={ri}
                        rowIdx={ri}
                        cols={columns}
                        values={rows[ri]}
                        rowH={ROW_H}
                        cellBg={pal.cell}
                        numBg={pal.rownum}
                        onChange={onCellChange}
                        onKeyDown={onCellKeyDown}
                        onPaste={onCellPaste}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </div>

      {/* ── BOTTOM BAR ── */}
      <div style={{ ...S.bottombar, background: pal.band }}>
        <button type="button" style={S.notional} onClick={generateNotional} disabled={columns.length === 0}>
          {renderIconByName('clean', 14, '#7C3AED')}
          Generate notional data
        </button>
        <button type="button" style={{ ...S.iconBtn, marginLeft: 'auto' }} aria-label="Collapse">
          {renderIconByName('double-chevron-up', 15, 'var(--ws-text-tertiary)')}
        </button>
      </div>

      {/* "From dataset" — the shared file browser, gated to datasets. We adopt
          only the picked dataset's schema (columns + base types), not its data. */}
      {showDatasetBrowser && (
        <FileBrowserModal
          userId={user?.id ?? ''}
          mode="single"
          title="Use a dataset's schema"
          confirmLabel="Use schema"
          selectableTypes={['dataset']}
          onConfirm={adoptDatasetSchema}
          onClose={() => setShowDatasetBrowser(false)}
        />
      )}
    </div>
  );
}
