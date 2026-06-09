// components/workspace/tabs/objectexplorer/ObjectResultsTable.tsx
// ═══════════════════════════════════════════════════════════════════
// Results — the real, paginated object table for an object type.
//
// • Page-button pagination (Datasets-tab style): one page at a time via
//   offset (`page`/`limit`), with prev/next controls + a "Page X of N"
//   footer. Never loads the whole type at once (can be thousands).
// • Sticky header (vertical scroll). Every property is a column;
//   horizontal scroll (eased) handles width. The Title column scrolls
//   with the rest.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Check, Settings2, GripVertical, ChevronLeft, ChevronRight } from 'lucide-react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import { renderDataTypeIcon } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { toCanonicalName } from '@/lib/types/base-types';
import { ObjectTypeStatusIcon } from '../modelmanager/objecttype/objectTypeStatus';
import { useObjectTypeStatus } from '../../shared/useObjectTypeStatus';
import { type Tokens } from './tokens';
import { useObjectFavorites } from './objectFavorites';
import DarkTooltip from './DarkTooltip';

interface Prop {
  id: string;
  column_name: string;
  display_name: string;
  data_type: string;
}

interface Props {
  t: Tokens;
  objectTypeId: string;
  icon: string;
  color: string;
  props: Prop[];
  total?: number;
  search?: string;
  // Checkboxes are opt-in. Object Explorer turns them on (selection drives the
  // Selection Preview pane); the Model Manager leaves them off.
  selectable?: boolean;
  selectedIds?: Set<string>;
  onTotal?: (n: number) => void;
  onSelectionChange?: (ids: Set<string>, objects: any[]) => void;
  onOpenObject: (id: string, name: string, siblings?: { id: string; name: string }[], index?: number, total?: number) => void;
}

const ROW_H = 42;
const HEADER_H = 40;
const TITLE_W = 300;
const PROP_W = 176;
const PAGE = 50;

function fmtCell(v: any): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'object') return JSON.stringify(v).slice(0, 80);
  return String(v);
}

// ── Offset-paginated page loader ──
function useObjectPage(objectTypeId: string, search: string | undefined, page: number) {
  const [rows, setRows] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const params = new URLSearchParams({ objectTypeId, page: String(page + 1), limit: String(PAGE) });
    if (search) params.set('search', search);
    fetch(`/api/model/objects?${params.toString()}`)
      .then(r => (r.ok ? r.json() : null))
      .catch(() => null)
      .then(j => {
        if (!alive) return;
        setRows(j?.objects || []);
        if (typeof j?.total === 'number') setTotal(j.total);
        setLoading(false);
      });
    return () => { alive = false; };
  }, [objectTypeId, search, page]);

  return { rows, total, loading };
}

