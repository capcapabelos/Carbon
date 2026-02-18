// components/workspace/tabs/modelmanager/objecttype/SelectSourcesStep.tsx
'use client';

import React, { useState, useEffect } from 'react';
import styles from './objecttype.module.css';

interface DatasetOption {
  id: string;
  name: string;
  service: string;
  rowCount?: number;
}

interface Props {
  userId: string;
  selectedIds: string[];
  onSelectionChange: (ids: string[]) => void;
}

const SERVICE_ICONS: Record<string, string> = {
  drive: '📄',
  gmail: '✉️',
  notion: '📝',
  slack: '💬',
  shopify: '🛒',
  excel: '📊',
  csv: '📋',
  upload: '📎',
  mysql: '🐬',
  postgres: '🐘',
  oracle: '🔴',
};

export default function SelectSourcesStep({ userId, selectedIds, onSelectionChange }: Props) {
  const [datasets, setDatasets] = useState<DatasetOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');

  useEffect(() => {
    loadDatasets();
  }, [userId]);

  async function loadDatasets() {
    setLoading(true);
    try {
      // Fetch user's datasets — adjust endpoint as needed for your schema route
      const res = await fetch(`/api/model/schema?userId=${userId}`);
      if (!res.ok) throw new Error('Failed to load datasets');
      const data = await res.json();

      const mapped: DatasetOption[] = (data.datasets || data.items || []).map((d: any) => ({
        id: d.id || d.dataset_id,
        name: d.name || d.dataset_name || 'Unnamed',
        service: d.service || d.source_service || 'unknown',
        rowCount: d.row_count || d.rowCount || 0,
      }));

      setDatasets(mapped);
    } catch (err) {
      console.error('[SelectSources] Load error:', err);
    } finally {
      setLoading(false);
    }
  }

  const toggleDataset = (id: string) => {
    if (selectedIds.includes(id)) {
      onSelectionChange(selectedIds.filter(sid => sid !== id));
    } else {
      onSelectionChange([...selectedIds, id]);
    }
  };

  const toggleAll = () => {
    if (selectedIds.length === filtered.length) {
      onSelectionChange([]);
    } else {
      onSelectionChange(filtered.map(d => d.id));
    }
  };

  const filtered = datasets.filter(d =>
    !searchTerm || d.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    d.service.toLowerCase().includes(searchTerm.toLowerCase())
  );

  if (loading) {
    return (
      <div className={styles.srcLoadingRow}>
        <div className={styles.spinner} style={{ width: 18, height: 18, borderWidth: 2 }} />
        Loading datasources…
      </div>
    );
  }

  if (datasets.length === 0) {
    return (
      <div className={styles.srcEmpty}>
        <div style={{ fontSize: 16, fontWeight: 500, color: '#24292f', marginBottom: 8 }}>
          No datasets found
        </div>
        Import or connect a datasource first, then come back to extract objects.
      </div>
    );
  }

  return (
    <div>
      <div style={{ marginBottom: 12, fontSize: 13, color: '#57606a' }}>
        Select the datasources to analyze. The AI will read their content and extract instances.
      </div>

      {/* Search + select all */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 12, alignItems: 'center' }}>
        <div className={styles.searchWrap} style={{ flex: 1 }}>
          <svg className={styles.searchIcon} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <input
            className={styles.searchInput}
            placeholder="Filter datasets…"
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
          />
        </div>
        <button
          className={styles.sectionBtn}
          onClick={toggleAll}
          style={{ whiteSpace: 'nowrap' }}
        >
          {selectedIds.length === filtered.length ? 'Deselect all' : 'Select all'}
        </button>
      </div>

      {/* Dataset list */}
      <div className={styles.srcList}>
        {filtered.map(ds => {
          const isSelected = selectedIds.includes(ds.id);
          return (
            <div
              key={ds.id}
              className={`${styles.srcItem} ${isSelected ? styles.srcItemSelected : ''}`}
              onClick={() => toggleDataset(ds.id)}
            >
              <div className={`${styles.srcCheck} ${isSelected ? styles.srcCheckActive : ''}`}>
                {isSelected && (
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round">
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                )}
              </div>
              <div className={styles.srcIcon}>
                {SERVICE_ICONS[ds.service] || '📊'}
              </div>
              <div className={styles.srcInfo}>
                <div className={styles.srcName}>{ds.name}</div>
                <div className={styles.srcMeta}>
                  {ds.service}{ds.rowCount ? ` · ${ds.rowCount.toLocaleString()} rows` : ''}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {selectedIds.length > 0 && (
        <div style={{ marginTop: 12, fontSize: 12, color: '#0969da', fontWeight: 500 }}>
          {selectedIds.length} dataset{selectedIds.length !== 1 ? 's' : ''} selected
        </div>
      )}
    </div>
  );
}