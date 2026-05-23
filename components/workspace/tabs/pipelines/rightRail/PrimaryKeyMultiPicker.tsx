'use client';

// components/workspace/tabs/pipelines/rightRail/PrimaryKeyMultiPicker.tsx
// Multi-select column picker for write modes that need a primary key
// (snapshot_replace, append_new). Layout calqued from Foundry's PK
// picker — closed state shows only the search input; clicking the
// input opens a portalled dropdown panel underneath with the counter,
// filter pills (Selected / Not selected), bulk actions and the
// scrollable column list. Selecting columns never closes the panel —
// only outside-click / Escape do, so the user can pick multiple in
// one go.
//
// Pure controlled component on selection. Owner passes the columns +
// the current selection; the picker fires a single `onChange(next)`
// per toggle. No internal "draft" — the popover above already stages
// everything behind Apply / Cancel.

import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
} from 'react';
import { createPortal } from 'react-dom';
import { Search, X, Check, Filter } from 'lucide-react';
import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';
import styles from './primaryKeyMultiPicker.module.css';

interface Props {
  /** Upstream columns to choose from. */
  available: SchemaColumn[];
  /** True while the canvas-wide schema cache is still fetching the
   *  upstream. Lets the picker show "Loading columns…" instead of
   *  "No columns in upstream" when the popover opens before the
   *  batch fetch resolves. */
  loading?: boolean;
  /** Currently-selected column names. Ordered as the user picked. */
  selected: string[];
  /** Maximum picks allowed. `undefined` = no cap (multi-select with
   *  composite-PK semantics, the default for dataset outputs).
   *  `1` = single-select: clicking a new column REPLACES the
   *  selection, and the "Select all" affordance is hidden because
   *  it'd violate the cap. Used by object_type outputs whose
   *  `object_types.primary_key_column` is a single TEXT field.
   *  Other `N>1` values aren't currently exercised. */
  max?: number;
  /** Fired on every toggle / clear / bulk-select. */
  onChange: (next: string[]) => void;
}

type FilterMode = 'all' | 'selected' | 'not_selected';

// Dropdown vertical budget. Sized to comfortably show ~18 rows
// before scrolling kicks in on the inner column list — large enough
// for the user to skim a wide upstream (datasets in the wild reach
// 1k+ columns) without the dropdown taking over the viewport.
const DROPDOWN_MAX_HEIGHT = 440;

