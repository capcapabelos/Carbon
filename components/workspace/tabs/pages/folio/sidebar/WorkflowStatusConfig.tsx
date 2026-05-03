'use client';
import React, { useState, useEffect } from 'react';
import { useUser } from '@clerk/nextjs';
import styles from './sidebar.module.css';

export interface WorkflowStatusSettings {
  workflowId: string;
  workflowName: string;
  showLastRun: boolean;
}

interface WorkflowStatusConfigProps {
  settings?: WorkflowStatusSettings;
  onChange: (settings: WorkflowStatusSettings) => void;
}

interface WorkflowOption {
  id: string;
  name: string;
}

export default function WorkflowStatusConfig({ settings, onChange }: WorkflowStatusConfigProps) {
  const { user } = useUser();
  const [workflows, setWorkflows] = useState<WorkflowOption[]>([]);
  const [loading, setLoading] = useState(false);

  const current: WorkflowStatusSettings = {
    workflowId: settings?.workflowId || '',
    workflowName: settings?.workflowName || '',
    showLastRun: settings?.showLastRun !== false,
  };

  const update = (patch: Partial<WorkflowStatusSettings>) => {
    onChange({ ...current, ...patch });
  };

  // Fetch user's workflows
  useEffect(() => {
    if (!user?.id) return;
    setLoading(true);
    fetch('/api/canvas-workflows')
      .then(res => res.json())
      .then(data => {
        const wfs = data.workflows || data || [];
        setWorkflows(
          Array.isArray(wfs)
            ? wfs.map((w: any) => ({ id: w.id, name: w.name || 'Untitled' }))
            : []
        );
      })
      .catch(err => console.error('[WorkflowStatusConfig] Error fetching workflows:', err))
      .finally(() => setLoading(false));
  }, [user?.id]);

  return (
    <div className={styles.configGroup}>
      {/* Workflow Picker */}
      <div className={styles.field}>
        <label className={styles.label}>Workflow</label>
        {loading ? (
          <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary)', padding: '8px 0' }}>Loading workflows…</div>
        ) : (
          <select
            className={styles.select}
            value={current.workflowId}
            onChange={(e) => {
              const wf = workflows.find(w => w.id === e.target.value);
              update({
                workflowId: e.target.value,
                workflowName: wf?.name || '',
              });
            }}
          >
            <option value="">— Select a workflow —</option>
            {workflows.map(wf => (
              <option key={wf.id} value={wf.id}>{wf.name}</option>
            ))}
          </select>
        )}
      </div>

      {/* Show Last Run Details */}
      <div className={styles.field}>
        <label className={styles.label} style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={current.showLastRun}
            onChange={(e) => update({ showLastRun: e.target.checked })}
            style={{ accentColor: 'var(--ws-primary, #2d72d2)' }}
          />
          Show run details
        </label>
        <span style={{ fontSize: 11, color: 'var(--ws-text-quaternary)', marginTop: 2, display: 'block' }}>
          Display last run time, total runs, and status stats
        </span>
      </div>
    </div>
  );
}
