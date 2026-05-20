// components/workspace/tabs/pipelines/rightRail/ColumnTypeDropdown.tsx
// Single-select dropdown over the upstream column list, gated by a
// type-category filter. The Time-series detail uses three of these
// (Series ID, Time, Value) — each with a different `allow` set —
// and future surfaces (object_type field mapping, dataset writers)
// can drop one in without re-implementing the popup/filter logic.

import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';
import styles from './columnTypeDropdown.module.css';

export type TypeCategory =
  | 'string' | 'integer' | 'long' | 'float'
  | 'boolean' | 'timestamp' | 'date';

const TYPE_LABEL: Record<TypeCategory, string> = {
  string:    'String',
  integer:   'Integer',
  long:      'Long',
  float:     'Float',
  boolean:   'Boolean',
  timestamp: 'Timestamp',
  date:      'Date',
};

// SQL types are messy across drivers; this collapses the common
// variants to the seven categories the dropdown filters on. Order
// matters — bigint must hit `long` before `int`.
export function categorizeType(type: string | undefined | null): TypeCategory {
  const t = (type ?? '').toLowerCase().trim();
  if (!t) return 'string';
  if (t.includes('bool')) return 'boolean';
  if (t === 'bigint' || t === 'long' || t === 'int8') return 'long';
  if (t.includes('timestamp') || t.includes('datetime')) return 'timestamp';
  if (t.includes('date')) return 'date';
  if (t === 'time' || t.startsWith('time ')) return 'date';
  if (t.includes('int') || t === 'smallint' || t === 'serial') return 'integer';
  if (t.includes('float') || t.includes('real') || t.includes('double') ||
      t.includes('decimal') || t.includes('numeric'))
    return 'float';
  return 'string';
}

interface Props {
  columns: SchemaColumn[];
  /** Categories the user is allowed to pick. Columns of other types
   *  are excluded from the popup entirely — the field's helper text
   *  surfaces what's expected. */
  allow: TypeCategory[];
  value: string | null;
  onChange: (columnName: string | null) => void;
  placeholder?: string;
  /** Optional aria label — defaults to the placeholder for screen
   *  reader narration. */
  ariaLabel?: string;
}

export function ColumnTypeDropdown({
  columns, allow, value, onChange, placeholder = 'Select a column', ariaLabel,
}: Props) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Close on outside click. Listening at document level rather than
  // wrapping a backdrop because the panel below us must stay
  // interactive (other dropdowns mustn't blur each other).
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  // Focus the filter input on open so the user can start typing
  // straight away — matches Foundry's UX.
  useEffect(() => {
    if (open) {
      // requestAnimationFrame so the input has mounted before focus.
      const r = requestAnimationFrame(() => inputRef.current?.focus());
      return () => cancelAnimationFrame(r);
    }
    setFilter('');
  }, [open]);

  const allowed = useMemo(
    () => columns.filter((c) => allow.includes(categorizeType(c.type))),
    [columns, allow],
  );

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return allowed;
    return allowed.filter((c) => c.name.toLowerCase().includes(q));
  }, [allowed, filter]);

  return (
    <div ref={rootRef} className={styles.root}>
      <button
        type="button"
        className={styles.trigger}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel ?? placeholder}
        onClick={() => setOpen((v) => !v)}
      >
        <span className={value ? styles.triggerValue : styles.triggerPlaceholder}>
          {value ?? placeholder}
        </span>
        <ChevronDown size={13} className={styles.triggerChevron} />
      </button>

      {open && (
        <div className={styles.popup} role="listbox">
          <div className={styles.popupSearch}>
            <Search size={12} className={styles.popupSearchIcon} />
            <input
              ref={inputRef}
              type="text"
              className={styles.popupSearchInput}
              placeholder="Filter…"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </div>
          <div className={styles.popupList}>
            {visible.length === 0 ? (
              <div className={styles.popupEmpty}>
                {allowed.length === 0 ? 'No compatible columns' : 'No matches'}
              </div>
            ) : (
              visible.map((c) => {
                const cat = categorizeType(c.type);
                const selected = c.name === value;
                return (
                  <button
                    key={c.name}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    className={`${styles.popupItem} ${selected ? styles.popupItemSelected : ''}`}
                    onClick={() => { onChange(c.name); setOpen(false); }}
                  >
                    <span className={styles.popupItemName}>{c.name}</span>
                    <span className={styles.popupItemType}>{TYPE_LABEL[cat]}</span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
