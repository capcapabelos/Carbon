// components/workspace/tabs/modelmanager/objecttype/ObjectTypeDatasources.tsx
'use client';

import React, { useState, useEffect, useCallback } from 'react';
import styles from './objecttype.module.css';
import type { ObjectTypeData, PropertyData } from './ObjectTypeView';
import DatasetPreview from './DatasetPreview';
import FileBrowserModal, { type BrowsedItem } from '../FileBrowserModal';
import MapPrimaryKeyModal from './MapPrimaryKeyModal';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import OrphanIndicator from '@/components/sources/OrphanIndicator';

interface Props {
  objectType: ObjectTypeData;
  properties?: PropertyData[];
  userId: string;
  onDatasetLinked?: () => void;
}

interface LinkedDataset {
  id: string;
  dataset_id: string;
  role: string;
  key_column: string | null;
  dataset_name: string | null;
  source_service: string | null;
  priority: number;
  /**
   * Lifecycle state of the linked `datasets` row, joined in by /api/model.
   * 'orphaned' means the original source was permanently disconnected and
   * the dataset is now read-only — surface a warning indicator next to the
   * row name so the user knows it can no longer be refreshed.
   */
  dataset_status?: string | null;
}

export default function ObjectTypeDatasources({ objectType, properties, userId, onDatasetLinked }: Props) {
  const [datasets, setDatasets] = useState<LinkedDataset[]>([]);
  const [loading, setLoading] = useState(true);
  const [previewDsId, setPreviewDsId] = useState<string | null>(null);
  const [showBrowser, setShowBrowser] = useState(false);

  // State for MapPrimaryKeyModal — shown after selecting a dataset in FileBrowser
  const [pendingDataset, setPendingDataset] = useState<{ id: string; name: string } | null>(null);

  const pkProp = properties?.find(p => p.role === 'primary' || p.role === 'both');
  const hasPK = !!objectType.primary_key_column || !!pkProp;

  const loadDatasets = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/model?objectTypeId=${objectType.id}&userId=${userId}`);
      if (!res.ok) return;
      const data = await res.json();
      setDatasets(data.datasets || []);
    } catch (err) {
      console.error('[Datasources] Error:', err);
    } finally {
      setLoading(false);
    }
  }, [objectType.id, userId]);

  useEffect(() => { loadDatasets(); }, [loadDatasets]);

  // After user picks a dataset from FileBrowser:
  // - If the OT already has datasets + PK → show MapPrimaryKeyModal
  // - Otherwise → link directly
  const handleBrowseSelect = useCallback(async (items: BrowsedItem[]) => {
    if (items.length === 0) { setShowBrowser(false); return; }
    const item = items[0];
    const dsId = item.sourceId || item.id;
    const dsName = item.displayName || item.name;
    setShowBrowser(false);

    // Reject if this dataset is already linked (check both id and sourceId)
    if (datasets.some(d => d.dataset_id === dsId || d.dataset_id === item.id || d.dataset_id === item.sourceId)) return;

    // If OT already has at least one dataset and a PK, prompt for key column mapping
    if (hasPK && datasets.length > 0) {
      setPendingDataset({ id: dsId, name: dsName });
      return;
    }

    // Otherwise link directly (first dataset, no PK to map yet)
    await linkDataset(dsId, dsName, null);
  }, [hasPK, datasets.length]);

  // Core link function
  const linkDataset = useCallback(async (datasetId: string, datasetName: string, keyColumn: string | null) => {
    try {
      const res = await fetch('/api/model', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId, id: objectType.id, resource: 'datasets',
          datasetId,
          keyColumn,
          datasetName,
          sourceService: 'dataset',
        }),
      });
      if (res.ok) {
        const json = await res.json().catch(() => ({}));
        if (json.sync) {
          const s = json.sync;
          console.log(`[Datasources] Sync: ${s.created} created, ${s.updated} updated, ${s.matched} matched, ${s.skipped} skipped`);
        }
        await loadDatasets();
        onDatasetLinked?.();
      }
    } catch (err) {
      console.error('[Datasources] Link error:', err);
    }
  }, [userId, objectType.id, loadDatasets, onDatasetLinked]);

  // MapPrimaryKeyModal confirmed
  const handleKeyColumnConfirmed = useCallback(async (keyColumn: string) => {
    if (!pendingDataset) return;
    await linkDataset(pendingDataset.id, pendingDataset.name, keyColumn);
    setPendingDataset(null);
  }, [pendingDataset, linkDataset]);

  // MapPrimaryKeyModal skipped — cancel, do NOT link without key_column
  const handleKeyColumnSkipped = useCallback(() => {
    setPendingDataset(null);
  }, []);

  const handleUnlink = useCallback(async (datasetId: string) => {
    try {
      await fetch('/api/model', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId, id: objectType.id, resource: 'datasets',
          datasetId, action: 'remove',
        }),
      });
      await loadDatasets();
      onDatasetLinked?.();
    } catch (err) {
      console.error('[Datasources] Unlink error:', err);
    }
  }, [userId, objectType.id, loadDatasets, onDatasetLinked]);

  return (
    <div className={styles.section}>
      <div className={styles.sectionHeader}>
        <span className={styles.sectionTitle}>
          Datasources
          <span className={styles.sectionCount}>{datasets.length}</span>
        </span>
        <div className={styles.sectionActions}>
          <button className={styles.sectionBtn} onClick={() => setShowBrowser(true)}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <path d="M12 5v14M5 12h14" />
            </svg>
            {datasets.length > 0 ? 'Add dataset' : 'Link dataset'}
          </button>
        </div>
      </div>
      <div className={styles.sectionBody}>
        {loading ? (
          <div className={styles.sectionEmpty}>
            <div className={styles.spinner} style={{ width: 18, height: 18, borderWidth: 2 }} />
          </div>
        ) : datasets.length === 0 ? (
          <div className={styles.sectionEmpty}>
            <div className={styles.sectionEmptyIcon}>
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-quaternary, #d0d7de)" strokeWidth="1.5" strokeLinecap="round">
                <ellipse cx="12" cy="5" rx="9" ry="3" />
                <path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3" />
                <path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5" />
              </svg>
            </div>
            No datasources linked yet.
            <div style={{ fontSize: 12, marginTop: 4, color: 'var(--ws-text-tertiary, #8b949e)' }}>
              Link a dataset to back this object type. Each row becomes an object.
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
          datasets.map(ds => (
            <React.Fragment key={ds.id}>
              <div
                className={styles.dsItem}
                style={{ cursor: 'pointer' }}
                onClick={() => setPreviewDsId(prev => prev === ds.dataset_id ? null : ds.dataset_id)}
              >
                <div className={styles.dsIcon}>
                  {renderDatasetIcon(16)}
                </div>
                <div className={styles.dsInfo}>
                  <div className={styles.dsName} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {ds.dataset_name || 'Dataset'}
                    <OrphanIndicator orphaned={ds.dataset_status === 'orphaned'} size={12} />
                  </div>
                  <div className={styles.dsMeta}>
                    {ds.source_service || 'dataset'}
                    {ds.key_column && <> · PK: <span style={{ fontFamily: "'SF Mono','Menlo',monospace", fontSize: 11 }}>{ds.key_column}</span></>}
                  </div>
                </div>
                {/* Preview toggle */}
                <span style={{
                  fontSize: 11, fontWeight: 500, marginLeft: 4,
                  color: previewDsId === ds.dataset_id ? '#2d72d2' : 'var(--ws-text-tertiary, #8b949e)',
                }}>Preview</span>
                <svg
                  width="14" height="14" viewBox="0 0 24 24" fill="none"
                  stroke="var(--ws-text-tertiary, #8b949e)" strokeWidth="2" strokeLinecap="round"
                  style={{ flexShrink: 0, transition: 'transform 0.15s', transform: previewDsId === ds.dataset_id ? 'rotate(180deg)' : 'rotate(0deg)' }}
                >
                  <polyline points="6 9 12 15 18 9" />
                </svg>
              </div>

              {previewDsId === ds.dataset_id && (
                <div style={{
                  borderTop: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
                  maxHeight: 340, overflow: 'auto',
                  background: 'var(--ws-bg, #fafbfc)',
                }}>
                  <DatasetPreview datasetId={ds.dataset_id} />
                </div>
              )}
            </React.Fragment>
          ))
        )}
      </div>

      {showBrowser && (
        <FileBrowserModal
          userId={userId}
          mode="single"
          title="Link a dataset"
          confirmLabel="Link dataset"
          selectableTypes={['dataset', 'file']}
          excludeIds={datasets.map(d => d.dataset_id)}
          onConfirm={handleBrowseSelect}
          onClose={() => setShowBrowser(false)}
        />
      )}

      {pendingDataset && (
        <MapPrimaryKeyModal
          objectTypeId={objectType.id}
          objectTypeName={objectType.name}
          primaryKeyColumn={objectType.primary_key_column || pkProp?.column_name || 'primary_key'}
          primaryKeyType={pkProp?.data_type || 'Text'}
          datasetId={pendingDataset.id}
          datasetName={pendingDataset.name}
          userId={userId}
          onConfirm={handleKeyColumnConfirmed}
          onClose={handleKeyColumnSkipped}
        />
      )}
    </div>
  );
}
