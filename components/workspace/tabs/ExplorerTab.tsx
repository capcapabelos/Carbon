// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/ExplorerTab.tsx — v1.0
// ═══════════════════════════════════════════════════════════════════
//
// Object Explorer — search, filter, sort, browse all entities.
// Results click → ws.openObject() → opens Object tab.
//
// API: GET /api/data-map/objects
//   ?query=text&types=person,company&sort=name:asc&limit=20&offset=0
//
// Returns: { objects: [...], total: N, limit, offset }
// Each object: { id, name, typeId, typeName, typeColor, confidence,
//                linkCount, properties, tags, createdAt, updatedAt }
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { useUser } from '@clerk/nextjs';
import { useDarkMode } from '@/context/DarkModeContext';
import { useWorkspace, type WorkspaceTab } from '@/components/workspace/WorkspaceShell';
import {
  Search, Filter, X, Loader2, ChevronDown, ChevronRight, ChevronLeft,
  Box, Link2, Tag, SortAsc, SortDesc, AlertTriangle,
} from 'lucide-react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import { BacklinksButton } from '@/components/workspace/shared/BacklinksButton';

// ============================================================================
// TYPES
// ============================================================================

interface ExplorerObject {
  id: string;
  name: string;
  typeId: string;
  typeName: string;
  typeColor: string | null;
  confidence: number;
  linkCount: number;
  properties: Record<string, any>;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  createdBy: string;
}

interface OntologyType {
  id: string;
  display_name: string;
  color: string | null;
  icon: string | null;
  instance_count: number;
  is_system: boolean;
}

type SortField = 'name' | 'created_at' | 'updated_at' | 'confidence';
type SortDir = 'asc' | 'desc';

// ============================================================================
// TOKENS
// ============================================================================

const EASE = 'cubic-bezier(0.25, 0.1, 0.25, 1)';
const PAGE_SIZE = 20;

const TYPE_COLORS: Record<string, string> = {
  person: '#4FC3F7', company: '#66BB6A', product: '#FFA726',
  transaction: '#AB47BC', document: '#78909C', event: '#EC407A',
  location: '#26A69A', supplier: '#8D6E63', employee: '#5C6BC0',
  metric: '#7E57C2', asset: '#29B6F6', project: '#9CCC65',
};

// ============================================================================
// HOOKS
// ============================================================================

