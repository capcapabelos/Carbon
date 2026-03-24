// components/workspace/tabs/modelmanager/objecttype/ObjectTypeDatasources.tsx
'use client';

import React, { useState, useEffect, useCallback } from 'react';
import styles from './objecttype.module.css';
import type { ObjectTypeData } from './ObjectTypeView';
import DatasetPreview from './DatasetPreview';
import FileBrowserModal, { type BrowsedItem } from '../FileBrowserModal';
import { renderDatasetIcon } from '@/lib/icons/dataset';

interface Props {
  objectType: ObjectTypeData;
  userId: string;
  onFieldChanged?: (updates: Record<string, any>) => void;
}

interface DatasourceInfo {
  id: string;
  name: string;
  service: string;
}

export default function ObjectTypeDatasources({ objectType, userId, onFieldChanged }: Props) {
  const [datasources, setDatasources] = useState<DatasourceInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [previewDsId, setPreviewDsId] = useState<string | null>(null);
  const [showBrowser, setShowBrowser] = useState(false);

  useEffect(() => {
    loadDatasources();
  }, [objectType.id, objectType.dataset_id]);

  function loadDatasources() {
    const sources: DatasourceInfo[] = [];
    if (objectType.dataset_id) {
      sources.push({
        id: objectType.dataset_id,
        name: objectType.dataset_name || 'Source dataset',
        service: objectType.source_service || 'unknown',
      });
    }
    setDatasources(sources);
    setLoading(false);
  }

  const handleLinkDataset = useCallback((items: BrowsedItem[]) => {
    if (items.length === 0) { setShowBrowser(false); return; }
    const item = items[0];
    const updates: Record<string, any> = {
      dataset_id: item.sourceId || item.id,
      dataset_name: item.displayName || item.name,
      source_service: item.type === 'dataset' ? 'dataset' : item.type,
    };
    onFieldChanged?.(updates);
    setShowBrowser(false);
  }, [onFieldChanged]);

  const handleUnlink = useCallback(() => {
    onFieldChanged?.({
      dataset_id: null,
      dataset_name: null,
      source_service: null,
    });
    setPreviewDsId(null);
  }, [onFieldChanged]);

  const hasDataset = datasources.length > 0;

  return (
    <div className={styles.section}>
      <div className={styles.sectionHeader}>
        <span className={styles.sectionTitle}>
          Datasources
          <span className={styles.sectionCount}>{datasources.length}</span>
        </span>
        {hasDataset && (
          <div className={styles.sectionActions}>
            <button className={styles.sectionBtn} onClick={() => setShowBrowser(true)}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <polyline points="23 4 23 10 17 10" /><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
              </svg>
              Change
            </button>
          </div>
        )}
      </div>
      <div className={styles.sectionBody}>
        {loading ? (
          <div className={styles.sectionEmpty}>
            <div className={styles.spinner} style={{ width: 18, height: 18, borderWidth: 2 }} />
          </div>
        ) : !hasDataset ? (
          /* ── Empty state: no dataset linked ── */
          <div className={styles.sectionEmpty}>
            <div className={styles.sectionEmptyIcon}>
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-quaternary, #d0d7de)" strokeWidth="1.5" strokeLinecap="round">
                <ellipse cx="12" cy="5" rx="9" ry="3" />
                <path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3" />
                <path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5" />
              </svg>
            </div>
            No datasource linked yet.
            <div style={{ fontSize: 12, marginTop: 4, color: 'var(--ws-text-tertiary, #8b949e)' }}>
              Link a dataset from your project to back this object type.
            </div>
            <button
              className={styles.sectionBtnPrimary}
              style={{ marginTop: 12, padding: '7px 16px', fontSize: 13, borderRadius: 6, border: 'none', cursor: 'pointer', fontFamily: 'inherit', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 6 }}
              onClick={() => setShowBrowser(true)}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                <path d="M12 5v14M5 12h14" />
              </svg>
              Link dataset
            </button>
          </div>
        ) : (
          /* ── Dataset linked ── */
          datasources.map(ds => (
            <React.Fragment key={ds.id}>
              <div
                className={styles.dsItem}
                style={{ cursor: 'pointer' }}
                onClick={() => setPreviewDsId(prev => prev === ds.id ? null : ds.id)}
              >
                <div className={styles.dsIcon}>
                  {renderDatasetIcon(16)}
                </div>
                <div className={styles.dsInfo}>
                  <div className={styles.dsName}>{ds.name}</div>
                  <div className={styles.dsMeta}>{ds.service}</div>
                </div>
                {/* Unlink button */}
                <button
                  className={styles.dsRemoveBtn}
                  title="Unlink dataset"
                  onClick={e => { e.stopPropagation(); handleUnlink(); }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </button>
                {/* Preview label + chevron */}
                <span style={{
                  fontSize: 11, fontWeight: 500,
                  color: previewDsId === ds.id ? '#2d72d2' : 'var(--ws-text-tertiary, #8b949e)',
                  marginLeft: 4,
                }}>
                  Preview
                </span>
                <svg
                  width="14" height="14" viewBox="0 0 24 24" fill="none"
                  stroke="var(--ws-text-tertiary, #8b949e)" strokeWidth="2" strokeLinecap="round"
                  style={{
                    flexShrink: 0, transition: 'transform 0.15s',
                    transform: previewDsId === ds.id ? 'rotate(180deg)' : 'rotate(0deg)',
                  }}
                >
                  <polyline points="6 9 12 15 18 9" />
                </svg>
              </div>

              {/* Inline preview */}
              {previewDsId === ds.id && (
                <div style={{
                  borderTop: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
                  maxHeight: 340, overflow: 'auto',
                  background: 'var(--ws-bg, #fafbfc)',
                }}>
                  <DatasetPreview datasetId={ds.id} />
                </div>
              )}
            </React.Fragment>
          ))
        )}
      </div>

      {/* File browser modal */}
      {showBrowser && (
        <FileBrowserModal
          userId={userId}
          mode="single"
          title="Select a dataset to link"
          confirmLabel="Link dataset"
          selectableTypes={['dataset', 'file']}
          onConfirm={handleLinkDataset}
          onClose={() => setShowBrowser(false)}
        />
      )}
    </div>
  );
}
