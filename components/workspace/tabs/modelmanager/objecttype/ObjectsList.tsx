// components/workspace/tabs/modelmanager/objecttype/ObjectsList.tsx — v2
// 
// Changes:
//   - "New" button replaced with "New object" → opens NewObjectWizard
//     (mini Foundry-style dataset browser + primary key selection)
//   - Removed window.prompt for manual create
//   - "Extract from AI" button unchanged
'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import styles from './objecttype.module.css';
import type { PropertyData, ObjectData } from './ObjectTypeView';
import ExtractObjectsWizard from './ExtractObjectsWizard';
import NewObjectWizard from '@/components/workspace/tabs/modelmanager/objects/newobject/NewObjectWizard';
import MaterializePendingModal from '@/components/workspace/tabs/modelmanager/objects/newobject/pending/MaterializePendingModal';
import type { MaterializeData } from '@/components/workspace/tabs/modelmanager/objects/newobject/pending/MaterializePendingModal';

interface Props {
  objectTypeId: string;
  objectTypeName: string;
  objectTypeColor?: string;
  properties: PropertyData[];
  userId: string;
  onCountChange?: (count: number) => void;
  onExtractComplete?: () => void;
  onSelectObject?: (obj: { id: string; name: string }) => void;
  /** Passed from ModelTab when navigating via deepState from GraphEditor "Materialize" */
  materializeData?: MaterializeData | null;
  onMaterializeHandled?: () => void;
}

const PAGE_SIZE = 50;

export default function ObjectsList({
  objectTypeId,
  objectTypeName,
  objectTypeColor,
  properties,
  userId,
  onCountChange,
  onExtractComplete,
  onSelectObject,
  materializeData,
  onMaterializeHandled,
}: Props) {
  const [objects, setObjects] = useState<ObjectData[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const searchTimer = useRef<NodeJS.Timeout | null>(null);

  // Wizard states
  const [showExtractWizard, setShowExtractWizard] = useState(false);
  const [showNewObjectWizard, setShowNewObjectWizard] = useState(false);
  const [showMaterializeModal, setShowMaterializeModal] = useState(false);

  // ── Auto-open materialize modal when deepState arrives ──
  useEffect(() => {
    if (materializeData?.pendingLinkId) {
      setShowMaterializeModal(true);
    }
  }, [materializeData]);

  // ── Visible columns: title + up to 3 more ──
  const titleProp = properties.find(p => p.role === 'title');
  const displayProps = properties
    .filter(p => p.role !== 'primary' && p.role !== 'title' && p.enabled)
    .slice(0, 3);

  // ── Fetch objects ──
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

  useEffect(() => {
    loadObjects(page, search);
  }, [page, loadObjects]);

  // ── Debounced search ──
  const handleSearch = (value: string) => {
    setSearch(value);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => {
      setPage(1);
      loadObjects(1, value);
    }, 300);
  };

  // ── After extraction completes ──
  const handleExtractionDone = () => {
    setShowExtractWizard(false);
    setPage(1);
    loadObjects(1, search);
    onExtractComplete?.();
  };

  // ── After manual object creation ──
  const handleNewObjectDone = () => {
    setShowNewObjectWizard(false);
    setPage(1);
    loadObjects(1, search);
  };

  // ── After materializing a pending link ──
  const handleMaterializeDone = () => {
    setShowMaterializeModal(false);
    setPage(1);
    loadObjects(1, search);
    onMaterializeHandled?.();
  };

  // ── Delete handler ──
  const handleDelete = async (id: string) => {
    try {
      await fetch('/api/model/objects', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, userId }),
      });
      loadObjects(page, search);
    } catch (err) {
      console.error('[ObjectsList] Delete error:', err);
    }
  };

  // ── Pagination ──
  const totalPages = Math.ceil(total / PAGE_SIZE);

  // ── Helpers ──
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
            <button className={styles.sectionBtn} onClick={() => setShowNewObjectWizard(true)}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
              </svg>
              New object
            </button>
            <button
              className={`${styles.sectionBtn} ${styles.sectionBtnPrimary}`}
              onClick={() => setShowExtractWizard(true)}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M12 2l1.09 3.41L16 4l-1.41 2.91L18 8l-3.41 1.09L16 12l-2.91-1.41L12 14l-1.09-3.41L8 12l1.41-2.91L6 8l3.41-1.09L8 4l2.91 1.41z" />
              </svg>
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
            <div className={styles.sectionEmpty} style={{ padding: '48px 16px' }}>
              <div className={styles.sectionEmptyIcon}>
                <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#d0d7de" strokeWidth="1.2" strokeLinecap="round">
                  <rect x="3" y="3" width="18" height="18" rx="3" />
                  <path d="M9 3v18M3 9h18" />
                </svg>
              </div>
              <div style={{ fontSize: 15, fontWeight: 500, color: '#24292f', marginBottom: 4 }}>
                No {objectTypeName.toLowerCase()} objects yet
              </div>
              <div style={{ maxWidth: 340, lineHeight: 1.5 }}>
                Create objects manually from a dataset or extract them from your data using AI.
              </div>
              <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
                <button
                  className={styles.sectionBtn}
                  style={{ padding: '8px 16px', fontSize: 13 }}
                  onClick={() => setShowNewObjectWizard(true)}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
                  </svg>
                  New object
                </button>
                <button
                  className={`${styles.sectionBtn} ${styles.sectionBtnPrimary}`}
                  style={{ padding: '8px 20px', fontSize: 13 }}
                  onClick={() => setShowExtractWizard(true)}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <path d="M12 2l1.09 3.41L16 4l-1.41 2.91L18 8l-3.41 1.09L16 12l-2.91-1.41L12 14l-1.09-3.41L8 12l1.41-2.91L6 8l3.41-1.09L8 4l2.91 1.41z" />
                  </svg>
                  Extract from AI
                </button>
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
                      <th>Confidence</th>
                      <th>Source</th>
                    </tr>
                  </thead>
                  <tbody>
                    {objects.map(obj => (
                      <tr key={obj.id} onClick={() => onSelectObject?.({ id: obj.id, name: obj.name })} style={{ cursor: 'pointer' }}>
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

      {/* Extract Objects Wizard Modal */}
      {showExtractWizard && (
        <ExtractObjectsWizard
          objectTypeId={objectTypeId}
          objectTypeName={objectTypeName}
          userId={userId}
          onClose={() => setShowExtractWizard(false)}
          onComplete={handleExtractionDone}
        />
      )}

      {/* New Object Wizard Modal */}
      {showNewObjectWizard && (
        <NewObjectWizard
          objectTypeId={objectTypeId}
          objectTypeName={objectTypeName}
          objectTypeColor={objectTypeColor}
          userId={userId}
          onClose={() => setShowNewObjectWizard(false)}
          onComplete={handleNewObjectDone}
        />
      )}

      {/* Materialize Pending Link Modal */}
      {showMaterializeModal && materializeData && (
        <MaterializePendingModal
          data={materializeData}
          objectTypeId={objectTypeId}
          objectTypeName={objectTypeName}
          objectTypeColor={objectTypeColor}
          properties={properties.map(p => ({
            column_name: p.column_name,
            display_name: p.display_name,
            data_type: p.data_type,
            role: p.role || undefined,
          }))}
          userId={userId}
          onClose={() => { setShowMaterializeModal(false); onMaterializeHandled?.(); }}
          onComplete={handleMaterializeDone}
        />
      )}
    </>
  );
}