function useExplorerData(userId: string | undefined, query: string, typeFilters: string[], sort: string, page: number) {
  const [objects, setObjects] = useState<ExplorerObject[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reqId = useRef(0);

  const fetch_ = useCallback(async () => {
    if (!userId) return;
    const id = ++reqId.current;
    setLoading(true);
    setError(null);

    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set('query', query.trim());
      if (typeFilters.length > 0) params.set('types', typeFilters.join(','));
      params.set('sort', sort);
      params.set('limit', String(PAGE_SIZE));
      params.set('offset', String(page * PAGE_SIZE));

      const res = await fetch(`/api/data-map/objects?${params.toString()}`, {
        
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (id !== reqId.current) return; // stale

      setObjects(json.objects || []);
      setTotal(json.total || 0);
    } catch (e: any) {
      if (id === reqId.current) setError(e.message);
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }, [userId, query, typeFilters, sort, page]);

  useEffect(() => { fetch_(); }, [fetch_]);
  return { objects, total, loading, error, refetch: fetch_ };
}

function useOntologyTypes(userId: string | undefined) {
  const [types, setTypes] = useState<OntologyType[]>([]);

  useEffect(() => {
    if (!userId) return;
    fetch('/api/data-map/graph?ontology=true', {
      
    })
      .then(r => r.json())
      .then(j => {
        if (j.success) {
          setTypes(
            (j.data.ontology?.types || [])
              .filter((t: any) => !t.is_system && t.instance_count > 0)
          );
        }
      })
      .catch(() => {});
  }, [userId]);

  return types;
}

// ============================================================================
// EXPLORER TAB
// ============================================================================

interface ExplorerTabProps {
  tab: WorkspaceTab;
}

export default function ExplorerTab({ tab }: ExplorerTabProps) {
  const { darkMode } = useDarkMode();
  const { user } = useUser();
  const ws = useWorkspace();
  const userId = user?.id;

  // ── State ──
  const [query, setQuery] = useState(tab.query || '');
  const [debouncedQuery, setDebouncedQuery] = useState(tab.query || '');
  const [typeFilters, setTypeFilters] = useState<string[]>([]);
  const [sortField, setSortField] = useState<SortField>('created_at');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [page, setPage] = useState(0);
  const [filterOpen, setFilterOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const sort = `${sortField}:${sortDir}`;
  const ontologyTypes = useOntologyTypes(userId);
  const { objects, total, loading, error, refetch } = useExplorerData(userId, debouncedQuery, typeFilters, sort, page);
  const totalPages = Math.ceil(total / PAGE_SIZE);

  // ── Debounce search ──
  useEffect(() => {
    const t = setTimeout(() => { setDebouncedQuery(query); setPage(0); }, 300);
    return () => clearTimeout(t);
  }, [query]);

  // Reset page on filter change
  useEffect(() => { setPage(0); }, [typeFilters, sort]);

  // Focus input on mount
  useEffect(() => { inputRef.current?.focus(); }, []);

  // Update tab label with query
  useEffect(() => {
    const label = debouncedQuery ? `Search: ${debouncedQuery}` : 'Explorer';
    if (label !== tab.label) ws.updateTab(tab.id, { label, query: debouncedQuery });
  }, [debouncedQuery, tab.id, tab.label, ws]);

  // ── Toggle type filter ──
  const toggleType = useCallback((typeId: string) => {
    setTypeFilters(prev =>
      prev.includes(typeId) ? prev.filter(t => t !== typeId) : [...prev, typeId]
    );
  }, []);

  const clearFilters = useCallback(() => {
    setTypeFilters([]);
    setQuery('');
    setDebouncedQuery('');
    setSortField('created_at');
    setSortDir('desc');
    setPage(0);
  }, []);

  const hasFilters = typeFilters.length > 0 || debouncedQuery.length > 0;

  // ── Sort options ──
  const SORT_OPTIONS: { field: SortField; label: string }[] = [
    { field: 'created_at', label: 'Created' },
    { field: 'updated_at', label: 'Updated' },
    { field: 'name', label: 'Name' },
    { field: 'confidence', label: 'Confidence' },
  ];

  return (
    <div style={{
      height: '100%', display: 'flex', flexDirection: 'column',
      fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Display", system-ui, sans-serif',
    }}>
      {/* ═══ SEARCH BAR ═══ */}
      <div style={{
        padding: '16px 24px 12px', display: 'flex', flexDirection: 'column', gap: 10,
        borderBottom: `1px solid ${darkMode ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)'}`,
      }}>
        {/* Search input */}
        <div style={{
          display: 'flex', alignItems: 'center', gap: 8,
          padding: '9px 14px', borderRadius: 12,
          background: darkMode ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.025)',
          border: `1px solid ${darkMode ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)'}`,
          transition: `border-color 0.2s ${EASE}`,
        }}>
          <Search size={16} style={{
            color: darkMode ? 'rgba(255,255,255,0.3)' : 'rgba(0,0,0,0.25)', flexShrink: 0,
          }} />
          <input ref={inputRef} value={query} onChange={e => setQuery(e.target.value)}
            placeholder="Search by name, type, or keyword…" spellCheck={false}
            style={{
              flex: 1, background: 'transparent', border: 'none', outline: 'none',
              fontSize: 14, color: darkMode ? '#eee' : '#1d1d1f', fontFamily: 'inherit',
            }} />
          {query && (
            <button onClick={() => { setQuery(''); inputRef.current?.focus(); }} style={{
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              width: 20, height: 20, borderRadius: 5, border: 'none', cursor: 'pointer',
              background: darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)',
              color: darkMode ? 'rgba(255,255,255,0.4)' : 'rgba(0,0,0,0.3)',
            }}><X size={12} /></button>
          )}
          {loading && <Loader2 size={14} style={{ color: '#6366f1', animation: 'spin 1s linear infinite', flexShrink: 0 }} />}
        </div>

        {/* Filter bar */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {/* Type filter dropdown */}
          <div style={{ position: 'relative' }}>
            <Chip label={typeFilters.length > 0 ? `${typeFilters.length} type${typeFilters.length > 1 ? 's' : ''}` : 'All types'}
              icon={Filter} active={typeFilters.length > 0} darkMode={darkMode}
              onClick={() => { setFilterOpen(!filterOpen); setSortOpen(false); }} />
            {filterOpen && (
              <Dropdown darkMode={darkMode} onClose={() => setFilterOpen(false)}>
                <DropdownItem label="All types" active={typeFilters.length === 0} darkMode={darkMode}
                  onClick={() => { setTypeFilters([]); setFilterOpen(false); }} />
                <DropdownDivider darkMode={darkMode} />
                {ontologyTypes.map(t => {
                  const c = t.color || TYPE_COLORS[t.id] || '#607D8B';
                  const active = typeFilters.includes(t.id);
                  return (
                    <DropdownItem key={t.id} label={t.display_name} active={active} darkMode={darkMode}
                      color={c} count={t.instance_count}
                      onClick={() => toggleType(t.id)} />
                  );
                })}
              </Dropdown>
            )}
          </div>

          {/* Sort dropdown */}
          <div style={{ position: 'relative' }}>
            <Chip label={SORT_OPTIONS.find(s => s.field === sortField)?.label || 'Sort'}
              icon={sortDir === 'asc' ? SortAsc : SortDesc} active={sortField !== 'created_at' || sortDir !== 'desc'}
              darkMode={darkMode}
              onClick={() => { setSortOpen(!sortOpen); setFilterOpen(false); }} />
            {sortOpen && (
              <Dropdown darkMode={darkMode} onClose={() => setSortOpen(false)}>
                {SORT_OPTIONS.map(s => (
                  <DropdownItem key={s.field} label={s.label} active={sortField === s.field} darkMode={darkMode}
                    onClick={() => {
                      if (sortField === s.field) setSortDir(d => d === 'asc' ? 'desc' : 'asc');
                      else { setSortField(s.field); setSortDir('desc'); }
                      setSortOpen(false);
                    }} />
                ))}
              </Dropdown>
            )}
          </div>

          {/* Active type filter chips */}
          {typeFilters.map(tid => {
            const t = ontologyTypes.find(ot => ot.id === tid);
            const c = t?.color || TYPE_COLORS[tid] || '#607D8B';
            return (
              <span key={tid} style={{
                display: 'flex', alignItems: 'center', gap: 4, padding: '4px 8px', borderRadius: 6,
                background: `${c}15`, border: `1px solid ${c}30`, fontSize: 11, fontWeight: 550, color: c,
              }}>
                <span style={{ width: 6, height: 6, borderRadius: '50%', background: c }} />
                {t?.display_name || tid}
                <button onClick={() => toggleType(tid)} style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  width: 14, height: 14, borderRadius: 3, border: 'none', cursor: 'pointer',
                  background: 'transparent', color: c, padding: 0, opacity: 0.6,
                }}><X size={9} /></button>
              </span>
            );
          })}

          {hasFilters && (
            <button onClick={clearFilters} style={{
              fontSize: 11, fontWeight: 500, color: '#6366f1', background: 'none',
              border: 'none', cursor: 'pointer', fontFamily: 'inherit', padding: '4px 6px',
            }}>Clear all</button>
          )}

          {/* Spacer + count */}
          <div style={{ flex: 1 }} />
          <span style={{
            fontSize: 11.5, fontWeight: 500,
            color: darkMode ? 'rgba(255,255,255,0.3)' : 'rgba(0,0,0,0.25)',
          }}>
            {total.toLocaleString()} result{total !== 1 ? 's' : ''}
          </span>
        </div>
      </div>

      {/* ═══ RESULTS ═══ */}
      <div style={{ flex: 1, overflow: 'auto', padding: '8px 16px' }}>
        <style>{`
          @keyframes spin { to { transform: rotate(360deg); } }
          @keyframes explorerRowIn { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }
          @keyframes shimmer { 0% { background-position: -200% 0; } 100% { background-position: 200% 0; } }
        `}</style>

        {/* Error */}
        {error && (
          <div style={{
            display: 'flex', alignItems: 'center', gap: 8, padding: '12px 16px', margin: '8px 0',
            borderRadius: 10, background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.15)',
          }}>
            <AlertTriangle size={14} style={{ color: '#ef4444' }} />
            <span style={{ fontSize: 12.5, color: '#ef4444', flex: 1 }}>{error}</span>
            <button onClick={refetch} style={{
              fontSize: 11, fontWeight: 600, color: '#ef4444', background: 'none',
              border: 'none', cursor: 'pointer', fontFamily: 'inherit',
            }}>Retry</button>
          </div>
        )}

        {/* Empty */}
        {!loading && objects.length === 0 && !error && (
          <div style={{
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
            padding: '48px 0', gap: 12,
          }}>
            <Search size={28} style={{ color: darkMode ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.08)' }} />
            <span style={{
              fontSize: 14, fontWeight: 550,
              color: darkMode ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.3)',
            }}>
              {debouncedQuery ? `No results for "${debouncedQuery}"` : 'No entities found'}
            </span>
            <span style={{
              fontSize: 12, color: darkMode ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.18)',
              maxWidth: 280, textAlign: 'center',
            }}>
              {debouncedQuery ? 'Try different keywords or clear your filters.' : 'Connect an integration to start building your knowledge graph.'}
            </span>
          </div>
        )}

        {/* Results list */}
        {objects.map((obj, i) => (
          <ResultRow key={obj.id} obj={obj} darkMode={darkMode} index={i}
            typeIcon={ontologyTypes.find(t => t.id === obj.typeId)?.icon || undefined}
            onClick={() => ws.openObject(obj.id, obj.name, obj.typeName, obj.typeColor || undefined)} />
        ))}

        {/* Loading skeleton */}
        {loading && objects.length === 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '8px 0' }}>
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} style={{
                height: 64, borderRadius: 10,
                background: `linear-gradient(90deg, ${
                  darkMode ? 'rgba(255,255,255,0.015)' : 'rgba(0,0,0,0.01)'
                } 25%, ${
                  darkMode ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.02)'
                } 50%, ${
                  darkMode ? 'rgba(255,255,255,0.015)' : 'rgba(0,0,0,0.01)'
                } 75%)`,
                backgroundSize: '200% 100%', animation: 'shimmer 1.5s ease infinite',
              }} />
            ))}
          </div>
        )}
      </div>

      {/* ═══ PAGINATION ═══ */}
      {totalPages > 1 && (
        <div style={{
          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
          padding: '10px 24px',
          borderTop: `1px solid ${darkMode ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)'}`,
        }}>
          <PagBtn icon={ChevronLeft} disabled={page === 0} darkMode={darkMode}
            onClick={() => setPage(p => Math.max(0, p - 1))} />
          <span style={{
            fontSize: 12, fontWeight: 500,
            color: darkMode ? 'rgba(255,255,255,0.4)' : 'rgba(0,0,0,0.35)',
            minWidth: 80, textAlign: 'center',
          }}>
            {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, total)} of {total}
          </span>
          <PagBtn icon={ChevronRight} disabled={page >= totalPages - 1} darkMode={darkMode}
            onClick={() => setPage(p => Math.min(totalPages - 1, p + 1))} />
        </div>
      )}
    </div>
  );
}

