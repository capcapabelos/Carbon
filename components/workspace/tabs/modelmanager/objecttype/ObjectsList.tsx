// components/workspace/tabs/modelmanager/objecttype/ObjectsList.tsx
'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import styles from './objecttype.module.css';
import type { PropertyData, ObjectData } from './ObjectTypeView';
import ExtractObjectsWizard from './ExtractObjectsWizard';
import ObjectDetail from './ObjectDetail';

interface Props {
  objectTypeId: string;
  objectTypeName: string;
  objectTypeColor?: string;
  properties: PropertyData[];
  userId: string;
  onCountChange?: (count: number) => void;
  onExtractComplete?: () => void;
}

const PAGE_SIZE = 50;

// Foundry sparkle icon
const SparkleIcon = ({ size = 14 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <path d="M12 3v2M12 19v2M4.93 4.93l1.41 1.41M16.24 16.24l1.41 1.41M3 12h2M19 12h2M4.93 19.07l1.41-1.41M16.24 7.76l1.41-1.41" />
    <circle cx="12" cy="12" r="4" />
  </svg>
);

export default function ObjectsList({
  objectTypeId,
  objectTypeName,
  objectTypeColor,
  properties,
  userId,
  onCountChange,
  onExtractComplete,
}: Props) {
  const [objects, setObjects] = useState<ObjectData[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const searchTimer = useRef<NodeJS.Timeout | null>(null);

  const [showWizard, setShowWizard] = useState(false);
  const [selectedObject, setSelectedObject] = useState<ObjectData | null>(null);

  const titleProp = properties.find(p => p.role === 'title');
  const displayProps = properties
    .filter(p => p.role !== 'primary' && p.role !== 'title' && p.enabled)
    .slice(0, 3);

  const loadObjects = useCallback(async (pageNum: number, searchTerm: string) => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        objectTypeId, userId,
        page: String(pageNum),
        limit: String(PAGE_SIZE),
      });
      if (searchTerm.trim()) params.set('search', searchTerm.trim());

      const res = await fetch(`/api/model/objects?${params}`);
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

  const handleExtractionDone = () => {
    setShowWizard(false);
    setPage(1);
    loadObjects(1, search);
    onExtractComplete?.();
  };

  const handleManualCreate = async () => {
    const name = window.prompt(`New ${objectTypeName} name:`);
    if (!name?.trim()) return;
    try {
      await fetch('/api/model/objects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ objectTypeId, userId, name: name.trim(), properties: {} }),
      });
      loadObjects(page, search);
    } catch (err) {
      console.error('[ObjectsList] Manual create error:', err);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await fetch('/api/model/objects', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, userId }),
      });
      setSelectedObject(null);
      loadObjects(page, search);
    } catch (err) {
      console.error('[ObjectsList] Delete error:', err);
    }
  };

  const totalPages = Math.ceil(total / PAGE_SIZE);

  const confBadge = (confidence: number) => {
    const dotClass = confidence >= 0.8 ? styles.confHigh : confidence >= 0.5 ? styles.confMed : styles.confLow;
    return (
      <span className={styles.objConfidence}>
        <span className={`${styles.objConfDot} ${dotClass}`} />
        {Math.round(confidence * 100)}%
      </span>
    );
  };

  const getPropValue = (obj: ObjectData, columnName: string): string => {
    const val = obj.properties?.[columnName];
    if (val == null) return '—';
    if (typeof val === 'object') return JSON.stringify(val);
    return String(val);
  };

  return (
    <>
      <div className={styles.section}>
        {/* Header */}
        <div className={styles.sectionHeader}>
          <span className={styles.sectionTitle}>
            {objectTypeName} objects
            <span className={styles.sectionCount}>{total}</span>
          </span>
          <div className={styles.sectionActions}>
            <button className={styles.sectionBtn} onClick={handleManualCreate}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
              </svg>
              New
            </button>
            <button
              className={`${styles.sectionBtn} ${styles.sectionBtnPrimary}`}
              onClick={() => setShowWizard(true)}
            >
              <SparkleIcon size={12} />
              Extract from AI
            </button>
          </div>
        </div>

        {/* Search toolbar */}
        <div className={styles.objectsToolbar}>
          <div className={styles.searchWrap}>
            <svg className={styles.searchIcon} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              className={styles.searchInput}
              placeholder={`Search ${objectTypeName.toLowerCase()}s…`}
              value={search}
              onChange={e => handleSearch(e.target.value)}
            />
          </div>
          <span style={{ fontSize: 12, color: '#8b949e', whiteSpace: 'nowrap' }}>
            {total} result{total !== 1 ? 's' : ''}
          </span>
        </div>

        {/* Content */}
        <div className={styles.sectionBody}>
          {loading && objects.length === 0 ? (
            <div className={styles.sectionEmpty}>
              <div className={styles.spinner} style={{ width: 22, height: 22, borderWidth: 2 }} />
              <span style={{ marginTop: 8 }}>Loading objects…</span>
            </div>
          ) : error ? (
            <div className={styles.sectionEmpty} style={{ color: '#cf222e' }}>
              {error}
              <button className={styles.retryBtn} style={{ marginTop: 8 }} onClick={() => loadObjects(page, search)}>
                Retry
              </button>
            </div>
          ) : objects.length === 0 ? (
            /* ── Empty state — fully centered ── */
            <div className={styles.sectionEmpty} style={{ padding: '56px 24px' }}>
              <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="#d0d7de" strokeWidth="1" strokeLinecap="round" style={{ marginBottom: 12 }}>
                <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
                <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
                <line x1="12" y1="22.08" x2="12" y2="12" />
              </svg>
              <div style={{ fontSize: 15, fontWeight: 600, color: '#24292f', marginBottom: 6 }}>
                No {objectTypeName.toLowerCase()} objects yet
              </div>
              <div style={{ maxWidth: 360, lineHeight: 1.5, marginBottom: 20 }}>
                Create objects manually or extract them from your data using AI.
              </div>
              <button
                className={`${styles.sectionBtn} ${styles.sectionBtnPrimary}`}
                style={{ padding: '10px 24px', fontSize: 13 }}
                onClick={() => setShowWizard(true)}
              >
                <SparkleIcon size={14} />
                Extract from AI
              </button>
            </div>
          ) : (
            <>
              <div style={{ overflowX: 'auto' }}>
                <table className={styles.objectsTable}>
                  <thead>
                    <tr>
                      <th>{titleProp?.display_name || 'Name'}</th>
                      {displayProps.map(p => <th key={p.id}>{p.display_name}</th>)}
                      <th>Confidence</th>
                      <th>Source</th>
                    </tr>
                  </thead>
                  <tbody>
                    {objects.map(obj => (
                      <tr key={obj.id} onClick={() => setSelectedObject(obj)}>
                        <td><span className={styles.objName}>{obj.name}</span></td>
                        {displayProps.map(p => (
                          <td key={p.id}>
                            <span className={styles.objProp}>{getPropValue(obj, p.column_name)}</span>
                          </td>
                        ))}
                        <td>{confBadge(obj.confidence)}</td>
                        <td><span className={styles.objCreatedBy}>{obj.created_by}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {totalPages > 1 && (
                <div className={styles.pagination}>
                  <span>Page {page} of {totalPages} ({total} total)</span>
                  <div className={styles.pageBtns}>
                    <button className={styles.pageBtn} disabled={page <= 1} onClick={() => setPage(p => Math.max(1, p - 1))}>
                      ← Prev
                    </button>
                    <button className={styles.pageBtn} disabled={page >= totalPages} onClick={() => setPage(p => p + 1)}>
                      Next →
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {showWizard && (
        <ExtractObjectsWizard
          objectTypeId={objectTypeId}
          objectTypeName={objectTypeName}
          userId={userId}
          onClose={() => setShowWizard(false)}
          onComplete={handleExtractionDone}
        />
      )}

      {selectedObject && (
        <ObjectDetail
          object={selectedObject}
          objectTypeName={objectTypeName}
          objectTypeColor={objectTypeColor || '#2d72d2'}
          properties={properties}
          userId={userId}
          onClose={() => setSelectedObject(null)}
          onDelete={handleDelete}
        />
      )}
    </>
  );
}