// components/workspace/tabs/objectexplorer/ExplorerSearchBar.tsx
// ═══════════════════════════════════════════════════════════════════
// Object Explorer home search bar — two-stage instant search.
//
// Design ported from the Ontology Manager search widget, restyled to the
// Object Explorer's pill + indigo identity. Every result navigates WITHIN
// the Object Explorer paradigm: object types open as exploration chrome
// tabs, objects open as detail chrome tabs (no jump to the legacy explorer).
//
//   Stage 1: "All object types" → pick a type to scope the search
//   Stage 2: search term        → free-text search, or browse the scoped type
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Search, Filter, ChevronDown, CornerDownLeft } from 'lucide-react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { ObjectTypeStatusIcon } from '../modelmanager/objecttype/objectTypeStatus';
import { EASE, type Tokens } from './tokens';

// ============================================================================
// TYPES
// ============================================================================

export interface SearchBarType {
  id: string;
  name: string;
  icon?: string | null;
  color?: string | null;
  status?: string | null;
  object_count?: number;
}

export interface SearchBarParent {
  typeId: string;
  typeName: string;
  typeIcon: string;
  typeColor: string;
}

interface ObjectResult {
  id: string;
  name: string;
  objectTypeId: string;
  objectTypeName: string;
  objectTypeColor: string;
  matchedProps?: { key: string; value: string }[];
}

interface ExplorerSearchBarProps {
  t: Tokens;
  darkMode: boolean;
  userId?: string;
  types: SearchBarType[];
  onOpenType: (ot: SearchBarType) => void;
  onOpenObject: (objectId: string, objectName: string, parent: SearchBarParent) => void;
}

const ACCENT = '#6366f1';

// ============================================================================
// COMPONENT
// ============================================================================