// ============================================================================
// RESULT ROW
// ============================================================================

function ResultRow({ obj, darkMode, index, typeIcon, onClick }: {
  obj: ExplorerObject; darkMode: boolean; index: number; typeIcon?: string; onClick: () => void;
}) {
  const [h, setH] = useState(false);
  const color = obj.typeColor || TYPE_COLORS[obj.typeId] || '#607D8B';
  const propEntries = Object.entries(obj.properties || {}).slice(0, 3);

  const ago = useMemo(() => {
    const d = Date.now() - new Date(obj.updatedAt).getTime();
    if (d < 60000) return 'just now';
    if (d < 3600000) return `${Math.floor(d / 60000)}m`;
    if (d < 86400000) return `${Math.floor(d / 3600000)}h`;
    return `${Math.floor(d / 86400000)}d`;
  }, [obj.updatedAt]);

  return (
    <button onClick={onClick} onMouseEnter={() => setH(true)} onMouseLeave={() => setH(false)}
      style={{
        display: 'flex', alignItems: 'center', gap: 14, width: '100%',
        padding: '12px 14px', borderRadius: 11, textAlign: 'left',
        border: `1px solid ${h ? `${color}25` : 'transparent'}`,
        background: h
          ? darkMode ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.015)'
          : 'transparent',
        cursor: 'pointer', fontFamily: 'inherit',
        transition: `all 0.15s ${EASE}`,
        animation: `explorerRowIn 0.25s ${EASE} ${index * 0.02}s both`,
      }}>
      {/* Type dot */}
      <div style={{
        width: 36, height: 36, borderRadius: 10, flexShrink: 0,
        background: `${color}12`, border: `1px solid ${color}20`,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}>
        {renderIconByName(typeIcon || 'cube', 16, color)}
      </div>

      {/* Content */}
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
          <span style={{
            fontSize: 13.5, fontWeight: 600, letterSpacing: '-0.01em',
            color: darkMode ? '#f0f0f0' : '#1d1d1f',
            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          }}>{obj.name}</span>
          <span style={{
            fontSize: 10.5, fontWeight: 550, padding: '1px 6px', borderRadius: 4,
            background: `${color}12`, color, flexShrink: 0,
          }}>{obj.typeName}</span>
        </div>

        <div style={{
          display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5,
          color: darkMode ? 'rgba(255,255,255,0.3)' : 'rgba(0,0,0,0.28)',
        }}>
          {obj.linkCount > 0 && (
            <span style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
              <Link2 size={10} />{obj.linkCount}
            </span>
          )}
          {obj.tags.length > 0 && (
            <span style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
              <Tag size={10} />{obj.tags.slice(0, 2).join(', ')}
            </span>
          )}
          {propEntries.length > 0 && (
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {propEntries.map(([k, v]) => `${k}: ${String(v).slice(0, 20)}`).join(' · ')}
            </span>
          )}
        </div>
        <div onClick={(e) => e.stopPropagation()} style={{ marginTop: 2 }}>
          <BacklinksButton resourceId={obj.id} resourceType="object" />
        </div>
      </div>

      {/* Right side */}
      <div style={{
        display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4, flexShrink: 0,
      }}>
        <span style={{
          fontSize: 10.5, fontWeight: 500,
          color: darkMode ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.18)',
        }}>{ago}</span>
        <div style={{
          width: 32, height: 3, borderRadius: 2, overflow: 'hidden',
          background: darkMode ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)',
        }}>
          <div style={{ width: `${Math.round(obj.confidence * 100)}%`, height: '100%', background: color, borderRadius: 2 }} />
        </div>
      </div>

      <ChevronRight size={14} style={{
        color: h ? color : (darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)'),
        flexShrink: 0, transition: `color 0.15s ${EASE}`,
      }} />
    </button>
  );
}