export default function ObjectResultsTable({ t, objectTypeId, icon, color, props, total, search, selectable, selectedIds, onTotal, onSelectionChange, onOpenObject }: Props) {
  const fav = useObjectFavorites();
  const statusOf = useObjectTypeStatus();
  const parentStatus = statusOf(objectTypeId);
  const [page, setPage] = useState(0);
  const { rows, total: fetchedTotal, loading } = useObjectPage(objectTypeId, search, page);
  useEffect(() => { onTotal?.(fetchedTotal); }, [fetchedTotal, onTotal]);
  // Back to page 1 whenever the type or the search changes.
  useEffect(() => { setPage(0); }, [objectTypeId, search]);

  const scrollRef = useRef<HTMLDivElement>(null);
  // Controlled when the parent passes `selectedIds` (so it can clear from the
  // preview pane); uncontrolled otherwise.
  const [internalSel, setInternalSel] = useState<Set<string>>(new Set());
  const selected = selectedIds ?? internalSel;

  const totalPages = Math.max(1, Math.ceil(fetchedTotal / PAGE));

  // Favorited objects float to the top of the current page.
  const sortedRows = useMemo(
    () => [...rows].sort((a, b) => (fav.has(b.id) ? 1 : 0) - (fav.has(a.id) ? 1 : 0)),
    [rows, fav.version]);

  const totalWidth = TITLE_W + props.length * PROP_W;

  const emit = useCallback((next: Set<string>) => {
    if (selectedIds === undefined) setInternalSel(next);
    onSelectionChange?.(next, sortedRows.filter(r => next.has(r.id)));
  }, [selectedIds, onSelectionChange, sortedRows]);
  const toggle = useCallback((id: string) => {
    const next = new Set(selected);
    next.has(id) ? next.delete(id) : next.add(id);
    emit(next);
  }, [selected, emit]);
  const allPageSelected = rows.length > 0 && rows.every(r => selected.has(r.id));
  const toggleAll = useCallback(() => {
    emit(allPageSelected ? new Set() : new Set(rows.map(r => r.id)));
  }, [allPageSelected, rows, emit]);

  // Changing pages resets the selection (so the preview pane never references
  // off-page objects) and scrolls back to the top.
  const goToPage = useCallback((p: number) => {
    const np = Math.max(0, Math.min(totalPages - 1, p));
    if (np === page) return;
    setPage(np);
    emit(new Set());
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [page, totalPages, emit]);

  // Eased horizontal scrolling — wheel / shift-wheel / trackpad swipe glides
  // toward a target instead of stepping. Vertical scroll is left untouched.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let target = el.scrollLeft;
    let raf = 0;
    let running = false;
    const tick = () => {
      const diff = target - el.scrollLeft;
      if (Math.abs(diff) < 0.5) { el.scrollLeft = target; running = false; return; }
      el.scrollLeft += diff * 0.22;
      raf = requestAnimationFrame(tick);
    };
    const onWheel = (e: WheelEvent) => {
      const horizontal = e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY);
      if (!horizontal) return;
      const max = el.scrollWidth - el.clientWidth;
      if (max <= 0) return;
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (delta === 0) return;
      e.preventDefault();
      if (!running) target = el.scrollLeft;
      target = Math.max(0, Math.min(max, target + delta));
      if (!running) { running = true; raf = requestAnimationFrame(tick); }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => { el.removeEventListener('wheel', onWheel); cancelAnimationFrame(raf); };
  }, []);

  return (
    <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column' }}>
      <div ref={scrollRef} style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: '0 20px', background: t.surface, isolation: 'isolate' }}>
        <div style={{ width: totalWidth, position: 'relative' }}>
          {/* ── Sticky header ── */}
          <div style={{
            display: 'flex', position: 'sticky', top: 0, zIndex: 3, height: HEADER_H,
            background: t.surfaceAlt, borderBottom: `1px solid ${t.border}`,
          }}>
            <HeaderCell t={t} width={TITLE_W} borderRight>
              {selectable && <Checkbox t={t} checked={allPageSelected} onClick={toggleAll} />}
              <span style={{ marginLeft: selectable ? 8 : 0 }}>Title</span>
              <ObjectTypeStatusIcon status={parentStatus} size={13} />
            </HeaderCell>
            {props.map(p => (
              <HeaderCell key={p.id} t={t} width={PROP_W}>
                <GripVertical size={11} style={{ color: t.textFaint, flexShrink: 0, opacity: 0.6 }} />
                <DarkTooltip label={toCanonicalName(p.data_type)}>
                  <span style={{ display: 'inline-flex', width: 14, height: 14, alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    {renderDataTypeIcon(p.data_type, 13)}
                  </span>
                </DarkTooltip>
                <span style={{
                  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                }}>{p.display_name || p.column_name}</span>
                <ObjectTypeStatusIcon status={parentStatus} size={13} />
              </HeaderCell>
            ))}
            {/* gear pinned to the right */}
            <button style={{
              position: 'sticky', right: 0, marginLeft: 'auto', display: 'flex', alignItems: 'center',
              justifyContent: 'center', width: 38, height: HEADER_H - 1, border: 'none',
              borderLeft: `1px solid ${t.borderSoft}`, background: t.surfaceAlt, cursor: 'pointer',
              color: t.textMuted, zIndex: 4,
            }}>
              <Settings2 size={14} />
            </button>
          </div>

          {/* ── Rows (current page) ── */}
          {sortedRows.map((o, idx) => (
            <Row key={o.id} t={t} o={o} icon={icon} color={color} propsList={props} width={totalWidth}
              selectable={!!selectable}
              selected={selected.has(o.id)} onToggle={() => toggle(o.id)}
              isFav={fav.has(o.id)} onToggleFav={() => fav.toggle(o.id, { name: o.name || o.id, icon, color, typeId: objectTypeId })}
              onOpen={() => onOpenObject(o.id, o.name, sortedRows.map(r => ({ id: r.id, name: r.name })), idx, total ?? fetchedTotal)} />
          ))}

          {!loading && rows.length === 0 && (
            <div style={{ position: 'sticky', left: 0, padding: '40px 4px', textAlign: 'center', fontSize: 13, color: t.textFaint }}>
              No objects.
            </div>
          )}
        </div>
      </div>

      {/* ── Pagination footer ── */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 12, padding: '6px 16px', flexShrink: 0,
        borderTop: `1px solid ${t.border}`, background: t.surfaceAlt, minHeight: 36,
        fontSize: 11.5, color: t.textMuted,
      }}>
        <span style={{ fontWeight: 500 }}>
          {loading
            ? 'Loading…'
            : `Page ${page + 1} of ${totalPages} · ${fetchedTotal.toLocaleString()} object${fetchedTotal === 1 ? '' : 's'}`}
        </span>
        <div style={{ flex: 1 }} />
        <PageBtn t={t} disabled={page <= 0 || loading} onClick={() => goToPage(page - 1)}><ChevronLeft size={14} /></PageBtn>
        <span style={{ fontSize: 11, fontWeight: 600, color: t.text, minWidth: 54, textAlign: 'center' }}>{page + 1} / {totalPages}</span>
        <PageBtn t={t} disabled={page >= totalPages - 1 || loading} onClick={() => goToPage(page + 1)}><ChevronRight size={14} /></PageBtn>
      </div>
    </div>
  );
}

