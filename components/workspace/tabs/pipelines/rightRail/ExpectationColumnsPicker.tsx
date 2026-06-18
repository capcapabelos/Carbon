'use client';

// components/workspace/tabs/pipelines/rightRail/ExpectationColumnsPicker.tsx
// Multi-column picker for the Primary key data expectation. Layout
// calqued from Foundry: selected columns render as removable chips
// (base-type icon + name), a search input opens a portalled dropdown
// of the remaining columns, and a "Drag to reorder / Sort
// alphabetically" list lets the user order the composite key (order
// matters for the emitted uniqueness check). Controlled — the owner
// stages everything behind the popover's Apply/Cancel.

import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
} from 'react';
import { createPortal } from 'react-dom';
import { Search, X, GripVertical, ArrowDownAZ, Check } from 'lucide-react';
import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';
import { renderDataTypeIcon, getTypeLabel } from '../../modelmanager/objecttype/IconColorPicker';
import styles from './expectationColumnsPicker.module.css';

interface Props {
  available: SchemaColumn[];
  loading?: boolean;
  selected: string[];
  onChange: (next: string[]) => void;
}

const DROPDOWN_MAX_HEIGHT = 320;

export function ExpectationColumnsPicker({ available, loading, selected, onChange }: Props) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const [dragIdx, setDragIdx] = useState<number | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const typeOf = useCallback(
    (name: string) => available.find((c) => c.name === name)?.type ?? 'String',
    [available],
  );

  const candidates = useMemo(() => {
    const q = query.trim().toLowerCase();
    return available.filter(
      (c) => !selectedSet.has(c.name) && (!q || c.name.toLowerCase().includes(q)),
    );
  }, [available, query, selectedSet]);

  const add = (name: string) => {
    if (!selectedSet.has(name)) onChange([...selected, name]);
    setQuery('');
  };
  const remove = (name: string) => onChange(selected.filter((n) => n !== name));
  const sortAlpha = () => onChange([...selected].sort((a, b) => a.localeCompare(b)));

  const reorder = (from: number, to: number) => {
    if (from === to) return;
    const next = [...selected];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    onChange(next);
  };

  // ── Dropdown positioning + lifecycle ───────────────────────
  const updatePos = useCallback(() => {
    const el = inputRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    let top = r.bottom + 4;
    if (top + DROPDOWN_MAX_HEIGHT > window.innerHeight - 12 && r.top > DROPDOWN_MAX_HEIGHT + 16) {
      top = r.top - DROPDOWN_MAX_HEIGHT - 4;
    }
    setPos({ top, left: r.left, width: r.width });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePos();
    const onSR = () => updatePos();
    window.addEventListener('scroll', onSR, true);
    window.addEventListener('resize', onSR);
    return () => {
      window.removeEventListener('scroll', onSR, true);
      window.removeEventListener('resize', onSR);
    };
  }, [open, updatePos]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (dropdownRef.current?.contains(t)) return;
      if (inputRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  return (
    <div className={styles.root}>
      <div className={styles.label}>
        Columns <span className={styles.required}>*</span>
      </div>

      {/* ── Selected chips ─────────────────────────────────── */}
      {selected.length > 0 && (
        <div className={styles.chips}>
          {selected.map((name) => (
            <span key={name} className={styles.chip} title={`${name} · ${getTypeLabel(typeOf(name))}`}>
              <span className={styles.chipIcon}>{renderDataTypeIcon(typeOf(name), 12, 'currentColor')}</span>
              <span className={styles.chipName}>{name}</span>
              <button
                type="button"
                className={styles.chipRemove}
                onClick={() => remove(name)}
                aria-label={`Remove ${name}`}
              >
                <X size={11} />
              </button>
            </span>
          ))}
        </div>
      )}

      {/* ── Search → dropdown of remaining columns ─────────── */}
      <div className={styles.searchRow}>
        <Search size={12} className={styles.searchIcon} />
        <input
          ref={inputRef}
          type="text"
          className={styles.searchInput}
          placeholder="Search for columns…"
          value={query}
          onChange={(e) => { setQuery(e.target.value); if (!open) setOpen(true); }}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
        />
      </div>

      {/* ── Reorder list ───────────────────────────────────── */}
      {selected.length > 0 && (
        <div className={styles.reorder}>
          <div className={styles.reorderHead}>
            <span>Drag to reorder</span>
            <button type="button" className={styles.sortBtn} onClick={sortAlpha}>
              <ArrowDownAZ size={13} />
              <span>Sort alphabetically</span>
            </button>
          </div>
          <ul className={styles.reorderList}>
            {selected.map((name, i) => (
              <li
                key={name}
                className={`${styles.reorderRow} ${dragIdx === i ? styles.reorderRowDragging : ''}`}
                draggable
                onDragStart={() => setDragIdx(i)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => { if (dragIdx !== null) reorder(dragIdx, i); setDragIdx(null); }}
                onDragEnd={() => setDragIdx(null)}
              >
                <GripVertical size={13} className={styles.grip} />
                <span className={styles.reorderName}>{name}</span>
                <span className={styles.reorderType}>{getTypeLabel(typeOf(name))}</span>
                <button
                  type="button"
                  className={styles.reorderRemove}
                  onClick={() => remove(name)}
                  aria-label={`Remove ${name}`}
                >
                  <X size={12} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {open && pos && typeof document !== 'undefined' && createPortal(
        <div
          ref={dropdownRef}
          className={styles.dropdown}
          data-exp-col-menu
          role="listbox"
          style={{ top: pos.top, left: pos.left, width: pos.width }}
        >
          {candidates.length === 0 ? (
            <div className={styles.empty}>
              {loading ? 'Loading columns…' : available.length === 0 ? 'No columns in upstream' : 'No more columns'}
            </div>
          ) : (
            candidates.map((c) => (
              <button
                key={c.name}
                type="button"
                role="option"
                className={styles.option}
                onClick={() => add(c.name)}
              >
                <span className={styles.optionIcon}>{renderDataTypeIcon(c.type, 12, 'currentColor')}</span>
                <span className={styles.optionName}>{c.name}</span>
                <span className={styles.optionType}>{getTypeLabel(c.type)}</span>
              </button>
            ))
          )}
        </div>,
        document.body,
      )}
    </div>
  );
}
