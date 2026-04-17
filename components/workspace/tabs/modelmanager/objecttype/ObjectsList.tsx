// components/workspace/tabs/modelmanager/objecttype/ObjectsList.tsx — v5
//
// v5 — Scalable browsing for million-object types:
//   • Keyset cursor pagination (composite name+id) — O(1) per page at any depth
//   • Cursor history kept client-side for O(1) backward navigation
//   • Smart multi-token search, debounced, server-side, trigram-indexed
//   • Slash-to-focus shortcut, Escape to clear, X clear button
//   • Match highlighting on each token in the name column
//

'use client';

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import styles from './objecttype.module.css';
import type { PropertyData, ObjectData } from './ObjectTypeView';

interface Props {
  objectTypeId: string;
  objectTypeName: string;
  objectTypeColor?: string;
  properties: PropertyData[];
  userId: string;
  onCountChange?: (count: number) => void;
  onExtractComplete?: () => void;
  onSelectObject?: (obj: { id: string; name: string }) => void;
}

const PAGE_SIZE = 15;

type Cursor = { name: string; id: string } | null;

export default function ObjectsList({
  objectTypeId, objectTypeName, objectTypeColor, properties, userId,
  onCountChange, onSelectObject,
}: Props) {
  const [objects, setObjects] = useState<ObjectData[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Cursor history — same pattern we use elsewhere in the app for keyset
  // pagination. cursors[i] = the cursor needed to fetch page i (0-indexed).
  // cursors[0] = null → first page (no cursor). Forward nav appends the
  // server-supplied nextCursor; backward nav is O(1) (just decrement page).
  const [cursors, setCursors] = useState<Cursor[]>([null]);
  const [page, setPage] = useState(0); // 0-indexed
  const [hasMore, setHasMore] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);

  // ── Debounce the search input ──
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => clearTimeout(t);
  }, [search]);

  // ── Reset paging whenever the filter or object type changes ──
  useEffect(() => {
    setPage(0);
    setCursors([null]);
  }, [debouncedSearch, objectTypeId]);

  const loadObjects = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        objectTypeId,
        userId,
        limit: String(PAGE_SIZE),
      });
      const cursor = cursors[page];
      if (cursor) {
        params.set('cursorName', cursor.name);
        params.set('cursorId', cursor.id);
      }
      if (debouncedSearch) params.set('search', debouncedSearch);

      const res = await fetch(`/api/model/objects?${params.toString()}`);
      if (!res.ok) throw new Error('Failed to load objects');
      const data = await res.json();

      setObjects(data.objects || []);
      setTotal(data.total || 0);
      setHasMore(!!data.hasMore);
      onCountChange?.(data.total || 0);

      // Append next cursor so forward nav stays O(1).
      if (data.hasMore && data.nextCursor) {
        setCursors(prev => {
          const existing = prev[page + 1];
          if (existing && existing.name === data.nextCursor.name && existing.id === data.nextCursor.id) {
            return prev;
          }
          const next = prev.slice(0, page + 1);
          next.push(data.nextCursor);
          return next;
        });
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [objectTypeId, userId, page, cursors, debouncedSearch, onCountChange]);

  useEffect(() => { loadObjects(); }, [loadObjects]);

  // ── Keyboard shortcuts: `/` focuses the search, Esc clears it ──
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      setSearch('');
      e.currentTarget.blur();
    }
  };

  // ── Tokenized highlighting for the name column ──
  // Splits the search by whitespace and wraps each match in a <mark>.
  // Cheap O(name.length × tokens) — fine for 50 rows / page.
  const searchTokens = useMemo(
    () => debouncedSearch.split(/\s+/).filter(Boolean).slice(0, 8).map(t => t.toLowerCase()),
    [debouncedSearch],
  );

  const highlight = useCallback((text: string) => {
    if (searchTokens.length === 0 || !text) return text;
    // Build a regex that matches any token, case-insensitive.
    const pattern = new RegExp(`(${searchTokens.map(escapeRegExp).join('|')})`, 'gi');
    const parts = text.split(pattern);
    return parts.map((part, i) =>
      pattern.test(part)
        ? <mark key={i} className={styles.searchHit}>{part}</mark>
        : <React.Fragment key={i}>{part}</React.Fragment>
    );
  }, [searchTokens]);

  const getPropValue = (obj: ObjectData, columnName: string): string => {
    const val = obj.properties?.[columnName];
    if (val == null) return '—';
    if (typeof val === 'object') return JSON.stringify(val);
    return String(val);
  };

  const titleProp = properties.find(p => p.role === 'title' || p.role === 'both');
  const displayProps = properties
    .filter(p => p.enabled && p.role !== 'primary' && p.role !== 'title' && p.role !== 'both');

  // ── Range label, e.g. "51–100 of ~12,340" ──
  const rangeLabel = useMemo(() => {
    if (objects.length === 0) return debouncedSearch ? 'No matches' : 'No objects';
    const from = page * PAGE_SIZE + 1;
    const to = page * PAGE_SIZE + objects.length;
    const totalLabel = total > 0
      ? `~${total.toLocaleString()}`
      : '';
    return totalLabel ? `${from.toLocaleString()}–${to.toLocaleString()} of ${totalLabel}` : `${from.toLocaleString()}–${to.toLocaleString()}`;
  }, [objects.length, page, total, debouncedSearch]);

  return (
    <>
      <div className={styles.section}>
        <div className={styles.sectionHeader}>
          <span className={styles.sectionTitle}>
            {objectTypeName} objects
            <span className={styles.sectionCount}>{total > 0 ? `~${total.toLocaleString()}` : objects.length}</span>
          </span>
        </div>

        <div className={styles.objectsToolbar}>
          <div className={styles.searchWrap}>
            <svg className={styles.searchIcon} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              ref={inputRef}
              className={styles.searchInput}
              value={search}
              onChange={e => setSearch(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder={`Search ${objectTypeName.toLowerCase()}…  (press / )`}
            />
            {search && (
              <button
                type="button"
                className={styles.searchClear}
                onClick={() => { setSearch(''); inputRef.current?.focus(); }}
                aria-label="Clear search"
              >
                ×
              </button>
            )}
          </div>
        </div>

        <div style={{ flex: 1, overflow: 'auto', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          {loading && objects.length === 0 ? (
            <div className={styles.sectionEmpty}>
              <div className={styles.spinner} style={{ width: 22, height: 22, borderWidth: 2 }} />
              <span style={{ marginTop: 8 }}>Loading objects…</span>
            </div>
          ) : error ? (
            <div className={styles.sectionEmpty} style={{ color: '#cf222e' }}>
              {error}
              <button className={styles.retryBtn} style={{ marginTop: 8 }} onClick={() => loadObjects()}>Retry</button>
            </div>
          ) : objects.length === 0 ? (
            <div className={styles.sectionEmpty} style={{ padding: '48px 16px' }}>
              <div className={styles.sectionEmptyIcon}>
                <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-quaternary, #d0d7de)" strokeWidth="1.2" strokeLinecap="round">
                  <ellipse cx="12" cy="5" rx="9" ry="3" />
                  <path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3" />
                  <path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5" />
                </svg>
              </div>
              <div style={{ fontSize: 15, fontWeight: 500, color: 'var(--ws-text, #24292f)', marginBottom: 4 }}>
                {debouncedSearch ? `No matches for "${debouncedSearch}"` : `No ${objectTypeName.toLowerCase()} objects yet`}
              </div>
              <div style={{ maxWidth: 360, lineHeight: 1.5, color: 'var(--ws-text-tertiary, #8b949e)' }}>
                {debouncedSearch
                  ? 'Try fewer or different keywords.'
                  : <>Link a dataset in the <strong>Datasources</strong> section to automatically create objects from its rows.</>}
              </div>
            </div>
          ) : (
            <>
              {/* Horizontal scrollbar is always visible at the bottom of
                  this wrapper, right above the pagination row.  The
                  `.objectsTable` CSS uses `min-width: max-content` so
                  many-column OTs actually overflow. */}
              <div style={{ flex: 1, overflowX: 'scroll', overflowY: 'auto', minHeight: 0 }}>
                <table className={styles.objectsTable}>
                  <thead>
                    <tr>
                      <th>{titleProp?.display_name || 'Name'}</th>
                      {displayProps.map(p => <th key={p.id}>{p.display_name}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {objects.map(obj => {
                      // Render the title cell from properties[title_column] when
                      // available — falling back to `obj.name` shows the raw DB
                      // name field which may be a UUID/primary key when the
                      // title wasn't mapped (e.g. a connector action type that
                      // only maps the PK column).
                      const titleFromProps = titleProp
                        ? getPropValue(obj, titleProp.column_name)
                        : null;
                      const titleDisplay = titleFromProps && titleFromProps !== '—'
                        ? titleFromProps
                        : obj.name;
                      return (
                        <tr key={obj.id} onClick={() => onSelectObject?.({ id: obj.id, name: obj.name })} style={{ cursor: 'pointer' }}>
                          <td><span className={styles.objName}>{highlight(titleDisplay)}</span></td>
                          {displayProps.map(p => (
                            <td key={p.id}><span className={styles.objProp}>{getPropValue(obj, p.column_name)}</span></td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className={styles.pagination}>
                <span>{rangeLabel}</span>
                <div className={styles.pageBtns}>
                  <button
                    className={styles.pageBtn}
                    disabled={page === 0 || loading}
                    onClick={() => setPage(p => Math.max(0, p - 1))}
                  >← Prev</button>
                  <button
                    className={styles.pageBtn}
                    disabled={!hasMore || loading}
                    onClick={() => setPage(p => p + 1)}
                  >Next →</button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