// ============================================================================
// PIECES
// ============================================================================

function HeaderCell({ t, width, borderRight, children }: {
  t: Tokens; width: number; borderRight?: boolean; children: React.ReactNode;
}) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 6, width, flexShrink: 0,
      padding: '0 14px', fontSize: 10.5, fontWeight: 600, letterSpacing: '0.04em',
      textTransform: 'uppercase', color: t.textFaint, whiteSpace: 'nowrap',
      ...(borderRight ? { borderRight: `1px solid ${t.border}` } : {}),
    }}>
      {children}
    </div>
  );
}

function Row({ t, o, icon, color, propsList, width, selectable, selected, isFav, onToggle, onToggleFav, onOpen }: {
  t: Tokens; o: any; icon: string; color: string; propsList: Prop[];
  width: number; selectable: boolean; selected: boolean; isFav: boolean;
  onToggle: () => void; onToggleFav: () => void; onOpen: () => void;
}) {
  const [h, setH] = useState(false);
  const rowBg = selected ? t.accentBg : (h ? t.hover : 'transparent');
  return (
    <div onMouseEnter={() => setH(true)} onMouseLeave={() => setH(false)} style={{
      height: ROW_H, width, display: 'flex', alignItems: 'center', background: rowBg,
      borderBottom: `1px solid ${t.borderSoft}`,
    }}>
      {/* title cell */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 8,
        width: TITLE_W, height: '100%', flexShrink: 0, padding: '0 14px',
        borderRight: `1px solid ${t.borderSoft}`,
      }}>
        {selectable && <Checkbox t={t} checked={selected} onClick={onToggle} />}
        <span style={{ width: 22, height: 22, borderRadius: 4, flexShrink: 0, background: `${color}18`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          {renderIconByName(icon, 12, color)}
        </span>
        <button onClick={onOpen} style={{
          flex: 1, minWidth: 0, textAlign: 'left', border: 'none', background: 'transparent', cursor: 'pointer',
          padding: 0, fontFamily: 'inherit', fontSize: 12.5, fontWeight: 500, color: t.accent,
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        }}>{o.name || o.id}</button>
        <button onClick={e => { e.stopPropagation(); onToggleFav(); }} title={isFav ? 'Remove from favorites' : 'Add to favorites'} style={{
          display: 'flex', alignItems: 'center', justifyContent: 'center', width: 22, height: 22, flexShrink: 0,
          borderRadius: 4, border: 'none', background: 'transparent', cursor: 'pointer', padding: 0,
          opacity: isFav ? 1 : (h ? 0.7 : 0), transition: 'opacity 0.12s ease',
        }}>
          {renderIconByName(isFav ? 'star' : 'star-empty', 13, isFav ? '#f59e0b' : t.textFaint)}
        </button>
      </div>
      {/* property cells */}
      {propsList.map(p => (
        <div key={p.id} style={{
          width: PROP_W, flexShrink: 0, padding: '0 14px', fontSize: 12.5, color: t.textMuted,
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        }}>{fmtCell(o.properties?.[p.column_name])}</div>
      ))}
    </div>
  );
}

function PageBtn({ t, disabled, onClick, children }: { t: Tokens; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} disabled={disabled} style={{
      display: 'flex', alignItems: 'center', justifyContent: 'center', width: 28, height: 28, borderRadius: 4,
      background: 'transparent', border: `1px solid ${t.border}`, color: t.textMuted,
      cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.35 : 1,
    }}>
      {children}
    </button>
  );
}

function Checkbox({ t, checked, onClick }: { t: Tokens; checked: boolean; onClick: () => void }) {
  return (
    <button onClick={e => { e.stopPropagation(); onClick(); }} style={{
      display: 'flex', alignItems: 'center', justifyContent: 'center', width: 16, height: 16, flexShrink: 0,
      borderRadius: 3, cursor: 'pointer', padding: 0,
      border: `1.5px solid ${checked ? t.accentSolid : t.border}`,
      background: checked ? t.accentSolid : 'transparent',
    }}>
      {checked && <Check size={11} style={{ color: '#fff' }} strokeWidth={3} />}
    </button>
  );
}
