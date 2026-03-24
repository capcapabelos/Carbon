// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/ObjectExplorer.tsx
// Foundry-style Object Explorer — pixel-perfect Palantir clone
//
// v2.0 — Two-stage UX:
//   Stage 1: "Search across" → pick an object type (dropdown)
//   Stage 2: "Search term"   → auto-shows objects of that type
//            OR free-text search across all types
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { renderIconByName } from './objecttype';

// ── Theme tokens (aligned with DarkModeContext CSS vars) ──
const T = (dark: boolean) => ({
  bg:            dark ? 'var(--ws-bg-elevated, #323234)' : 'white',
  border:        dark ? 'var(--ws-border-strong, rgba(255,255,255,0.1))' : '#d0d7de',
  borderLight:   dark ? 'var(--ws-border, rgba(255,255,255,0.06))' : '#eaeef2',
  borderSubtle:  dark ? 'var(--ws-border-subtle, rgba(255,255,255,0.04))' : '#f0f2f5',
  text:          dark ? 'var(--ws-text, #f5f5f7)' : '#24292f',
  textSecondary: dark ? 'var(--ws-text-secondary, rgba(255,255,255,0.6))' : '#8b949e',
  textTertiary:  dark ? 'var(--ws-text-tertiary, rgba(255,255,255,0.35))' : '#656d76',
  hover:         dark ? 'var(--ws-bg-hover, rgba(255,255,255,0.06))' : '#f6f8fa',
  activeRow:     dark ? 'rgba(45,114,210,0.15)' : '#f0f6ff',
  accent:        '#2d72d2',
  shadow:        dark ? '0 8px 24px var(--ws-shadow-heavy, rgba(0,0,0,0.45))' : '0 8px 24px rgba(0,0,0,0.1)',
  shadowSm:      dark ? '0 4px 16px var(--ws-shadow, rgba(0,0,0,0.25))' : '0 4px 16px rgba(0,0,0,0.08)',
  shadowXs:      dark ? '0 1px 3px var(--ws-shadow, rgba(0,0,0,0.25))' : '0 1px 3px rgba(0,0,0,0.04)',
  footerBg:      dark ? 'var(--ws-bg-subtle, rgba(255,255,255,0.035))' : '#f6f8fa',
  countIcon:     dark ? 'rgba(255,255,255,0.35)' : '#aab3bc',
});

// ═══════════════════════════════════════════════════════════════════
// TYPES
// ═══════════════════════════════════════════════════════════════════

interface ObjectType {
  id: string;
  name: string;
  icon?: string;
  color: string;
  objectCount?: number;
}

interface ObjectResult {
  id: string;
  name: string;
  objectTypeId: string;
  objectTypeName: string;
  objectTypeColor: string;
  matchedProps?: Array<{ key: string; value: string }>;
}

export interface ObjectExplorerProps {
  objectTypes: ObjectType[];
  userId: string;
  onSelectObjectType: (id: string) => void;
  onSelectObject: (objectTypeId: string, objectId: string, objectName: string) => void;
}

// ═══════════════════════════════════════════════════════════════════
// COMPONENT
// ═══════════════════════════════════════════════════════════════════

