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

// ═══════════════════════════════════════════════════════════════════
// TYPES
// ═══════════════════════════════════════════════════════════════════

interface ObjectType {
  id: string;
  name: string;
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
    <div ref={containerRef} style={{ position: 'relative', maxWidth: 640, margin: '0 auto' }}>

      {/* ── Search bar ── */}
      <div style={{
        display: 'flex', alignItems: 'stretch',
        border: '1px solid #d0d7de', borderRadius: 8,
        background: 'white',
        borderBottomLeftRadius: isAnyDropdownOpen ? 0 : 8,
        borderBottomRightRadius: isAnyDropdownOpen ? 0 : 8,
        boxShadow: isAnyDropdownOpen ? '0 4px 16px rgba(0,0,0,0.08)' : '0 1px 3px rgba(0,0,0,0.04)',
        transition: 'box-shadow 0.15s',
      }}>
        {/* ── Left: Search across ── */}
        <button
          onClick={() => { setShowTypeDropdown(v => !v); setShowResults(false); setShowObjectBrowser(false); }}
          style={{
            display: 'flex', flexDirection: 'column', justifyContent: 'center',
            padding: '8px 14px', gap: 1,
            background: 'none', border: 'none', borderRight: '1px solid #d0d7de',
            cursor: 'pointer', minWidth: 190, textAlign: 'left',
          }}
        >
          <span style={{ fontSize: 10, color: '#8b949e', fontWeight: 500 }}>Search across</span>
          <span style={{ fontSize: 13, fontWeight: 500, color: '#24292f', display: 'flex', alignItems: 'center', gap: 6 }}>
            {selectedType ? (
              <>
                <span style={{ width: 14, height: 14, borderRadius: 3, background: selectedType.color, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5">
                    <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
                  </svg>
                </span>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{selectedType.name}</span>
              </>
            ) : 'All object types'}
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#8b949e" strokeWidth="2.5" style={{ marginLeft: 'auto', flexShrink: 0 }}>
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </span>
        </button>

        {/* ── Right: Search term ── */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: '8px 14px', gap: 1 }}>
          <span style={{ fontSize: 10, color: '#8b949e', fontWeight: 500 }}>Search term</span>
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
            style={{ border: 'none', background: 'none', outline: 'none', fontSize: 13, color: '#24292f', fontWeight: 500, padding: 0, width: '100%' }}
          />
        </div>

        {/* ── Search button ── */}
        <button
          onClick={() => doSearch(searchTerm)}
          style={{
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            width: 44, border: 'none', background: '#2d72d2', cursor: 'pointer',
            borderRadius: '0 7px 7px 0', color: 'white', flexShrink: 0,
          }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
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
          background: 'white', border: '1px solid #d0d7de', borderTop: '1px solid #eaeef2',
          borderRadius: '0 0 8px 8px',
          boxShadow: '0 8px 24px rgba(0,0,0,0.1)',
        }}>
          {/* Tabs: Groups | Object types */}
          <div style={{ display: 'flex', borderBottom: '1px solid #eaeef2', padding: '0 14px', gap: 16 }}>
            <span style={{ padding: '8px 0', fontSize: 12, color: '#8b949e', cursor: 'default' }}>Groups</span>
            <span style={{ padding: '8px 0', fontSize: 12, fontWeight: 600, color: '#2d72d2', borderBottom: '2px solid #2d72d2' }}>Object types</span>
          </div>

