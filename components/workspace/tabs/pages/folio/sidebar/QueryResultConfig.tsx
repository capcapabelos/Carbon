'use client';
import React, { useState, useEffect } from 'react';
import { useUser } from '@clerk/nextjs';
import styles from './sidebar.module.css';

export interface QueryResultSettings {
  datasetId: string;
  datasetName: string;
  maxRows: number;
  autoRefresh: boolean;
  lastRefreshed: string;
}

interface QueryResultConfigProps {
  settings?: QueryResultSettings;
  onChange: (settings: QueryResultSettings) => void;
}

interface DatasetOption {
  id: string;
  name: string;
}

export default function QueryResultConfig({ settings, onChange }: QueryResultConfigProps) {
  const { user } = useUser();
  const [datasets, setDatasets] = useState<DatasetOption[]>([]);
  const [loading, setLoading] = useState(false);

  const current: QueryResultSettings = {
    datasetId: settings?.datasetId || '',
    datasetName: settings?.datasetName || '',
    maxRows: settings?.maxRows || 10,
    autoRefresh: settings?.autoRefresh || false,
    lastRefreshed: settings?.lastRefreshed || '',
  };

  const update = (patch: Partial<QueryResultSettings>) => {
    onChange({ ...current, ...patch });
  };

  // Fetch user's datasets
  useEffect(() => {
    if (!user?.id) return;
    setLoading(true);
    fetch(`/api/omni-search?userId=${user.id}&q=.&limit=20`)
      .then(res => res.json())
      .then(data => {
        const files = (data.files || []).filter((f: any) => f.type === 'dataset');
        setDatasets(files.map((f: any) => ({ id: f.id, name: f.name })));
      })
      .catch(err => console.error('[QueryResultConfig] Error fetching datasets:', err))
      .finally(() => setLoading(false));
  }, [user?.id]);

  return (
    <div className={styles.configGroup}>
      {/* Dataset Picker */}
      <div className={styles.field}>
        <label className={styles.label}>Dataset</label>
        {loading ? (
          <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary)', padding: '8px 0' }}>Loading datasets…</div>
        ) : (
          <select
            className={styles.select}
            value={current.datasetId}
            onChange={(e) => {
              const ds = datasets.find(d => d.id === e.target.value);
              update({
                datasetId: e.target.value,
                datasetName: ds?.name || '',
              });
            }}
          >
            <option value="">— Select a dataset —</option>
            {datasets.map(ds => (
              <option key={ds.id} value={ds.id}>{ds.name}</option>
            ))}
          </select>
        )}
      </div>

      {/* Max Rows */}
      <div className={styles.field}>
        <label className={styles.label}>Max Rows</label>
        <select
          className={styles.select}
          value={current.maxRows}
          onChange={(e) => update({ maxRows: parseInt(e.target.value, 10) })}
        >
          <option value={5}>5 rows</option>
          <option value={10}>10 rows</option>
          <option value={25}>25 rows</option>
          <option value={50}>50 rows</option>
        </select>
      </div>

      {/* Auto-Refresh */}
      <div className={styles.field}>
        <label className={styles.label} style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={current.autoRefresh}
            onChange={(e) => update({ autoRefresh: e.target.checked })}
            style={{ accentColor: 'var(--ws-primary, #2d72d2)' }}
          />
          Auto-refresh (every 30s)
        </label>
      </div>

      {/* Last Refreshed */}
      {current.lastRefreshed && (
        <div className={styles.field}>
          <span style={{ fontSize: 11, color: 'var(--ws-text-quaternary)' }}>
            Last refreshed: {new Date(current.lastRefreshed).toLocaleString()}
          </span>
        </div>
      )}
    </div>
  );
}