export default function ExplorerSearchBar({
  t, darkMode, userId, types, onOpenType, onOpenObject,
}: ExplorerSearchBarProps) {
  // ── State ──
  const [filterTypeId, setFilterTypeId] = useState<string | null>(null);
  const [showTypeDropdown, setShowTypeDropdown] = useState(false);
  const [typeSearch, setTypeSearch] = useState('');

  const [searchTerm, setSearchTerm] = useState('');
  const [showResults, setShowResults] = useState(false);
  const [activeResultTab, setActiveResultTab] = useState<'objects' | 'types'>('objects');
  const [isSearching, setIsSearching] = useState(false);

  const [typeObjects, setTypeObjects] = useState<ObjectResult[]>([]);
  const [typeObjectsLoading, setTypeObjectsLoading] = useState(false);
  const [showObjectBrowser, setShowObjectBrowser] = useState(false);

  const [objectResults, setObjectResults] = useState<ObjectResult[]>([]);
  const [typeResults, setTypeResults] = useState<SearchBarType[]>([]);

  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dropShadow = darkMode ? '0 12px 32px rgba(0,0,0,0.5)' : '0 12px 32px rgba(17,20,24,0.14)';

  const selectedType = useMemo(
    () => filterTypeId ? types.find(ot => ot.id === filterTypeId) || null : null,
    [filterTypeId, types]);

  const iconForType = useCallback(
    (typeId: string) => types.find(ot => ot.id === typeId)?.icon || 'cube',
    [types]);

  const filteredTypes = useMemo(() => {
    const q = typeSearch.trim().toLowerCase();
    if (!q) return types;
    return types.filter(ot => ot.name.toLowerCase().includes(q));
  }, [types, typeSearch]);

  useEffect(() => { searchInputRef.current?.focus(); }, []);

  // ── When a type is scoped, auto-load its objects for the browser ──
  useEffect(() => {
    if (!filterTypeId) { setTypeObjects([]); return; }
    let cancelled = false;
    (async () => {
      setTypeObjectsLoading(true);
      try {
        const res = await fetch(`/api/model/objects?objectTypeId=${filterTypeId}&limit=50`);
        if (res.ok && !cancelled) {
          const data = await res.json();
          const typeName = selectedType?.name || '';
          const typeColor = selectedType?.color || ACCENT;
          setTypeObjects((data.objects || []).map((o: any) => ({
            id: o.id, name: o.name,
            objectTypeId: o.object_type_id || filterTypeId,
            objectTypeName: o.object_type_name || typeName,
            objectTypeColor: o.object_type_color || typeColor,
          })));
        }
      } catch { /* ignore */ }
      finally { if (!cancelled) setTypeObjectsLoading(false); }
    })();
    return () => { cancelled = true; };
  }, [filterTypeId, selectedType]);

  // ── Search (debounced) ──
  const doSearch = useCallback(async (term: string) => {
    if (term.length < 2) {
      setObjectResults([]); setTypeResults([]); setShowResults(false);
      return;
    }
    setIsSearching(true); setShowResults(true); setShowObjectBrowser(false); setShowTypeDropdown(false);

    const q = term.toLowerCase();
    setTypeResults(types.filter(ot => ot.name.toLowerCase().includes(q)));

    try {
      const params = new URLSearchParams({ search: term, limit: '20' });
      if (userId) params.set('userId', userId);
      if (filterTypeId) params.set('objectTypeId', filterTypeId);
      const res = await fetch(`/api/model/objects?${params}`);
      if (res.ok) {
        const data = await res.json();
        const results: ObjectResult[] = (data.objects || []).map((obj: any) => {
          const props = obj.properties || {};
          const matched: { key: string; value: string }[] = [];
          for (const [k, v] of Object.entries(props)) {
            if (v && String(v).toLowerCase().includes(q) && k !== 'id') {
              matched.push({ key: k.replace(/_/g, ' '), value: highlightMatch(String(v), term) });
            }
          }
          return {
            id: obj.id, name: obj.name,
            objectTypeId: obj.object_type_id,
            objectTypeName: obj.object_type_name || types.find(ot => ot.id === obj.object_type_id)?.name || '',
            objectTypeColor: obj.object_type_color || types.find(ot => ot.id === obj.object_type_id)?.color || ACCENT,
            matchedProps: matched.slice(0, 3),
          };
        });
        setObjectResults(results);
        setActiveResultTab(results.length > 0 ? 'objects' : 'types');
      }
    } catch { /* ignore */ }
    finally { setIsSearching(false); }
  }, [userId, filterTypeId, types]);

  const handleSearchInput = useCallback((val: string) => {
    setSearchTerm(val);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (val.length < 2 && filterTypeId) {
      setShowResults(false);
      setShowObjectBrowser(true);
      return;
    }
    debounceRef.current = setTimeout(() => doSearch(val), 300);
  }, [doSearch, filterTypeId]);

  // ── Redirects (within the Object Explorer paradigm) ──
  const openObject = useCallback((r: ObjectResult) => {
    const ot = types.find(x => x.id === r.objectTypeId);
    onOpenObject(r.id, r.name, {
      typeId: r.objectTypeId,
      typeName: r.objectTypeName || ot?.name || '',
      typeIcon: ot?.icon || 'cube',
      typeColor: r.objectTypeColor || ot?.color || ACCENT,
    });
    setShowResults(false); setShowObjectBrowser(false); setSearchTerm('');
  }, [types, onOpenObject]);

  const openType = useCallback((ot: SearchBarType) => {
    onOpenType(ot);
    setShowResults(false); setShowObjectBrowser(false); setShowTypeDropdown(false); setSearchTerm('');
  }, [onOpenType]);

  // ── Close on outside click ──
  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setShowTypeDropdown(false); setShowResults(false); setShowObjectBrowser(false);
      }
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setShowTypeDropdown(false); setShowResults(false); setShowObjectBrowser(false); }
    };
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, []);

  const filteredTypeObjects = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return typeObjects;
    return typeObjects.filter(o => o.name.toLowerCase().includes(q));
  }, [typeObjects, searchTerm]);

  // ══════════════════════════════════════════════════════════════════
  // RENDER
  // ══════════════════════════════════════════════════════════════════

  const panelStyle: React.CSSProperties = {
    position: 'absolute', top: '100%', left: 0, right: 0, marginTop: 6, zIndex: 200,
    background: t.surface, border: `1px solid ${t.border}`, borderRadius: 6,
    boxShadow: dropShadow, overflow: 'hidden',
  };

  return (
    <div ref={containerRef} style={{ position: 'relative', maxWidth: 720, margin: '0 auto' }}>

      {/* ── Search pill ── */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 0, width: '100%',
        height: 48, padding: 4, borderRadius: 26, background: t.surface,
        border: `1px solid ${t.border}`,
        boxShadow: darkMode ? '0 4px 20px rgba(0,0,0,0.35)' : '0 4px 20px rgba(17,20,24,0.06)',
      }}>
        {/* Left: type scope selector */}
        <button
          onClick={() => { setShowTypeDropdown(v => !v); setShowResults(false); setShowObjectBrowser(false); }}
          style={{
            display: 'flex', alignItems: 'center', gap: 7, height: 40, padding: '0 14px',
            borderRadius: 22, border: 'none', cursor: 'pointer', maxWidth: 220,
            background: showTypeDropdown ? t.hover : 'transparent',
            color: selectedType ? t.text : t.textMuted,
            fontSize: 13.5, fontWeight: 500, fontFamily: 'inherit', whiteSpace: 'nowrap',
            transition: `background 0.12s ${EASE}`,
          }}
          onMouseEnter={e => { if (!showTypeDropdown) e.currentTarget.style.background = t.hover; }}
          onMouseLeave={e => { if (!showTypeDropdown) e.currentTarget.style.background = 'transparent'; }}>
          {selectedType ? (
            <>
              <span style={{
                width: 20, height: 20, borderRadius: 5, flexShrink: 0,
                background: `${selectedType.color || ACCENT}18`,
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              }}>
                {renderIconByName(selectedType.icon || 'cube', 12, selectedType.color || ACCENT)}
              </span>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{selectedType.name}</span>
            </>
          ) : (
            <>
              <Filter size={14} />
              All object types
            </>
          )}
          <ChevronDown size={13} style={{ opacity: 0.6, flexShrink: 0 }} />
        </button>

        <div style={{ width: 1, height: 22, background: t.border, flexShrink: 0 }} />

        {/* Center: search term */}
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 9, padding: '0 14px' }}>
          <Search size={16} style={{ color: t.textFaint, flexShrink: 0 }} />
          <input
            ref={searchInputRef}
            value={searchTerm}
            onChange={e => handleSearchInput(e.target.value)}
            onFocus={() => {
              setShowTypeDropdown(false);
              if (searchTerm.length >= 2) setShowResults(true);
              else if (filterTypeId) setShowObjectBrowser(true);
            }}
            onKeyDown={e => { if (e.key === 'Enter') doSearch(searchTerm); }}
            placeholder={selectedType ? `Search ${selectedType.name}…` : 'Search for object types or objects…'}
            spellCheck={false}
            style={{
              flex: 1, background: 'transparent', border: 'none', outline: 'none',
              fontSize: 14, color: t.text, fontFamily: 'inherit',
            }}
          />
        </div>

        {/* Right: enter / search */}
        <button onClick={() => doSearch(searchTerm)} aria-label="Search" style={{
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          width: 40, height: 40, borderRadius: '50%', border: 'none', cursor: 'pointer',
          background: t.accentSolid, color: '#fff', flexShrink: 0,
          transition: `filter 0.12s ${EASE}`,
        }}
          onMouseEnter={e => (e.currentTarget.style.filter = 'brightness(1.08)')}
          onMouseLeave={e => (e.currentTarget.style.filter = 'none')}>
          <CornerDownLeft size={17} />
        </button>
      </div>

      {/* ── Type dropdown ── */}
      {showTypeDropdown && (
        <div style={panelStyle}>
          <div style={{ display: 'flex', borderBottom: `1px solid ${t.borderSoft}`, padding: '0 16px', gap: 20 }}>
            <span style={{ padding: '10px 0', fontSize: 13, color: t.textFaint, cursor: 'default' }}>Groups</span>
            <span style={{ padding: '10px 0', fontSize: 13, fontWeight: 600, color: t.accentSolid, borderBottom: `2px solid ${t.accentSolid}` }}>Object types</span>
          </div>

          <div style={{ padding: '10px 16px', borderBottom: `1px solid ${t.borderSoft}` }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Search size={15} style={{ color: t.textFaint, flexShrink: 0 }} />
              <input
                value={typeSearch}
                onChange={e => setTypeSearch(e.target.value)}
                placeholder="Search for object types…"
                autoFocus
                spellCheck={false}
                style={{ flex: 1, border: 'none', outline: 'none', fontSize: 13, color: t.text, padding: '4px 0', background: 'transparent', fontFamily: 'inherit' }}
              />
            </div>
          </div>

          <div style={{ maxHeight: 340, overflowY: 'auto' }}>
            <button
              onClick={() => { setFilterTypeId(null); setShowTypeDropdown(false); setTypeSearch(''); }}
              onMouseEnter={() => setHoveredId('all')}
              onMouseLeave={() => setHoveredId(null)}
              style={{
                display: 'flex', alignItems: 'center', gap: 10, width: '100%',
                padding: '10px 16px', border: 'none', cursor: 'pointer', fontSize: 13,
                color: t.text, textAlign: 'left', fontWeight: 500, fontFamily: 'inherit',
                background: !filterTypeId ? t.accentBg : hoveredId === 'all' ? t.hover : 'transparent',
              }}>
              All object types
            </button>

            {filteredTypes.map(ot => (
              <button
                key={ot.id}
                onClick={() => { setFilterTypeId(ot.id); setShowTypeDropdown(false); setTypeSearch(''); setSearchTerm(''); setShowObjectBrowser(true); }}
                onMouseEnter={() => setHoveredId(ot.id)}
                onMouseLeave={() => setHoveredId(null)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 10, width: '100%',
                  padding: '10px 16px', border: 'none', cursor: 'pointer', fontSize: 13,
                  color: t.text, textAlign: 'left', fontFamily: 'inherit',
                  background: filterTypeId === ot.id ? t.accentBg : hoveredId === ot.id ? t.hover : 'transparent',
                }}>
                <span style={{ width: 22, height: 22, borderRadius: 5, background: `${ot.color || ACCENT}18`, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  {renderIconByName(ot.icon || 'cube', 13, ot.color || ACCENT)}
                </span>
                <span style={{ flex: 1, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ot.name}</span>
                <ObjectTypeStatusIcon status={ot.status} size={14} style={{ flexShrink: 0 }} />
              </button>
            ))}
            {filteredTypes.length === 0 && (
              <div style={{ padding: '20px 16px', textAlign: 'center', fontSize: 13, color: t.textFaint }}>No object types found</div>
            )}
          </div>
        </div>
      )}

      {/* ── Object browser (auto-shows when a type is scoped) ── */}
      {showObjectBrowser && filterTypeId && !showResults && (
        <div style={panelStyle}>
          <div style={{ padding: '10px 16px', borderBottom: `1px solid ${t.borderSoft}`, display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ width: 22, height: 22, borderRadius: 5, background: `${selectedType?.color || ACCENT}18`, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
              {renderIconByName(selectedType?.icon || 'cube', 13, selectedType?.color || ACCENT)}
            </span>
            <span style={{ fontSize: 14, fontWeight: 600, color: t.text }}>{selectedType?.name}</span>
            <span style={{ fontSize: 12, color: t.textMuted, marginLeft: 'auto' }}>
              {filteredTypeObjects.length} object{filteredTypeObjects.length !== 1 ? 's' : ''}
            </span>
          </div>

          <div style={{ maxHeight: 380, overflowY: 'auto' }}>
            {typeObjectsLoading ? (
              <div style={{ padding: '24px 16px', textAlign: 'center', fontSize: 13, color: t.textMuted }}>Loading objects…</div>
            ) : filteredTypeObjects.length === 0 ? (
              <div style={{ padding: '24px 16px', textAlign: 'center', fontSize: 13, color: t.textMuted }}>
                {searchTerm ? `No objects matching "${searchTerm}"` : 'No objects in this type yet'}
              </div>
            ) : (
              filteredTypeObjects.map(o => (
                <button
                  key={o.id}
                  onClick={() => openObject(o)}
                  onMouseEnter={() => setHoveredId(o.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 10, width: '100%',
                    padding: '10px 16px', border: 'none', cursor: 'pointer',
                    fontSize: 13, color: t.text, textAlign: 'left', fontFamily: 'inherit',
                    background: hoveredId === o.id ? t.hover : 'transparent',
                    borderBottom: `1px solid ${t.borderSoft}`,
                  }}>
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: selectedType?.color || ACCENT, flexShrink: 0, opacity: 0.6 }} />
                  <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 500 }}>{o.name}</span>
                </button>
              ))
            )}
          </div>

          <button
            onClick={() => { if (selectedType) openType(selectedType); }}
            style={{
              display: 'block', width: '100%', padding: '10px 16px',
              border: 'none', borderTop: `1px solid ${t.borderSoft}`,
              background: t.surfaceAlt, cursor: 'pointer',
              fontSize: 12, color: t.accentSolid, fontWeight: 600, textAlign: 'center', fontFamily: 'inherit',
            }}>
            Analyze all {selectedType?.name} →
          </button>
        </div>
      )}

      {/* ── Search results ── */}
      {showResults && (objectResults.length > 0 || typeResults.length > 0 || isSearching) && (
        <div style={panelStyle}>
          <div style={{ display: 'flex', borderBottom: `1px solid ${t.borderSoft}`, padding: '0 16px', gap: 20 }}>
            <button
              onClick={() => setActiveResultTab('objects')}
              style={{
                padding: '10px 0', fontSize: 13, fontWeight: 600, border: 'none', background: 'none', cursor: 'pointer', fontFamily: 'inherit',
                color: activeResultTab === 'objects' ? t.accentSolid : t.textFaint,
                borderBottom: activeResultTab === 'objects' ? `2px solid ${t.accentSolid}` : '2px solid transparent',
              }}>
              Objects <Badge n={objectResults.length} active={activeResultTab === 'objects'} t={t} />
            </button>
            <button
              onClick={() => setActiveResultTab('types')}
              style={{
                padding: '10px 0', fontSize: 13, fontWeight: 600, border: 'none', background: 'none', cursor: 'pointer', fontFamily: 'inherit',
                color: activeResultTab === 'types' ? t.accentSolid : t.textFaint,
                borderBottom: activeResultTab === 'types' ? `2px solid ${t.accentSolid}` : '2px solid transparent',
              }}>
              Object types <Badge n={typeResults.length} active={activeResultTab === 'types'} t={t} />
            </button>
          </div>

          <div style={{ maxHeight: 400, overflowY: 'auto' }}>
            {isSearching && <div style={{ padding: '24px 16px', textAlign: 'center', fontSize: 13, color: t.textMuted }}>Searching…</div>}

            {activeResultTab === 'objects' && !isSearching && (
              objectResults.length === 0 ? (
                <div style={{ padding: '24px 16px', textAlign: 'center', fontSize: 13, color: t.textMuted }}>
                  No objects found matching &ldquo;{searchTerm}&rdquo;
                </div>
              ) : objectResults.map(r => (
                <button
                  key={r.id}
                  onClick={() => openObject(r)}
                  onMouseEnter={() => setHoveredId(r.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  style={{
                    display: 'flex', gap: 12, width: '100%', textAlign: 'left',
                    padding: '11px 16px', border: 'none', cursor: 'pointer', fontFamily: 'inherit',
                    background: hoveredId === r.id ? t.hover : 'transparent',
                    borderBottom: `1px solid ${t.borderSoft}`,
                  }}>
                  <span style={{
                    width: 30, height: 30, borderRadius: 6, background: `${r.objectTypeColor}18`,
                    display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, marginTop: 1,
                  }}>
                    {renderIconByName(iconForType(r.objectTypeId), 15, r.objectTypeColor)}
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 600, color: t.text, lineHeight: 1.3 }}>{r.name}</div>
                    <div style={{ fontSize: 12, color: t.textMuted, marginTop: 1 }}>Object type: {r.objectTypeName}</div>
                    {r.matchedProps && r.matchedProps.length > 0 && (
                      <div style={{ marginTop: 3 }}>
                        {r.matchedProps.map((p, i) => (
                          <div key={i} style={{ fontSize: 11, color: t.textFaint }}>
                            <span style={{ color: t.textMuted, textTransform: 'capitalize' }}>{p.key}:</span>{' '}
                            <span dangerouslySetInnerHTML={{ __html: p.value }} />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </button>
              ))
            )}

            {activeResultTab === 'types' && !isSearching && (
              typeResults.length === 0 ? (
                <div style={{ padding: '24px 16px', textAlign: 'center', fontSize: 13, color: t.textMuted }}>
                  No object types found
                </div>
              ) : typeResults.map(tr => (
                <button
                  key={tr.id}
                  onClick={() => openType(tr)}
                  onMouseEnter={() => setHoveredId(tr.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 12, width: '100%',
                    padding: '11px 16px', border: 'none', cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit',
                    background: hoveredId === tr.id ? t.hover : 'transparent',
                    borderBottom: `1px solid ${t.borderSoft}`,
                  }}>
                  <span style={{
                    width: 30, height: 30, borderRadius: 6, background: `${tr.color || ACCENT}18`,
                    display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                  }}>
                    {renderIconByName(tr.icon || 'cube', 15, tr.color || ACCENT)}
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 600, color: t.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{tr.name}</div>
                    <div style={{ fontSize: 12, color: t.textMuted, marginTop: 1 }}>Object type</div>
                  </div>
                  <ObjectTypeStatusIcon status={tr.status} size={14} style={{ flexShrink: 0 }} />
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// PIECES
// ============================================================================

function Badge({ n, active, t }: { n: number; active: boolean; t: Tokens }) {
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
      minWidth: 22, height: 18, borderRadius: 9, padding: '0 6px',
      fontSize: 11, fontWeight: 600, marginLeft: 5,
      background: active ? t.accentBg : t.segBg,
      color: active ? t.accentSolid : t.textMuted,
    }}>{n}</span>
  );
}

// ============================================================================
// HELPERS
// ============================================================================

function highlightMatch(text: string, term: string): string {
  if (!term) return esc(text);
  const clipped = text.length > 80 ? text.substring(0, 80) + '…' : text;
  return esc(clipped).replace(
    new RegExp(`(${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'),
    '<mark style="background:#fff3bf;color:#1b2733;padding:0 1px;border-radius:2px;font-weight:600">$1</mark>'
  );
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