export function PrimaryKeyMultiPicker({
  available, loading, selected, onChange, max,
}: Props) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterMode>('all');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [dropdownPos, setDropdownPos] = useState<{ top: number; left: number; width: number } | null>(null);

  const inputRef    = useRef<HTMLInputElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const selectedSet = useMemo(() => new Set(selected), [selected]);

  const toggle = (name: string) => {
    if (selectedSet.has(name)) {
      // De-selecting an existing pick always works regardless of cap.
      onChange(selected.filter((c) => c !== name));
      return;
    }
    if (max === 1) {
      // Single-select semantics: a new pick REPLACES whatever was
      // selected before. The cap can only be reached by holding 1
      // pick, so any additional click is a swap.
      onChange([name]);
      return;
    }
    if (max !== undefined && selected.length >= max) {
      // Cap reached on a multi-pick picker — ignore the click rather
      // than silently FIFO-evict (which would surprise the user).
      // max > 1 isn't currently exercised in the app, but the guard
      // keeps the contract honest if a future caller opts in.
      return;
    }
    onChange([...selected, name]);
  };

  const selectAll = () => {
    const existing = selected.filter((c) => available.some((a) => a.name === c));
    const remaining = available
      .map((a) => a.name)
      .filter((n) => !selectedSet.has(n));
    onChange([...existing, ...remaining]);
  };
  const deselectAll = () => onChange([]);
  const clearAll    = () => onChange([]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return available.filter((col) => {
      if (q && !col.name.toLowerCase().includes(q)) return false;
      if (filter === 'selected'     && !selectedSet.has(col.name)) return false;
      if (filter === 'not_selected' &&  selectedSet.has(col.name)) return false;
      return true;
    });
  }, [available, query, filter, selectedSet]);

  // ── Dropdown positioning + lifecycle ───────────────────────
  const updatePos = useCallback(() => {
    const el = inputRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    let top = r.bottom + 4;
    // Flip above the input when the dropdown wouldn't fit below
    // AND there's enough room above. Keeps the column list accessible
    // when the popover sits near the viewport's bottom edge.
    if (top + DROPDOWN_MAX_HEIGHT > window.innerHeight - 12
        && r.top > DROPDOWN_MAX_HEIGHT + 16) {
      top = r.top - DROPDOWN_MAX_HEIGHT - 4;
    }
    setDropdownPos({ top, left: r.left, width: r.width });
  }, []);

  useLayoutEffect(() => {
    if (!dropdownOpen) return;
    updatePos();
    const onSR = () => updatePos();
    window.addEventListener('scroll', onSR, true);
    window.addEventListener('resize', onSR);
    return () => {
      window.removeEventListener('scroll', onSR, true);
      window.removeEventListener('resize', onSR);
    };
  }, [dropdownOpen, updatePos]);

  useEffect(() => {
    if (!dropdownOpen) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (dropdownRef.current?.contains(t)) return;
      if (inputRef.current?.contains(t)) return;
      setDropdownOpen(false);
    };
    // Capture-phase Escape so it fires BEFORE the parent popover's
    // bubble-phase handler — without this, hitting Escape with the
    // dropdown open would close the popover entirely instead of
    // just collapsing the dropdown.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [dropdownOpen]);

  const hasSelection = selected.length > 0;
  const canSelectAll = available.length > 0 && selected.length < available.length;
  const canDeselectAll = hasSelection;
  // "Select all" is meaningless under a single-select cap — hide
  // rather than disable so the bulk row reads cleanly. "Deselect
  // all" still works (clears the single pick) so it stays visible.
  const showSelectAll = max !== 1;

  return (
    <div className={styles.root}>
      <div className={styles.label}>
        Primary keys <span className={styles.requiredMark}>*</span>
      </div>

      {/* ── Selected pills row — only when there's a selection ─ */}
      {hasSelection && (
        <div className={styles.pillsRow}>
          <div className={styles.pillsScroll}>
            {selected.map((name) => {
              const col = available.find((c) => c.name === name);
              return (
                <span key={name} className={styles.pill} title={col?.type ?? ''}>
                  {col?.type && (
                    <span className={styles.pillType}>{abbreviateType(col.type)}</span>
                  )}
                  <span className={styles.pillName}>{name}</span>
                  <button
                    type="button"
                    className={styles.pillRemove}
                    onClick={() => toggle(name)}
                    aria-label={`Remove ${name} from primary key`}
                  >
                    <X size={11} />
                  </button>
                </span>
              );
            })}
          </div>
          <button
            type="button"
            className={styles.clearAllBtn}
            onClick={clearAll}
            aria-label="Clear all selected"
            title="Clear all"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* ── Search input acts as the dropdown trigger ─────── */}
      <div className={styles.searchRow}>
        <Search size={12} className={styles.searchIcon} />
        <input
          ref={inputRef}
          type="text"
          className={styles.searchInput}
          placeholder="Search for columns…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!dropdownOpen) setDropdownOpen(true);
          }}
          onFocus={() => setDropdownOpen(true)}
          onClick={() => setDropdownOpen(true)}
        />
      </div>

      {/* ── Dropdown panel — portalled to escape the popover's
       *    overflow box so it can extend past the popover bottom. */}
      {dropdownOpen && dropdownPos && typeof document !== 'undefined' && createPortal(
        <div
          ref={dropdownRef}
          className={styles.dropdown}
          data-pk-menu
          role="listbox"
          aria-label="Primary key columns"
          style={{
            top: dropdownPos.top,
            left: dropdownPos.left,
            width: dropdownPos.width,
          }}
        >
          <div className={styles.statsRow}>
            <span className={styles.statsCount}>
              {selected.length} of {available.length} columns selected
            </span>
            <div className={styles.filterPills}>
              <button
                type="button"
                className={`${styles.filterPill} ${filter === 'selected' ? styles.filterPillOn : ''}`}
                onClick={() => setFilter(filter === 'selected' ? 'all' : 'selected')}
                disabled={available.length === 0}
              >
                <Filter size={10} />
                Selected
              </button>
              <button
                type="button"
                className={`${styles.filterPill} ${filter === 'not_selected' ? styles.filterPillOn : ''}`}
                onClick={() => setFilter(filter === 'not_selected' ? 'all' : 'not_selected')}
                disabled={available.length === 0}
              >
                <Filter size={10} />
                Not selected
              </button>
            </div>
          </div>

          <div className={styles.bulkRow}>
            {showSelectAll && (
              <button
                type="button"
                className={styles.bulkBtn}
                onClick={selectAll}
                disabled={!canSelectAll}
              >
                Select all
              </button>
            )}
            <button
              type="button"
              className={styles.bulkBtn}
              onClick={deselectAll}
              disabled={!canDeselectAll}
            >
              Deselect all
            </button>
          </div>

          <ul className={styles.list}>
            {available.length === 0 && loading && (
              <li className={styles.empty}>Loading columns…</li>
            )}
            {available.length === 0 && !loading && (
              <li className={styles.empty}>No columns in upstream</li>
            )}
            {available.length > 0 && filtered.length === 0 && (
              <li className={styles.empty}>No matches</li>
            )}
            {filtered.map((col) => {
              const on = selectedSet.has(col.name);
              return (
                <li key={col.name}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={on}
                    className={`${styles.row} ${on ? styles.rowOn : ''}`}
                    onClick={() => toggle(col.name)}
                  >
                    <span className={styles.rowName}>{col.name}</span>
                    <span className={styles.rowType}>{col.type ?? ''}</span>
                    {on && <Check size={13} className={styles.rowCheck} />}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>,
        document.body,
      )}
    </div>
  );
}

// Foundry-style short labels for the pill chips — long-form types
// (e.g. `Decimal(10, 7)`) blow out the chip width. Keep the first
// token + any size-suffix in parens. Falls back to the raw type
// when no clean shortening applies.
function abbreviateType(t: string): string {
  if (!t) return '';
  const trimmed = t.trim();
  if (trimmed.length <= 8) return trimmed;
  const parenIdx = trimmed.indexOf('(');
  if (parenIdx > 0) return trimmed.slice(0, parenIdx);
  return trimmed.slice(0, 8);
}
