// components/workspace/tabs/map/MapSelectionPanel.tsx
// ═══════════════════════════════════════════════════════════════════
// "Selection" panel — top-right chrome of the Map app. Foundry-style
// object inspector for the pins selected on the globe.
//
//   • 0 selected           → empty state
//   • N selected, no active → list (click a row to drill in)
//   • active object         → header + Properties / Series / Events tabs,
//                             "← Back to list", a filter, and a key→value
//                             property table (PK gets a key icon, the title
//                             property a flag, "No value" greyed).
//
// Lives INSIDE .mapChrome so it inherits the --mc-* theme tokens (dark mode).
// Selection state is owned by GlobeView; this is presentational + the lazy
// fetch of the active type's property defs (display names + roles).
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import type { MapPoint } from './useMapData';
import type { DrawnShape } from './shapeGeo';

interface PropertyDef { id: string; column_name: string; display_name: string; data_type: string; role: string | null; }

interface Props {
  selected: MapPoint[];          // committed selection (clicked)
  preview: MapPoint[];           // hovered overlap stack (not yet committed)
  activeId: string | null;
  onActivate: (id: string | null) => void;
  onSelect: (id: string, additive: boolean) => void; // commit a preview row
  onRemove: (id: string) => void;
  onClear: () => void;
  onFocus: (pts: MapPoint[]) => void;
  // Drawn-shape annotation (selecting any of the 6 marker artifacts).
  shape: DrawnShape | null;
  onShapeRename: (name: string) => void;
  onShapeNotes: (notes: string) => void;
  onShapeEdit: () => void; // opens the modify bar in the toolbar
  onShapeFocus: () => void;
  onShapeDelete: () => void;
}

interface TypeGroup { key: string; typeName: string; color: string; icon: string; members: MapPoint[]; }

function groupByType(items: MapPoint[]): TypeGroup[] {
  const m = new Map<string, TypeGroup>();
  for (const p of items) {
    const key = p.objectTypeId || p.typeName;
    let g = m.get(key);
    if (!g) { g = { key, typeName: p.typeName, color: p.color, icon: p.icon, members: [] }; m.set(key, g); }
    g.members.push(p);
  }
  return Array.from(m.values());
}

const HIDDEN = new Set([
  'id', 'object_type_id', 'user_id', 'status', 'confidence', 'created_at', 'updated_at',
  'extraction_id', 'created_by', 'primary_key', 'aidetected', 'sourcecontext', 'ai_confidence',
  'source_dataset_ids',
]);

const humanize = (s: string) => s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
const fmt = (v: any): string | null => {
  if (v == null || v === '') return null;
  if (Array.isArray(v)) return v.join(', ');
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
};

// Type property defs cached per object type (display names + roles), shared
// across panel re-opens.
const defsCache = new Map<string, PropertyDef[]>();

function KeyIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="7.5" cy="15.5" r="4.5" /><path d="M10.7 12.3 20 3l1.6 1.6M16.5 6.5 19 9" />
    </svg>
  );
}
function FlagIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 22V4a1 1 0 0 1 1-1h13l-3 4.5L18 11H5" />
    </svg>
  );
}

const iconBtn: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
  width: 26, height: 26, borderRadius: 2, border: 'none', background: 'transparent',
  cursor: 'pointer', color: 'var(--mc-text-muted)', transition: 'background .12s ease', flexShrink: 0,
};

