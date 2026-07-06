'use client';
import React, { useState } from 'react';
import WarehousePickerModal, {
  type WarehousePick,
} from '@/components/workspace/shared/WarehousePickerModal';
import styles from './sidebar.module.css';

export interface QueryResultSettings {
  /** datasets.id — the Warehouse facade key the block reads by. */
  datasetId: string;
  /** Qualified `catalog.schema.table` for display (falls back to name). */
  datasetName: string;
  maxRows: number;
  autoRefresh: boolean;
  lastRefreshed: string;
}

interface QueryResultConfigProps {
  settings?: QueryResultSettings;
  onChange: (settings: QueryResultSettings) => void;
}

export default function QueryResultConfig({ settings, onChange }: QueryResultConfigProps) {
  const [pickerOpen, setPickerOpen] = useState(false);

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

  // Warehouse pick → store the real datasets.id (facade key) + the qualified
  // `catalog.schema.table` for display. Replaces the legacy omni-search picker
  // which addressed by project_files.id (Files-plane).
  const handlePick = (picks: WarehousePick[]) => {
    const p = picks[0];
    if (p) update({ datasetId: p.datasetId, datasetName: p.qualifiedName || p.displayName });
    setPickerOpen(false);
  };

  return (
    <div className={styles.configGroup}>
      {/* Dataset Picker — Warehouse (catalog.schema.table → datasetId) */}
      <div className={styles.field}>
        <label className={styles.label}>Dataset</label>
        <button
          type="button"
          className={styles.select}
          style={{ textAlign: 'left', cursor: 'pointer', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
          onClick={() => setPickerOpen(true)}
          title={current.datasetName || 'Select a dataset from the Data lake'}
        >
          {current.datasetId
            ? current.datasetName || 'Dataset'
            : 'Select dataset from the Data lake'}
        </button>
      </div>

      {pickerOpen && (
        <WarehousePickerModal
          mode="single"
          title="Select a dataset for this block"
          selectableTypes={['dataset']}
          onConfirm={handlePick}
          onClose={() => setPickerOpen(false)}
        />
      )}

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
