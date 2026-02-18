// components/workspace/tabs/modelmanager/objecttype/ObjectTypeDatasources.tsx
'use client';

import React, { useState, useEffect } from 'react';
import styles from './objecttype.module.css';
import type { ObjectTypeData } from './ObjectTypeView';

interface Props {
  objectType: ObjectTypeData;
  userId: string;
}

interface DatasourceInfo {
  id: string;
  name: string;
  service: string;
  rowCount: number;
}

// ── SVG service icons ──
function ServiceIcon({ service }: { service: string }) {
  const s = (service || '').toLowerCase();
  if (s === 'drive' || s === 'google_drive')
    return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#4285F4" strokeWidth="1.8"><path d="M12 2L2 19.5h7.5L12 14l2.5 5.5H22L12 2z" /></svg>;
  if (s === 'gmail')
    return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#EA4335" strokeWidth="1.8" strokeLinecap="round"><rect x="2" y="4" width="20" height="16" rx="2" /><path d="M22 4L12 13 2 4" /></svg>;
  if (s === 'notion')
    return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#191919" strokeWidth="1.8" strokeLinecap="round"><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M8 7h8M8 11h6M8 15h4" /></svg>;
  if (s === 'slack')
    return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#E01E5A" strokeWidth="1.8" strokeLinecap="round"><rect x="3" y="3" width="18" height="18" rx="3" /><path d="M9 3v18M3 9h18" /></svg>;
  if (s === 'shopify')
    return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#96BF48" strokeWidth="1.8" strokeLinecap="round"><path d="M15 4l-1 5h3l-5 11 1-6H10l5-10z" /></svg>;
  if (s === 'excel' || s === 'csv')
    return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#217346" strokeWidth="1.8" strokeLinecap="round"><rect x="2" y="3" width="20" height="18" rx="2" /><path d="M2 9h20M2 15h20M9 3v18" /></svg>;
  // Default database
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#57606a" strokeWidth="1.8" strokeLinecap="round"><ellipse cx="12" cy="5" rx="9" ry="3" /><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3" /><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5" /></svg>;
}

export default function ObjectTypeDatasources({ objectType, userId }: Props) {
  const [datasources, setDatasources] = useState<DatasourceInfo[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadDatasources();
  }, [objectType.id]);

  async function loadDatasources() {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/model/objects?objectTypeId=${objectType.id}&userId=${userId}&limit=1`
      );
      if (!res.ok) return;
      const data = await res.json();

      const dsIdSet = new Set<string>();
      for (const obj of data.objects || []) {
        for (const dsId of obj.source_dataset_ids || []) {
          dsIdSet.add(dsId);
        }
      }
      if (objectType.dataset_id) dsIdSet.add(objectType.dataset_id);

      const sources: DatasourceInfo[] = [];
      if (objectType.dataset_id) {
        sources.push({
          id: objectType.dataset_id,
          name: objectType.dataset_name || 'Source dataset',
          service: objectType.source_service || 'unknown',
          rowCount: 0,
        });
      }
      setDatasources(sources);
    } catch (err) {
      console.error('[Datasources] Error:', err);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className={styles.section}>
      <div className={styles.sectionHeader}>
        <span className={styles.sectionTitle}>
          Datasources
          <span className={styles.sectionCount}>{datasources.length}</span>
        </span>
      </div>
      <div className={styles.sectionBody}>
        {loading ? (
          <div className={styles.sectionEmpty}>
            <div className={styles.spinner} style={{ width: 18, height: 18, borderWidth: 2 }} />
          </div>
        ) : datasources.length === 0 ? (
          <div className={styles.sectionEmpty}>
            <div className={styles.sectionEmptyIcon}>
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#d0d7de" strokeWidth="1.5" strokeLinecap="round">
                <ellipse cx="12" cy="5" rx="9" ry="3" />
                <path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3" />
                <path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5" />
              </svg>
            </div>
            No datasources linked yet.
            <div style={{ fontSize: 12, marginTop: 4, color: '#8b949e' }}>
              Extract objects from the Objects tab to link datasources.
            </div>
          </div>
        ) : (
          datasources.map(ds => (
            <div key={ds.id} className={styles.dsItem}>
              <div className={styles.dsIcon}>
                <ServiceIcon service={ds.service} />
              </div>
              <div className={styles.dsInfo}>
                <div className={styles.dsName}>{ds.name}</div>
                <div className={styles.dsMeta}>
                  {ds.service}{ds.rowCount > 0 ? ` · ${ds.rowCount} rows` : ''}
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}