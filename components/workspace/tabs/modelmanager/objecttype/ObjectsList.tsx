// components/workspace/tabs/modelmanager/objecttype/ObjectsList.tsx — v4
//
// Objects are created automatically by SQL triggers when datasets are linked.
//   - Materialize pending links kept (edge case from graph editor)
'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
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

const PAGE_SIZE = 50;

export default function ObjectsList({
  objectTypeId, objectTypeName, objectTypeColor, properties, userId,
  onCountChange, onExtractComplete, onSelectObject,
}: Props) {
  const [objects, setObjects] = useState<ObjectData[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const searchTimer = useRef<NodeJS.Timeout | null>(null);

  const loadObjects = useCallback(async (p: number = 1, q: string = '') => {
    setLoading(true);
    setError(null);
    try {
      let url = `/api/model/objects?objectTypeId=${objectTypeId}&userId=${userId}&page=${p}&limit=${PAGE_SIZE}`;
      if (q.trim()) url += `&search=${encodeURIComponent(q.trim())}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error('Failed to load objects');
      const data = await res.json();
      setObjects(data.objects || []);
      setTotal(data.total || 0);
      onCountChange?.(data.total || 0);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [objectTypeId, userId, onCountChange]);

  useEffect(() => { loadObjects(page, search); }, [page, loadObjects]);

  const handleSearch = (value: string) => {
    setSearch(value);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => { setPage(1); loadObjects(1, value); }, 300);
  };

  const totalPages = Math.ceil(total / PAGE_SIZE);

  const getPropValue = (obj: ObjectData, columnName: string): string => {
    const val = obj.properties?.[columnName];
    if (val == null) return '—';
    if (typeof val === 'object') return JSON.stringify(val);
    return String(val);
  };

  const titleProp = properties.find(p => p.role === 'title' || p.role === 'both');
  const displayProps = properties
    .filter(p => p.enabled && p.role !== 'primary' && p.role !== 'title' && p.role !== 'both')
    .slice(0, 5);

  return (
    <>
      <div className={styles.section}>
        <div className={styles.sectionHeader}>
          <span className={styles.sectionTitle}>
            {objectTypeName} objects
            <span className={styles.sectionCount}>{total}</span>
          </span>
        </div>

        <div className={styles.objectsToolbar}>
          <div className={styles.searchWrap}>
            <svg className={styles.searchIcon} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              className={styles.searchInput}
              value={search}
              onChange={e => handleSearch(e.target.value)}
              placeholder={`Search ${objectTypeName.toLowerCase()}…`}
            />
          </div>
        </div>

        <div style={{ flex: 1, overflow: 'auto' }}>
          {loading ? (
            <div className={styles.sectionEmpty}>
              <div className={styles.spinner} style={{ width: 22, height: 22, borderWidth: 2 }} />
              <span style={{ marginTop: 8 }}>Loading objects…</span>
            </div>
          ) : error ? (
            <div className={styles.sectionEmpty} style={{ color: '#cf222e' }}>
              {error}
              <button className={styles.retryBtn} style={{ marginTop: 8 }} onClick={() => loadObjects(page, search)}>Retry</button>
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
                No {objectTypeName.toLowerCase()} objects yet
              </div>
              <div style={{ maxWidth: 360, lineHeight: 1.5, color: 'var(--ws-text-tertiary, #8b949e)' }}>
                Link a dataset in the <strong>Datasources</strong> section to automatically create objects from its rows.
              </div>
            </div>
          ) : (
            <>
              <div style={{ overflowX: 'auto' }}>
                <table className={styles.objectsTable}>
                  <thead>
                    <tr>
                      <th>{titleProp?.display_name || 'Name'}</th>
                      {displayProps.map(p => <th key={p.id}>{p.display_name}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {objects.map(obj => (
                      <tr key={obj.id} onClick={() => onSelectObject?.({ id: obj.id, name: obj.name })} style={{ cursor: 'pointer' }}>
                        <td><span className={styles.objName}>{obj.name}</span></td>
                        {displayProps.map(p => (
                          <td key={p.id}><span className={styles.objProp}>{getPropValue(obj, p.column_name)}</span></td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {totalPages > 1 && (
                <div className={styles.pagination}>
                  <span>Page {page} of {totalPages} ({total} total)</span>
                  <div className={styles.pageBtns}>
                    <button className={styles.pageBtn} disabled={page <= 1} onClick={() => setPage(p => Math.max(1, p - 1))}>← Prev</button>
                    <button className={styles.pageBtn} disabled={page >= totalPages} onClick={() => setPage(p => p + 1)}>Next →</button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

    </>
  );
}