// ============================================================================
// SHARED UI PRIMITIVES
// ============================================================================

function Chip({ label, icon: Icon, active, darkMode, onClick }: {
  label: string; icon: any; active: boolean; darkMode: boolean; onClick: () => void;
}) {
  const [h, setH] = useState(false);
  return (
    <button onClick={onClick} onMouseEnter={() => setH(true)} onMouseLeave={() => setH(false)}
      style={{
        display: 'flex', alignItems: 'center', gap: 5,
        padding: '5px 10px', borderRadius: 8, cursor: 'pointer', fontFamily: 'inherit',
        fontSize: 12, fontWeight: 500, whiteSpace: 'nowrap',
        border: `1px solid ${active ? 'rgba(99,102,241,0.3)' : (darkMode ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)')}`,
        background: active ? 'rgba(99,102,241,0.08)' : (h ? (darkMode ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.02)') : 'transparent'),
        color: active ? '#6366f1' : (darkMode ? 'rgba(255,255,255,0.5)' : 'rgba(0,0,0,0.4)'),
        transition: `all 0.15s ${EASE}`,
      }}>
      <Icon size={12} />
      {label}
      <ChevronDown size={10} />
    </button>
  );
}

function Dropdown({ darkMode, onClose, children }: {
  darkMode: boolean; onClose: () => void; children: React.ReactNode;
}) {
  useEffect(() => {
    const fn = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (!t.closest('[data-dropdown]')) onClose();
    };
    setTimeout(() => document.addEventListener('click', fn), 0);
    return () => document.removeEventListener('click', fn);
  }, [onClose]);

  return (
    <div data-dropdown style={{
      position: 'absolute', top: '100%', left: 0, marginTop: 4,
      minWidth: 190, maxHeight: 300, overflow: 'auto', padding: 4, borderRadius: 10, zIndex: 100,
      background: darkMode ? 'rgba(30,30,32,0.98)' : 'rgba(255,255,255,0.98)',
      backdropFilter: 'blur(20px)',
      border: `1px solid ${darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'}`,
      boxShadow: darkMode ? '0 8px 28px rgba(0,0,0,0.4)' : '0 8px 28px rgba(0,0,0,0.1)',
    }}>
      {children}
    </div>
  );
}