export default function ObjectExplorer({
  objectTypes, userId, onSelectObjectType, onSelectObject,
}: ObjectExplorerProps) {
  const { darkMode } = useDarkMode();
  const t = T(darkMode);

  // ── State ──
  const [filterTypeId, setFilterTypeId] = useState<string | null>(null);
  const [showTypeDropdown, setShowTypeDropdown] = useState(false);
  const [typeSearch, setTypeSearch] = useState('');

  const [searchTerm, setSearchTerm] = useState('');
  const [showResults, setShowResults] = useState(false);
  const [activeResultTab, setActiveResultTab] = useState<'objects' | 'types'>('objects');
  const [isSearching, setIsSearching] = useState(false);

  // Right-side: when type selected, auto-load objects
  const [typeObjects, setTypeObjects] = useState<ObjectResult[]>([]);
  const [typeObjectsLoading, setTypeObjectsLoading] = useState(false);
  const [showObjectBrowser, setShowObjectBrowser] = useState(false);

  // Search results (when typing in search term)
  const [objectResults, setObjectResults] = useState<ObjectResult[]>([]);
  const [typeResults, setTypeResults] = useState<ObjectType[]>([]);

  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const selectedType = useMemo(
    () => filterTypeId ? objectTypes.find(t => t.id === filterTypeId) : null,
    [filterTypeId, objectTypes]
  );

  // Helper: resolve icon for a given type ID
  const iconForType = useCallback((typeId: string) =>
    objectTypes.find(t => t.id === typeId)?.icon || 'cube',
    [objectTypes]
  );

  const filteredTypes = useMemo(() => {
    if (!typeSearch) return objectTypes;
    const q = typeSearch.toLowerCase();
    return objectTypes.filter(t => t.name.toLowerCase().includes(q));
  }, [objectTypes, typeSearch]);

  // ── When type is selected, auto-load its objects ──
  useEffect(() => {
    if (!filterTypeId) { setTypeObjects([]); return; }
    let cancelled = false;
    (async () => {
      setTypeObjectsLoading(true);
      try {
        const res = await fetch(`/api/model/objects?objectTypeId=${filterTypeId}&userId=${userId}&limit=50`);
        if (res.ok && !cancelled) {
          const data = await res.json();
          const typeName = selectedType?.name || '';
          const typeColor = selectedType?.color || '#2d72d2';
          setTypeObjects((data.objects || []).map((o: any) => ({
            id: o.id, name: o.name,
            objectTypeId: o.object_type_id || filterTypeId,
            objectTypeName: o.object_type_name || typeName,
            objectTypeColor: o.object_type_color || typeColor,
          })));
        }
      } catch {}
      finally { if (!cancelled) setTypeObjectsLoading(false); }
    })();
    return () => { cancelled = true; };
  }, [filterTypeId, userId, selectedType]);

  // ── Search (debounced) ──
  const doSearch = useCallback(async (term: string) => {
    if (term.length < 2) {
      setObjectResults([]); setTypeResults([]); setShowResults(false);
      return;
    }
    setIsSearching(true); setShowResults(true); setShowObjectBrowser(false);

    const q = term.toLowerCase();
    setTypeResults(objectTypes.filter(t => t.name.toLowerCase().includes(q)));

    try {
      const params = new URLSearchParams({ userId, search: term, limit: '20' });
      if (filterTypeId) params.set('objectTypeId', filterTypeId);
      const res = await fetch(`/api/model/objects?${params}`);
      if (res.ok) {
        const data = await res.json();
        const results: ObjectResult[] = (data.objects || []).map((obj: any) => {
          const props = obj.properties || {};
          const matched: Array<{ key: string; value: string }> = [];
          for (const [k, v] of Object.entries(props)) {
            if (v && String(v).toLowerCase().includes(q) && k !== 'id') {
              matched.push({ key: k.replace(/_/g, ' '), value: highlightMatch(String(v), term) });
            }
          }
          return {
            id: obj.id, name: obj.name,
            objectTypeId: obj.object_type_id,
            objectTypeName: obj.object_type_name || objectTypes.find(t => t.id === obj.object_type_id)?.name || '',
            objectTypeColor: obj.object_type_color || objectTypes.find(t => t.id === obj.object_type_id)?.color || '#2d72d2',
            matchedProps: matched.slice(0, 3),
          };
        });
        setObjectResults(results);
        setActiveResultTab(results.length > 0 ? 'objects' : 'types');
      }
    } catch {}
    finally { setIsSearching(false); }
  }, [userId, filterTypeId, objectTypes]);

  const handleSearchInput = useCallback((val: string) => {
    setSearchTerm(val);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (val.length < 2 && filterTypeId) {
      // Show object browser instead of search results
      setShowResults(false);
      setShowObjectBrowser(true);
      return;
    }
    debounceRef.current = setTimeout(() => doSearch(val), 300);
  }, [doSearch, filterTypeId]);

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

  // Keyboard
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') { e.preventDefault(); searchInputRef.current?.focus(); }
      if (e.key === 'Escape') { setShowTypeDropdown(false); setShowResults(false); setShowObjectBrowser(false); }
    };
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, []);

  // Filtered type objects when browsing
  const filteredTypeObjects = useMemo(() => {
    if (!searchTerm) return typeObjects;
    const q = searchTerm.toLowerCase();
    return typeObjects.filter(o => o.name.toLowerCase().includes(q));
  }, [typeObjects, searchTerm]);

  // ═════════════════════════════════════════════════════════════════
  // RENDER
  // ═════════════════════════════════════════════════════════════════

  const isAnyDropdownOpen = showTypeDropdown || showResults || showObjectBrowser;

  return (
    <div ref={containerRef} style={{ position: 'relative', maxWidth: 720, margin: '0 auto' }}>

      {/* ── Search bar ── */}
      <div style={{
        display: 'flex', alignItems: 'stretch',
        border: `1px solid ${t.border}`, borderRadius: 10,
        background: t.bg,
        borderBottomLeftRadius: isAnyDropdownOpen ? 0 : 10,
        borderBottomRightRadius: isAnyDropdownOpen ? 0 : 10,
        boxShadow: isAnyDropdownOpen ? t.shadowSm : t.shadowXs,
        transition: 'box-shadow 0.15s',
      }}>
        {/* ── Left: Search across ── */}
        <button
          onClick={() => { setShowTypeDropdown(v => !v); setShowResults(false); setShowObjectBrowser(false); }}
          style={{
            display: 'flex', flexDirection: 'column', justifyContent: 'center',
            padding: '12px 18px', gap: 2,
            background: 'none', border: 'none', borderRight: `1px solid ${t.border}`,
            cursor: 'pointer', minWidth: 210, textAlign: 'left',
          }}
        >
          <span style={{ fontSize: 11, color: t.textSecondary, fontWeight: 500 }}>Search across</span>
          <span style={{ fontSize: 14, fontWeight: 500, color: t.text, display: 'flex', alignItems: 'center', gap: 8 }}>
            {selectedType ? (
              <>
                <span style={{ width: 20, height: 20, borderRadius: 5, background: `${selectedType.color}18`, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  {renderIconByName(selectedType.icon || 'cube', 12, selectedType.color)}
                </span>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{selectedType.name}</span>
              </>
            ) : 'All object types'}
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke={t.textSecondary} strokeWidth="2.5" style={{ marginLeft: 'auto', flexShrink: 0 }}>
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </span>
        </button>

        {/* ── Right: Search term ── */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: '12px 18px', gap: 2 }}>
          <span style={{ fontSize: 11, color: t.textSecondary, fontWeight: 500 }}>Search term</span>
          <input
            ref={searchInputRef}
            value={searchTerm}
            onChange={e => handleSearchInput(e.target.value)}
            onFocus={() => {
              setShowTypeDropdown(false);
              if (searchTerm.length >= 2) setShowResults(true);
              else if (filterTypeId) setShowObjectBrowser(true);
            }}
            placeholder="Search for object types or objects..."
            spellCheck={false}
            style={{ border: 'none', background: 'none', outline: 'none', fontSize: 14, color: t.text, fontWeight: 500, padding: 0, width: '100%' }}
          />
        </div>

        {/* ── Search button ── */}
        <button
          onClick={() => doSearch(searchTerm)}
          style={{
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            width: 52, border: 'none', background: t.accent, cursor: 'pointer',
            borderRadius: '0 9px 9px 0', color: 'white', flexShrink: 0,
          }}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
        </button>
      </div>

      {/* ═══════════════════════════════════════════════════════════ */}
      {/* TYPE DROPDOWN                                              */}
      {/* ═══════════════════════════════════════════════════════════ */}
      {showTypeDropdown && (
        <div style={{
          position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 200,
          background: t.bg, border: `1px solid ${t.border}`, borderTop: `1px solid ${t.borderLight}`,
          borderRadius: '0 0 10px 10px',
          boxShadow: t.shadow,
        }}>
          {/* Tabs: Groups | Object types */}
          <div style={{ display: 'flex', borderBottom: `1px solid ${t.borderLight}`, padding: '0 18px', gap: 20 }}>
            <span style={{ padding: '10px 0', fontSize: 13, color: t.textSecondary, cursor: 'default' }}>Groups</span>
            <span style={{ padding: '10px 0', fontSize: 13, fontWeight: 600, color: t.accent, borderBottom: `2px solid ${t.accent}` }}>Object types</span>
          </div>

          {/* Search */}
          <div style={{ padding: '10px 18px', borderBottom: `1px solid ${t.borderSubtle}` }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke={t.textSecondary} strokeWidth="2">
                <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <input
                value={typeSearch}
                onChange={e => setTypeSearch(e.target.value)}
                placeholder="Search for object types..."
                autoFocus
                style={{ flex: 1, border: 'none', outline: 'none', fontSize: 13, color: t.text, padding: '4px 0', background: 'transparent' }}
              />
            </div>
          </div>

          {/* List */}
          <div style={{ maxHeight: 340, overflowY: 'auto' }}>
            {/* All types option */}
            <button
              onClick={() => { setFilterTypeId(null); setShowTypeDropdown(false); setTypeSearch(''); }}
              onMouseEnter={() => setHoveredId('all')}
              onMouseLeave={() => setHoveredId(null)}
              style={{
                display: 'flex', alignItems: 'center', gap: 10, width: '100%',
                padding: '10px 18px', border: 'none', cursor: 'pointer', fontSize: 13,
                color: t.text, textAlign: 'left', fontWeight: 500,
                background: !filterTypeId ? t.activeRow : hoveredId === 'all' ? t.hover : t.bg,
              }}
            >
              All object types
            </button>

            {filteredTypes.map(ft => (
              <button
                key={ft.id}
                onClick={() => { setFilterTypeId(ft.id); setShowTypeDropdown(false); setTypeSearch(''); setSearchTerm(''); setShowObjectBrowser(true); }}
                onMouseEnter={() => setHoveredId(ft.id)}
                onMouseLeave={() => setHoveredId(null)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 10, width: '100%',
                  padding: '10px 18px', border: 'none', cursor: 'pointer', fontSize: 13,
                  color: t.text, textAlign: 'left',
                  background: filterTypeId === ft.id ? t.activeRow : hoveredId === ft.id ? t.hover : t.bg,
                }}
              >
                <span style={{ width: 22, height: 22, borderRadius: 5, background: `${ft.color}18`, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  {renderIconByName(ft.icon || 'cube', 13, ft.color)}
                </span>
                <span style={{ flex: 1, fontWeight: 500 }}>{ft.name}</span>
                {ft.objectCount != null && (
                  <span style={{ fontSize: 12, color: t.textSecondary, fontWeight: 500, display: 'flex', alignItems: 'center', gap: 4 }}>
                    {renderIconByName('cube', 12, t.countIcon)}
                    {fmtCount(ft.objectCount)}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════ */}
      {/* OBJECT BROWSER — auto-shows when type selected             */}
      {/* ═══════════════════════════════════════════════════════════ */}
      {showObjectBrowser && filterTypeId && !showResults && (
        <div style={{
          position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 200,
          background: t.bg, border: `1px solid ${t.border}`, borderTop: `1px solid ${t.borderLight}`,
          borderRadius: '0 0 10px 10px',
          boxShadow: t.shadow,
        }}>
          {/* Header */}
          <div style={{ padding: '10px 18px', borderBottom: `1px solid ${t.borderLight}`, display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ width: 22, height: 22, borderRadius: 5, background: `${selectedType?.color || '#2d72d2'}18`, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
              {renderIconByName(selectedType?.icon || 'cube', 13, selectedType?.color || '#2d72d2')}
            </span>
            <span style={{ fontSize: 14, fontWeight: 600, color: t.text }}>{selectedType?.name}</span>
            <span style={{ fontSize: 12, color: t.textSecondary, marginLeft: 'auto' }}>
              {filteredTypeObjects.length} object{filteredTypeObjects.length !== 1 ? 's' : ''}
            </span>
          </div>

          <div style={{ maxHeight: 380, overflowY: 'auto' }}>
            {typeObjectsLoading ? (
              <div style={{ padding: '24px 18px', textAlign: 'center', fontSize: 13, color: t.textSecondary }}>Loading objects...</div>
            ) : filteredTypeObjects.length === 0 ? (
              <div style={{ padding: '24px 18px', textAlign: 'center', fontSize: 13, color: t.textSecondary }}>
                {searchTerm ? `No objects matching "${searchTerm}"` : 'No objects in this type yet'}
              </div>
            ) : (
              filteredTypeObjects.map(o => (
                <button
                  key={o.id}
                  onClick={() => { onSelectObject(o.objectTypeId, o.id, o.name); setShowObjectBrowser(false); setSearchTerm(''); }}
                  onMouseEnter={() => setHoveredId(o.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 10, width: '100%',
                    padding: '10px 18px', border: 'none', cursor: 'pointer',
                    fontSize: 13, color: t.text, textAlign: 'left',
                    background: hoveredId === o.id ? t.hover : t.bg,
                    borderBottom: `1px solid ${t.borderSubtle}`,
                  }}
                >
                  <span style={{
                    width: 8, height: 8, borderRadius: '50%',
                    background: selectedType?.color || '#2d72d2', flexShrink: 0, opacity: 0.6,
                  }} />
                  <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 500 }}>{o.name}</span>
                </button>
              ))
            )}
          </div>

          {/* Footer: go to type view */}
          <button
            onClick={() => { onSelectObjectType(filterTypeId); setShowObjectBrowser(false); }}
            style={{
              display: 'block', width: '100%', padding: '10px 18px',
              border: 'none', borderTop: `1px solid ${t.borderLight}`,
              background: t.footerBg, cursor: 'pointer',
              fontSize: 12, color: t.accent, fontWeight: 600, textAlign: 'center',
              borderRadius: '0 0 10px 10px',
            }}
          >
            View all {selectedType?.name} →
          </button>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════ */}
      {/* SEARCH RESULTS                                             */}
      {/* ═══════════════════════════════════════════════════════════ */}
      {showResults && (objectResults.length > 0 || typeResults.length > 0 || isSearching) && (
        <div style={{
          position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 200,
          background: t.bg, border: `1px solid ${t.border}`, borderTop: `1px solid ${t.borderLight}`,
          borderRadius: '0 0 10px 10px',
          boxShadow: t.shadow,
        }}>
          {/* Tabs */}
          <div style={{ display: 'flex', borderBottom: `1px solid ${t.borderLight}`, padding: '0 18px', gap: 20 }}>
            <button
              onClick={() => setActiveResultTab('objects')}
              style={{
                padding: '10px 0', fontSize: 13, fontWeight: 600, border: 'none', background: 'none', cursor: 'pointer',
                color: activeResultTab === 'objects' ? t.accent : t.textTertiary,
                borderBottom: activeResultTab === 'objects' ? `2px solid ${t.accent}` : '2px solid transparent',
              }}
            >
              Objects <Badge n={objectResults.length} active={activeResultTab === 'objects'} darkMode={darkMode} />
            </button>
            <button
              onClick={() => setActiveResultTab('types')}
              style={{
                padding: '10px 0', fontSize: 13, fontWeight: 600, border: 'none', background: 'none', cursor: 'pointer',
                color: activeResultTab === 'types' ? t.accent : t.textTertiary,
                borderBottom: activeResultTab === 'types' ? `2px solid ${t.accent}` : '2px solid transparent',
              }}
            >
              Object types <Badge n={typeResults.length} active={activeResultTab === 'types'} darkMode={darkMode} />
            </button>
          </div>

          <div style={{ maxHeight: 400, overflowY: 'auto' }}>
            {isSearching && <div style={{ padding: '24px 18px', textAlign: 'center', fontSize: 13, color: t.textSecondary }}>Searching...</div>}

            {/* Objects */}
            {activeResultTab === 'objects' && !isSearching && (
              objectResults.length === 0 ? (
                <div style={{ padding: '24px 18px', textAlign: 'center', fontSize: 13, color: t.textSecondary }}>
                  No objects found matching &ldquo;{searchTerm}&rdquo;
                </div>
              ) : objectResults.map(r => (
                <button
                  key={r.id}
                  onClick={() => { onSelectObject(r.objectTypeId, r.id, r.name); setShowResults(false); setSearchTerm(''); }}
                  onMouseEnter={() => setHoveredId(r.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  style={{
                    display: 'flex', gap: 12, width: '100%', textAlign: 'left',
                    padding: '11px 18px', border: 'none', cursor: 'pointer',
                    background: hoveredId === r.id ? t.hover : t.bg,
                    borderBottom: `1px solid ${t.borderSubtle}`,
                  }}
                >
                  <span style={{
                    width: 30, height: 30, borderRadius: 6, background: `${r.objectTypeColor}18`,
                    display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, marginTop: 1,
                  }}>
                    {renderIconByName(iconForType(r.objectTypeId), 15, r.objectTypeColor)}
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 600, color: t.text, lineHeight: 1.3 }}>{r.name}</div>
                    <div style={{ fontSize: 12, color: t.textSecondary, marginTop: 1 }}>Object type: {r.objectTypeName}</div>
                    {r.matchedProps && r.matchedProps.length > 0 && (
                      <div style={{ marginTop: 3 }}>
                        {r.matchedProps.map((p, i) => (
                          <div key={i} style={{ fontSize: 11, color: t.textTertiary }}>
                            <span style={{ color: t.textSecondary, textTransform: 'capitalize' }}>{p.key}:</span>{' '}
                            <span dangerouslySetInnerHTML={{ __html: p.value }} />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </button>
              ))
            )}

            {/* Object types */}
            {activeResultTab === 'types' && !isSearching && (
              typeResults.length === 0 ? (
                <div style={{ padding: '24px 18px', textAlign: 'center', fontSize: 13, color: t.textSecondary }}>
                  No object types found
                </div>
              ) : typeResults.map(tr => (
                <button
                  key={tr.id}
                  onClick={() => { onSelectObjectType(tr.id); setShowResults(false); setSearchTerm(''); }}
                  onMouseEnter={() => setHoveredId(tr.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 12, width: '100%',
                    padding: '11px 18px', border: 'none', cursor: 'pointer',
                    background: hoveredId === tr.id ? t.hover : t.bg, textAlign: 'left',
                    borderBottom: `1px solid ${t.borderSubtle}`,
                  }}
                >
                  <span style={{
                    width: 30, height: 30, borderRadius: 6, background: `${tr.color}18`,
                    display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                  }}>
                    {renderIconByName(tr.icon || 'cube', 15, tr.color)}
                  </span>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 14, fontWeight: 600, color: t.text }}>{tr.name}</div>
                    <div style={{ fontSize: 12, color: t.textSecondary, marginTop: 1 }}>Object type</div>
                  </div>
                  {tr.objectCount != null && (
                    <span style={{ fontSize: 12, color: t.textSecondary, fontWeight: 500 }}>{fmtCount(tr.objectCount)}</span>
                  )}
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════
// SUB-COMPONENTS
// ═══════════════════════════════════════════════════════════════════

function Badge({ n, active, darkMode }: { n: number; active: boolean; darkMode: boolean }) {
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
      minWidth: 22, height: 18, borderRadius: 9, padding: '0 6px',
      fontSize: 11, fontWeight: 600, marginLeft: 5,
      background: active
        ? (darkMode ? 'rgba(45,114,210,0.20)' : '#dbeafe')
        : (darkMode ? 'rgba(255,255,255,0.06)' : '#f0f2f5'),
      color: active ? '#2d72d2' : (darkMode ? 'var(--ws-text-secondary, rgba(255,255,255,0.6))' : '#656d76'),
    }}>{n}</span>
  );
}

// ═══════════════════════════════════════════════════════════════════
// HELPERS
// ═══════════════════════════════════════════════════════════════════

function fmtCount(n: number): string {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M';
  if (n >= 1000) return (n / 1000).toFixed(1) + 'K';
  return String(n);
}

function highlightMatch(text: string, term: string): string {
  if (!term) return esc(text);
  const t = text.length > 80 ? text.substring(0, 80) + '…' : text;
  return esc(t).replace(
    new RegExp(`(${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'),
    '<mark style="background:#fff3bf;padding:0 1px;border-radius:2px;font-weight:600">$1</mark>'
  );
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}