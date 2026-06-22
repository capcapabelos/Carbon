// components/sources/explore/ExportColumnSelect.tsx
// Searchable column dropdown for the export column-mapping UI.
//
// Each column renders with the icon of its base type from our global
// catalog — the raw source/destination SQL type is extrapolated to a
// canonical base type via normalizeDbType, then getTypeMeta gives the
// Blueprint icon (numerical / citation / segmented-control / …). Used for
// BOTH the dataset side and the destination-table side of every mapping.

'use client';

import React, { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { normalizeDbType, getTypeMeta } from '@/lib/types/base-types';

interface ColumnDef {
  name: string;
  type: string;
}

interface ExportColumnSelectProps {
  columns: ColumnDef[];
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  /** Column names already mapped in OTHER rows on this side — hidden from
   *  the list so the same column can't be picked twice. The current row's
   *  own `value` is always kept visible. */
  excludeValues?: string[];
}

function typeIcon(type: string | undefined, size: number) {
  const meta = getTypeMeta(normalizeDbType(type || 'string'));
  return renderIconByName(meta.icon, size, meta.color);
}

export default function ExportColumnSelect({ columns, value, onChange, placeholder, excludeValues }: ExportColumnSelectProps) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const [pos, setPos] = useState<{ left: number; width: number; top?: number; bottom?: number; maxH: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const selectedCol = columns.find(c => c.name === value);

  // Columns taken by other rows on this side are hidden — except the
  // current row's own value, which always stays selectable.
  const excludeSet = useMemo(
    () => new Set((excludeValues || []).filter(v => v && v !== value)),
    [excludeValues, value],
  );
  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return columns;
    return columns.filter(c => c.name.toLowerCase().includes(q));
  }, [filter, columns]);

  const computePos = useCallback(() => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.max(rect.width, 220);
    const left = Math.min(Math.max(8, rect.left), window.innerWidth - width - 8);
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    if (spaceBelow >= 180 || spaceBelow >= spaceAbove) {
      // Drop below — anchor the popup's TOP to the trigger's bottom.
      setPos({ left, width, top: rect.bottom + 4, maxH: Math.max(140, spaceBelow - 12) });
    } else {
      // Flip above — anchor the popup's BOTTOM to the trigger's top so a
      // short list hugs the trigger instead of floating up the screen.
      setPos({ left, width, bottom: window.innerHeight - rect.top + 4, maxH: Math.max(140, spaceAbove - 12) });
    }
  }, []);

  useLayoutEffect(() => { if (open) computePos(); }, [open, computePos]);

  // Keep the popup glued to the trigger when any ancestor scrolls or the
  // window resizes (capture phase catches scrolls in inner containers).
  useEffect(() => {
    if (!open) return;
    const onMove = () => computePos();
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);
    return () => {
      window.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
    };
  }, [open, computePos]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      if (triggerRef.current?.contains(t)) return;
      if (popupRef.current?.contains(t)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  useEffect(() => {
    if (!open) { setFilter(''); return; }
    const r = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(r);
  }, [open]);

  const popup = open && pos && typeof document !== 'undefined'
    ? createPortal(
        <div
          ref={popupRef} role="listbox"
          style={{ position: 'fixed', top: pos.top, bottom: pos.bottom, left: pos.left, width: pos.width, maxHeight: pos.maxH, zIndex: 1200, background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)', borderRadius: 5, boxShadow: '0 6px 24px rgba(16,22,26,0.18)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
        >
          <div style={{ padding: 8, borderBottom: '1px solid var(--ws-border-light)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px', border: '1px solid #2d72d2', borderRadius: 3, boxShadow: '0 0 0 2px rgba(45,114,210,0.15)' }}>
              <span style={{ display: 'inline-flex', color: 'var(--ws-text-tertiary)' }}>{renderIconByName('search', 13, 'currentColor')}</span>
              <input
                ref={inputRef} value={filter} onChange={e => setFilter(e.target.value)} placeholder="Search for columns…"
                style={{ border: 'none', background: 'transparent', flex: 1, fontSize: 13, outline: 'none', fontFamily: 'inherit', color: 'var(--ws-text)' }}
              />
            </div>
          </div>
          <div style={{ flex: 1, overflowY: 'auto', padding: 4 }}>
            {visible.length === 0 ? (
              <div style={{ padding: 16, textAlign: 'center', fontSize: 12.5, color: 'var(--ws-text-tertiary)' }}>No matches</div>
            ) : visible.map(c => {
              const isSel = c.name === value;
              const isUsed = excludeSet.has(c.name);
              return (
                <button
                  key={c.name} type="button" role="option" aria-selected={isSel} disabled={isUsed}
                  onClick={() => { if (isUsed) return; onChange(c.name); setOpen(false); }}
                  title={isUsed ? 'Already mapped in another row' : undefined}
                  style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left', padding: '7px 10px', border: 'none', borderRadius: 3, cursor: isUsed ? 'not-allowed' : 'pointer', background: isSel ? 'rgba(45,114,210,0.1)' : 'transparent', color: 'var(--ws-text)', opacity: isUsed ? 0.45 : 1 }}
                  onMouseEnter={e => { if (!isSel && !isUsed) e.currentTarget.style.background = 'var(--ws-bg-subtle)'; }}
                  onMouseLeave={e => { if (!isSel) e.currentTarget.style.background = 'transparent'; }}
                >
                  <span style={{ display: 'inline-flex', flexShrink: 0 }}>{typeIcon(c.type, 14)}</span>
                  <span style={{ flex: 1, minWidth: 0, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.name}</span>
                  {isSel ? (
                    <span style={{ display: 'inline-flex', flexShrink: 0, color: '#2d72d2' }}>{renderIconByName('small-tick', 16, 'currentColor')}</span>
                  ) : isUsed ? (
                    <span style={{ fontSize: 10.5, color: 'var(--ws-text-tertiary)', flexShrink: 0, fontWeight: 500 }}>in use</span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>,
        document.body,
      )
    : null;

  return (
    <>
      <button
        ref={triggerRef} type="button"
        onClick={e => { e.stopPropagation(); setOpen(v => !v); }}
        aria-haspopup="listbox" aria-expanded={open}
        style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1, height: 34, border: `1px solid ${open ? '#2d72d2' : 'var(--ws-border)'}`, boxShadow: open ? '0 0 0 2px rgba(45,114,210,0.15)' : undefined, borderRadius: 3, padding: '0 8px', background: 'var(--ws-bg-elevated)', cursor: 'pointer', fontFamily: 'inherit' }}
      >
        {selectedCol && <span style={{ display: 'inline-flex', flexShrink: 0 }}>{typeIcon(selectedCol.type, 14)}</span>}
        <span style={{ flex: 1, minWidth: 0, textAlign: 'left', fontSize: 13, color: selectedCol ? 'var(--ws-text)' : 'var(--ws-text-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {selectedCol ? selectedCol.name : (placeholder || 'Select column…')}
        </span>
        <span style={{ display: 'inline-flex', flexShrink: 0, color: 'var(--ws-text-tertiary)' }}>{renderIconByName('caret-down', 14, 'currentColor')}</span>
      </button>
      {popup}
    </>
  );
}