function DropdownItem({ label, active, darkMode, color, count, onClick }: {
  label: string; active: boolean; darkMode: boolean;
  color?: string; count?: number; onClick: () => void;
}) {
  return (
    <button onClick={onClick} style={{
      display: 'flex', alignItems: 'center', gap: 7, width: '100%',
      padding: '6px 10px', borderRadius: 6, border: 'none', cursor: 'pointer',
      background: active ? (color ? `${color}15` : 'rgba(99,102,241,0.1)') : 'transparent',
      fontSize: 12, fontWeight: active ? 600 : 450, fontFamily: 'inherit', textAlign: 'left',
      color: active ? (color || '#6366f1') : (darkMode ? 'rgba(255,255,255,0.6)' : 'rgba(0,0,0,0.55)'),
      transition: `background 0.1s ${EASE}`,
    }}
      onMouseEnter={e => !active && (e.currentTarget.style.background = darkMode ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.025)')}
      onMouseLeave={e => !active && (e.currentTarget.style.background = 'transparent')}>
      {color && <span style={{ width: 7, height: 7, borderRadius: '50%', background: color, flexShrink: 0 }} />}
      <span style={{ flex: 1 }}>{label}</span>
      {count !== undefined && <span style={{ opacity: 0.4, fontSize: 11 }}>{count}</span>}
      {active && !color && <span style={{ fontSize: 11, opacity: 0.5 }}>✓</span>}
    </button>
  );
}

function DropdownDivider({ darkMode }: { darkMode: boolean }) {
  return <div style={{ height: 1, margin: '2px 6px', background: darkMode ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.035)' }} />;
}

function PagBtn({ icon: Icon, disabled, darkMode, onClick }: {
  icon: any; disabled: boolean; darkMode: boolean; onClick: () => void;
}) {
  return (
    <button onClick={onClick} disabled={disabled} style={{
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      width: 28, height: 28, borderRadius: 7, border: 'none', cursor: disabled ? 'default' : 'pointer',
      background: darkMode ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)',
      color: disabled
        ? darkMode ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)'
        : darkMode ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.4)',
      opacity: disabled ? 0.5 : 1,
      transition: `all 0.1s ${EASE}`,
    }}>
      <Icon size={14} />
    </button>
  );
}