          {/* Search */}
          <div style={{ padding: '8px 14px', borderBottom: '1px solid #f0f2f5' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#8b949e" strokeWidth="2">
                <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <input
                value={typeSearch}
                onChange={e => setTypeSearch(e.target.value)}
                placeholder="Search for object types..."
                autoFocus
                style={{ flex: 1, border: 'none', outline: 'none', fontSize: 12, color: '#24292f', padding: '4px 0', background: 'transparent' }}
              />
            </div>
          </div>

          {/* List */}
          <div style={{ maxHeight: 280, overflowY: 'auto' }}>
            {/* All types option */}
            <button
              onClick={() => { setFilterTypeId(null); setShowTypeDropdown(false); setTypeSearch(''); }}
              onMouseEnter={() => setHoveredId('all')}
              onMouseLeave={() => setHoveredId(null)}
              style={{
                display: 'flex', alignItems: 'center', gap: 8, width: '100%',
                padding: '7px 14px', border: 'none', cursor: 'pointer', fontSize: 12,
                color: '#24292f', textAlign: 'left',
                background: !filterTypeId ? '#f0f6ff' : hoveredId === 'all' ? '#f6f8fa' : 'white',
              }}
            >
              All object types
            </button>

            {filteredTypes.map(t => (
              <button
                key={t.id}
                onClick={() => { setFilterTypeId(t.id); setShowTypeDropdown(false); setTypeSearch(''); setSearchTerm(''); setShowObjectBrowser(true); }}
                onMouseEnter={() => setHoveredId(t.id)}
                onMouseLeave={() => setHoveredId(null)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 8, width: '100%',
                  padding: '7px 14px', border: 'none', cursor: 'pointer', fontSize: 12,
                  color: '#24292f', textAlign: 'left',
                  background: filterTypeId === t.id ? '#f0f6ff' : hoveredId === t.id ? '#f6f8fa' : 'white',
                }}
              >
                <span style={{ width: 14, height: 14, borderRadius: 3, background: t.color, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5">
                    <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
                  </svg>
                </span>
                <span style={{ flex: 1 }}>{t.name}</span>
                {t.objectCount != null && (
                  <span style={{ fontSize: 11, color: '#8b949e', fontWeight: 500, display: 'flex', alignItems: 'center', gap: 3 }}>
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#8b949e" strokeWidth="2">
                      <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
                    </svg>
                    {fmtCount(t.objectCount)}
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
          background: 'white', border: '1px solid #d0d7de', borderTop: '1px solid #eaeef2',
          borderRadius: '0 0 8px 8px',
          boxShadow: '0 8px 24px rgba(0,0,0,0.1)',
        }}>
          {/* Header */}
          <div style={{ padding: '8px 14px', borderBottom: '1px solid #eaeef2', display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ width: 14, height: 14, borderRadius: 3, background: selectedType?.color || '#2d72d2', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
              <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5">
                <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
              </svg>
            </span>
            <span style={{ fontSize: 12, fontWeight: 600, color: '#24292f' }}>{selectedType?.name}</span>
            <span style={{ fontSize: 11, color: '#8b949e', marginLeft: 'auto' }}>
              {filteredTypeObjects.length} object{filteredTypeObjects.length !== 1 ? 's' : ''}
            </span>
          </div>

          <div style={{ maxHeight: 320, overflowY: 'auto' }}>
            {typeObjectsLoading ? (
              <div style={{ padding: '20px 14px', textAlign: 'center', fontSize: 12, color: '#8b949e' }}>Loading objects...</div>
            ) : filteredTypeObjects.length === 0 ? (
              <div style={{ padding: '20px 14px', textAlign: 'center', fontSize: 12, color: '#8b949e' }}>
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
                    display: 'flex', alignItems: 'center', gap: 8, width: '100%',
                    padding: '8px 14px', border: 'none', cursor: 'pointer',
                    fontSize: 12, color: '#24292f', textAlign: 'left',
                    background: hoveredId === o.id ? '#f6f8fa' : 'white',
                    borderBottom: '1px solid #f6f8fa',
                  }}
                >
                  <span style={{
                    width: 6, height: 6, borderRadius: '50%',
                    background: selectedType?.color || '#2d72d2', flexShrink: 0, opacity: 0.6,
                  }} />
                  <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{o.name}</span>
                </button>
              ))
            )}
          </div>

          {/* Footer: go to type view */}
          <button
            onClick={() => { onSelectObjectType(filterTypeId); setShowObjectBrowser(false); }}
            style={{
              display: 'block', width: '100%', padding: '8px 14px',
              border: 'none', borderTop: '1px solid #eaeef2',
              background: '#f6f8fa', cursor: 'pointer',
              fontSize: 11, color: '#2d72d2', fontWeight: 600, textAlign: 'center',
              borderRadius: '0 0 8px 8px',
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
          background: 'white', border: '1px solid #d0d7de', borderTop: '1px solid #eaeef2',
          borderRadius: '0 0 8px 8px',
          boxShadow: '0 8px 24px rgba(0,0,0,0.1)',
        }}>
          {/* Tabs */}
          <div style={{ display: 'flex', borderBottom: '1px solid #eaeef2', padding: '0 14px', gap: 16 }}>
            <button
              onClick={() => setActiveResultTab('objects')}
              style={{
                padding: '8px 0', fontSize: 12, fontWeight: 600, border: 'none', background: 'none', cursor: 'pointer',
                color: activeResultTab === 'objects' ? '#2d72d2' : '#656d76',
                borderBottom: activeResultTab === 'objects' ? '2px solid #2d72d2' : '2px solid transparent',
              }}
            >
              Objects <Badge n={objectResults.length} active={activeResultTab === 'objects'} />
            </button>
            <button
              onClick={() => setActiveResultTab('types')}
              style={{
                padding: '8px 0', fontSize: 12, fontWeight: 600, border: 'none', background: 'none', cursor: 'pointer',
                color: activeResultTab === 'types' ? '#2d72d2' : '#656d76',
                borderBottom: activeResultTab === 'types' ? '2px solid #2d72d2' : '2px solid transparent',
              }}
            >
              Object types <Badge n={typeResults.length} active={activeResultTab === 'types'} />
            </button>
          </div>

          <div style={{ maxHeight: 360, overflowY: 'auto' }}>
            {isSearching && <div style={{ padding: '20px 14px', textAlign: 'center', fontSize: 12, color: '#8b949e' }}>Searching...</div>}

            {/* Objects */}
            {activeResultTab === 'objects' && !isSearching && (
              objectResults.length === 0 ? (
                <div style={{ padding: '20px 14px', textAlign: 'center', fontSize: 12, color: '#8b949e' }}>
                  No objects found matching &ldquo;{searchTerm}&rdquo;
                </div>
              ) : objectResults.map(r => (
                <button
                  key={r.id}
                  onClick={() => { onSelectObject(r.objectTypeId, r.id, r.name); setShowResults(false); setSearchTerm(''); }}
                  onMouseEnter={() => setHoveredId(r.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  style={{
                    display: 'flex', gap: 10, width: '100%', textAlign: 'left',
                    padding: '9px 14px', border: 'none', cursor: 'pointer',
                    background: hoveredId === r.id ? '#f6f8fa' : 'white',
                    borderBottom: '1px solid #f6f8fa',
                  }}
                >
                  <span style={{
                    width: 24, height: 24, borderRadius: 4, background: r.objectTypeColor,
                    display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, marginTop: 1,
                  }}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2">
                      <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
                    </svg>
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: '#24292f', lineHeight: 1.2 }}>{r.name}</div>
                    <div style={{ fontSize: 11, color: '#8b949e' }}>Object type: {r.objectTypeName}</div>
                    {r.matchedProps && r.matchedProps.length > 0 && (
                      <div style={{ marginTop: 2 }}>
                        {r.matchedProps.map((p, i) => (
                          <div key={i} style={{ fontSize: 10, color: '#656d76' }}>
                            <span style={{ color: '#8b949e', textTransform: 'capitalize' }}>{p.key}:</span>{' '}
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
                <div style={{ padding: '20px 14px', textAlign: 'center', fontSize: 12, color: '#8b949e' }}>
                  No object types found
                </div>
              ) : typeResults.map(t => (
                <button
                  key={t.id}
                  onClick={() => { onSelectObjectType(t.id); setShowResults(false); setSearchTerm(''); }}
                  onMouseEnter={() => setHoveredId(t.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 10, width: '100%',
                    padding: '9px 14px', border: 'none', cursor: 'pointer',
                    background: hoveredId === t.id ? '#f6f8fa' : 'white',
                    borderBottom: '1px solid #f6f8fa', textAlign: 'left',
                  }}
                >
                  <span style={{
                    width: 24, height: 24, borderRadius: 4, background: t.color,
                    display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                  }}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2">
                      <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
                    </svg>
                  </span>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: '#24292f' }}>{t.name}</div>
                    <div style={{ fontSize: 11, color: '#8b949e' }}>Object type</div>
                  </div>
                  {t.objectCount != null && (
                    <span style={{ fontSize: 11, color: '#8b949e' }}>{fmtCount(t.objectCount)}</span>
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

function Badge({ n, active }: { n: number; active: boolean }) {
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
      minWidth: 18, height: 16, borderRadius: 8, padding: '0 5px',
      fontSize: 10, fontWeight: 600, marginLeft: 4,
      background: active ? '#dbeafe' : '#f0f2f5',
      color: active ? '#2d72d2' : '#656d76',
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