export default function MapSelectionPanel({
  selected, preview, activeId, onActivate, onSelect, onRemove, onClear, onFocus,
  shape, onShapeRename, onShapeNotes, onShapeEdit, onShapeFocus, onShapeDelete,
}: Props) {
  const [collapsed, setCollapsed] = useState(false);
  const [tab, setTab] = useState<'properties' | 'series' | 'events'>('properties');
  const [filter, setFilter] = useState('');
  const [defsVersion, setDefsVersion] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const menuRef = useRef<HTMLDivElement>(null);

  // Annotation drafts (name + notes), committed to the shape on blur.
  const [nameDraft, setNameDraft] = useState('');
  const [notesDraft, setNotesDraft] = useState('');
  useEffect(() => {
    setNameDraft((shape?.meta?.name as string) ?? '');
    setNotesDraft((shape?.meta?.notes as string) ?? '');
    setMenuOpen(false);
  }, [shape?.id]);

  const active = useMemo(() => selected.find((p) => p.id === activeId) ?? null, [selected, activeId]);

  // Committed selection drives the list; with nothing committed, a hovered
  // overlap stack is previewed so the user can pick which to select.
  const showPreview = selected.length === 0 && preview.length > 0;
  const groups = useMemo(() => groupByType(selected.length > 0 ? selected : preview), [selected, preview]);
  const count = selected.length || preview.length;
  const badge = shape ? 1 : count; // the pill counts the shape too
  const toggleGroup = (k: string) => setCollapsedGroups((prev) => { const n = new Set(prev); n.has(k) ? n.delete(k) : n.add(k); return n; });

  // Lazy-fetch the active type's property defs (display names + roles), cached.
  useEffect(() => {
    const otId = active?.objectTypeId;
    if (!otId || defsCache.has(otId)) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/model?objectTypeId=${otId}&include=properties`);
        if (!res.ok) return;
        const data = await res.json();
        if (cancelled) return;
        defsCache.set(otId, Array.isArray(data.properties) ? data.properties : []);
        setDefsVersion((v) => v + 1);
      } catch {}
    })();
    return () => { cancelled = true; };
  }, [active?.objectTypeId]);

  useEffect(() => { setTab('properties'); setFilter(''); setMenuOpen(false); }, [activeId]);

  useEffect(() => {
    if (!menuOpen) return;
    const h = (e: MouseEvent) => { if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [menuOpen]);

  const rows = useMemo(() => {
    if (!active) return [] as { key: string; label: string; value: any; role: string | null; source: 'type' | 'data' }[];
    const defs = (active.objectTypeId && defsCache.get(active.objectTypeId)) || [];
    const used = new Set<string>();
    const out: { key: string; label: string; value: any; role: string | null; source: 'type' | 'data' }[] = [];
    for (const d of defs) {
      if (HIDDEN.has(d.column_name.toLowerCase())) continue;
      used.add(d.column_name);
      out.push({ key: d.column_name, label: d.display_name || humanize(d.column_name), value: active.properties[d.column_name] ?? null, role: d.role, source: 'type' });
    }
    for (const [k, v] of Object.entries(active.properties || {})) {
      if (used.has(k) || HIDDEN.has(k.toLowerCase())) continue;
      used.add(k);
      out.push({ key: k, label: humanize(k), value: v, role: null, source: 'data' });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, defsVersion]);

  const filteredRows = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? rows.filter((r) => r.label.toLowerCase().includes(q)) : rows;
  }, [rows, filter]);

  // ── Collapsed rail ──
  if (collapsed) {
    return (
      <div style={{ pointerEvents: 'auto', marginLeft: 'auto', width: 40, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, padding: '6px 4px', background: 'var(--mc-bg)', border: '1px solid var(--mc-border)', borderRadius: 2, boxShadow: 'var(--mc-shadow)' }}>
        <button title="Expand" onClick={() => setCollapsed(false)} style={iconBtn}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="11 17 6 12 11 7" /><polyline points="18 17 13 12 18 7" /></svg>
        </button>
        <button onClick={() => setCollapsed(false)} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 7, width: 30, padding: '9px 0', borderRadius: 2, border: 'none', background: 'var(--mc-accent-bg)', cursor: 'pointer', color: 'var(--mc-accent)', fontFamily: 'inherit' }}>
          <span style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)', fontSize: 11.5, fontWeight: 600 }}>Selection</span>
          {badge > 0 && <span style={{ fontSize: 10, fontWeight: 700, background: 'var(--mc-accent)', color: '#fff', borderRadius: 8, padding: '0 5px', lineHeight: '15px' }}>{badge}</span>}
        </button>
      </div>
    );
  }

  return (
    <div style={{ pointerEvents: 'auto', marginLeft: 'auto', width: 340, maxHeight: 'calc(100% - 24px)', display: 'flex', flexDirection: 'column', background: 'var(--mc-bg)', border: '1px solid var(--mc-border)', borderRadius: 2, boxShadow: 'var(--mc-shadow)', overflow: 'visible', color: 'var(--mc-text)' }}>
      <style>{'.msel-row:hover,.msel-grouphdr:hover,.msel-menuitem:hover{background:var(--mc-hover-soft)}'}</style>
      {/* Top bar: collapse + "Selection" pill */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 2, padding: 6, borderBottom: '1px solid var(--mc-divider)' }}>
        <button title="Collapse" onClick={() => setCollapsed(true)} style={iconBtn}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="13 17 18 12 13 7" /><polyline points="6 17 11 12 6 7" /></svg>
        </button>
        <div style={{ flex: 1 }} />
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 26, padding: '0 10px', borderRadius: 2, background: 'var(--mc-accent-bg)', color: 'var(--mc-accent)', fontSize: 12.5, fontWeight: 600 }}>
          Selection
          {badge > 0 && <span style={{ fontSize: 10, fontWeight: 700, background: 'var(--mc-accent)', color: '#fff', borderRadius: 8, padding: '0 5px', lineHeight: '15px' }}>{badge}</span>}
        </div>
      </div>

      {/* ── Drawn-shape annotation (any of the 6 marker artifacts) ── */}
      {shape && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '12px 12px 8px' }}>
            <input
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              onBlur={() => onShapeRename(nameDraft)}
              placeholder="New annotation"
              style={{ flex: 1, minWidth: 0, border: 'none', background: 'transparent', color: 'var(--mc-text)', fontSize: 15, fontWeight: 600, fontFamily: 'inherit', outline: 'none', padding: 2 }}
            />
            <button onClick={onShapeEdit} style={editButton}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3" /></svg>
              Edit
            </button>
            <div ref={menuRef} style={{ position: 'relative', flexShrink: 0 }}>
              <button title="More" onClick={() => setMenuOpen((o) => !o)} style={iconBtn}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="5" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="12" cy="19" r="1" /></svg>
              </button>
              {menuOpen && (
                <div style={dropdown}>
                  <button className="msel-menuitem" onClick={() => { onShapeFocus(); setMenuOpen(false); }} style={menuItem}>Focus on map</button>
                  <button className="msel-menuitem" onClick={() => { onShapeDelete(); setMenuOpen(false); }} style={menuItem}>Delete</button>
                </div>
              )}
            </div>
          </div>
          <div style={{ padding: '0 12px 14px' }}>
            <textarea
              value={notesDraft}
              onChange={(e) => setNotesDraft(e.target.value)}
              onBlur={() => onShapeNotes(notesDraft)}
              placeholder="Enter notes here…"
              rows={4}
              style={{ width: '100%', boxSizing: 'border-box', resize: 'vertical', minHeight: 84, padding: '8px 10px', borderRadius: 4, border: '1px solid var(--mc-border)', background: 'var(--mc-bg)', color: 'var(--mc-text)', fontSize: 13, fontFamily: 'inherit', outline: 'none', lineHeight: 1.5 }}
            />
          </div>
        </>
      )}

      {/* ── Empty ── */}
      {!shape && count === 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', padding: '34px 18px 30px', gap: 5 }}>
          <span style={{ color: 'var(--mc-empty-icon)', marginBottom: 4, display: 'inline-flex' }}>
            {renderIconByName('select', 34, 'currentColor')}
          </span>
          <div style={{ fontSize: 14, fontWeight: 600 }}>No selection</div>
          <div style={{ fontSize: 12, color: 'var(--mc-text-faint)', lineHeight: 1.5 }}>Click an object on the map to inspect it.<br /></div>
        </div>
      )}

      {/* ── List view (grouped by object type; preview = hovered overlap stack) ── */}
      {!shape && count > 0 && !active && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '9px 12px 6px' }}>
            <span style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--mc-text-faint)', textTransform: 'uppercase', letterSpacing: '.05em' }}>
              {showPreview ? `${preview.length} overlapping` : `${selected.length} selected`}
            </span>
            {!showPreview && <button onClick={onClear} style={{ border: 'none', background: 'transparent', color: 'var(--mc-text-muted)', fontSize: 11.5, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit', padding: '2px 4px', borderRadius: 2 }}>Clear</button>}
          </div>
          <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '0 8px 10px' }}>
            {groups.map((g) => {
              const open = !collapsedGroups.has(g.key);
              return (
                <div key={g.key} style={{ marginBottom: 4 }}>
                  <div className="msel-grouphdr" onClick={() => toggleGroup(g.key)} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 4px', borderRadius: 3, cursor: 'pointer' }}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--mc-text-muted)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" style={{ transform: open ? 'none' : 'rotate(-90deg)', transition: 'transform .12s ease', flexShrink: 0 }}><polyline points="6 9 12 15 18 9" /></svg>
                    <div style={{ width: 18, height: 18, borderRadius: 4, background: g.color, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{renderIconByName(g.icon || 'cube', 11, 'white')}</div>
                    <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{g.typeName}</span>
                    <span style={{ fontSize: 11, fontWeight: 500, color: 'var(--mc-text-faint)' }}>{g.members.length}</span>
                    <button title="Focus" onClick={(e) => { e.stopPropagation(); onFocus(g.members); }} style={{ ...iconBtn, width: 22, height: 22 }}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /></svg>
                    </button>
                  </div>
                  {open && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 1, padding: '1px 0 2px 8px' }}>
                      {g.members.map((p) => (
                        <div key={p.id} className="msel-row" onClick={() => (showPreview ? onSelect(p.id, false) : onActivate(p.id))}
                          style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '6px 8px', borderRadius: 4, cursor: 'pointer' }}>
                          <div style={{ width: 26, height: 26, borderRadius: 6, background: p.color, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{renderIconByName(p.icon || 'cube', 13, 'white')}</div>
                          <span style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 550, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.name}</span>
                          {!showPreview && (
                            <button title="Remove" onClick={(e) => { e.stopPropagation(); onRemove(p.id); }} style={{ ...iconBtn, width: 22, height: 22 }}>
                              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M5 5l14 14M19 5L5 19" /></svg>
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* ── Detail view ── */}
      {!shape && active && (
        <>
          {selected.length > 1 && (
            <button onClick={() => onActivate(null)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, margin: '8px 8px 0', padding: '4px 6px', border: 'none', background: 'transparent', color: 'var(--mc-text-muted)', fontSize: 12, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit', borderRadius: 2, alignSelf: 'flex-start' }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="19" y1="12" x2="5" y2="12" /><polyline points="12 19 5 12 12 5" /></svg>
              Back to list
            </button>
          )}

          {/* Object header */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '10px 12px 8px' }}>
            <div style={{ width: 34, height: 34, borderRadius: 7, background: active.color, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{renderIconByName(active.icon || 'cube', 17, 'white')}</div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 14, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{active.name}</div>
              <div style={{ fontSize: 11.5, color: 'var(--mc-text-faint)' }}>{active.typeName}</div>
            </div>
            <button title="Focus on map" onClick={() => onFocus([active])} style={iconBtn}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /></svg>
            </button>
            <div ref={menuRef} style={{ position: 'relative' }}>
              <button title="More" onClick={() => setMenuOpen((o) => !o)} style={iconBtn}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="5" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="12" cy="19" r="1" /></svg>
              </button>
              {menuOpen && (
                <div style={{ position: 'absolute', right: 0, top: '100%', marginTop: 4, width: 190, background: 'var(--mc-bg)', border: '1px solid var(--mc-border)', borderRadius: 6, boxShadow: 'var(--mc-shadow)', padding: '4px 0', zIndex: 30 }}>
                  <button className="msel-menuitem" onClick={() => { onFocus([active]); setMenuOpen(false); }} style={menuItem}>Focus on map</button>
                  <button className="msel-menuitem" onClick={() => { onRemove(active.id); setMenuOpen(false); }} style={menuItem}>Remove from selection</button>
                </div>
              )}
            </div>
          </div>

          {/* Tabs */}
          <div style={{ display: 'flex', gap: 2, padding: '0 10px', borderBottom: '1px solid var(--mc-divider)' }}>
            {([['properties', 'Properties'], ['series', 'Series'], ['events', 'Events']] as const).map(([id, label]) => {
              const on = tab === id;
              return (
                <button key={id} onClick={() => setTab(id)} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '8px 6px', border: 'none', borderBottom: `2px solid ${on ? 'var(--mc-accent)' : 'transparent'}`, marginBottom: -1, background: 'transparent', color: on ? 'var(--mc-accent)' : 'var(--mc-text-muted)', fontSize: 12.5, fontWeight: on ? 600 : 500, cursor: 'pointer', fontFamily: 'inherit' }}>
                  {label}
                  {id === 'events' && <span style={{ fontSize: 10, fontWeight: 600, color: 'var(--mc-text-faint)', background: 'var(--mc-hover)', borderRadius: 8, padding: '0 5px', lineHeight: '15px' }}>0</span>}
                </button>
              );
            })}
          </div>

          {/* Filter (Properties only) */}
          {tab === 'properties' && (
            <div style={{ padding: '8px 10px 4px' }}>
              <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter…"
                style={{ width: '100%', boxSizing: 'border-box', height: 28, padding: '0 9px', borderRadius: 4, border: '1px solid var(--mc-border)', background: 'var(--mc-bg)', color: 'var(--mc-text)', fontSize: 12, fontFamily: 'inherit', outline: 'none' }} />
            </div>
          )}

          {/* Content */}
          <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', overflowX: 'hidden' }}>
            {tab === 'properties' && (
              filteredRows.length > 0 ? (
                <div>
                  {filteredRows.map((r) => {
                    const val = fmt(r.value);
                    return (
                      <div key={r.key} style={{ display: 'flex', gap: 10, padding: '7px 12px', borderTop: '1px solid var(--mc-divider)', fontSize: 12, alignItems: 'baseline' }}>
                        <div style={{ flex: '0 0 132px', maxWidth: 132, color: 'var(--mc-text-muted)', display: 'flex', alignItems: 'center', gap: 4, minWidth: 0 }}>
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.label}>{r.label}</span>
                          {(r.role === 'primary' || r.role === 'both') && <span title="Primary key" style={{ color: 'var(--mc-text-faint)', display: 'inline-flex', flexShrink: 0 }}><KeyIcon /></span>}
                          {(r.role === 'title' || r.role === 'both') && <span title="Title property" style={{ color: 'var(--mc-accent)', display: 'inline-flex', flexShrink: 0 }}><FlagIcon /></span>}
                        </div>
                        <div style={{ flex: 1, minWidth: 0, color: 'var(--mc-text)', fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={val ?? ''}>
                          {val ?? <span style={{ color: 'var(--mc-text-faint)', fontStyle: 'italic', fontWeight: 400 }}>No value</span>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div style={{ padding: '26px 16px', textAlign: 'center', fontSize: 12, color: 'var(--mc-text-faint)' }}>{filter ? 'No matching properties' : 'No properties'}</div>
              )
            )}

            {tab === 'series' && (
              <div style={{ padding: '28px 18px', textAlign: 'center', fontSize: 12, color: 'var(--mc-text-faint)', lineHeight: 1.5 }}>
                <div style={{ fontWeight: 600, color: 'var(--mc-text-muted)', marginBottom: 4 }}>No time series</div>
                Numeric properties tracked over time (sensor readings, prices…) will chart here.
              </div>
            )}
            {tab === 'events' && (
              <div style={{ padding: '28px 18px', textAlign: 'center', fontSize: 12, color: 'var(--mc-text-faint)', lineHeight: 1.5 }}>
                <div style={{ fontWeight: 600, color: 'var(--mc-text-muted)', marginBottom: 4 }}>No events</div>
                Time-stamped events for this object will appear here.
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

const menuItem: React.CSSProperties = {
  display: 'block', width: '100%', textAlign: 'left', padding: '8px 12px', border: 'none',
  background: 'transparent', cursor: 'pointer', fontFamily: 'inherit', fontSize: 12.5, color: 'var(--mc-text)',
};
const dropdown: React.CSSProperties = {
  position: 'absolute', right: 0, top: '100%', marginTop: 4, width: 184,
  background: 'var(--mc-bg)', border: '1px solid var(--mc-border)', borderRadius: 6,
  boxShadow: 'var(--mc-shadow)', padding: '4px 0', zIndex: 30,
};
const editButton: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 6, height: 28, padding: '0 10px',
  borderRadius: 2, border: '1px solid var(--mc-border)', background: 'var(--mc-bg)',
  color: 'var(--mc-text)', fontSize: 12.5, fontWeight: 550, fontFamily: 'inherit', cursor: 'pointer',
};
