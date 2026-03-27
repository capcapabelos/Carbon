// components/sources/explore/BuildView.tsx
// Builds tab — shows build progress, Gantt-style bar, and dataset status table
// Palantir Foundry style
// v2.0: Added "Open →" button per dataset that navigates to DatasetDetailView

'use client';

import React from 'react';
import styles from '@/app/dashboard/integraciones/integrations.module.css';
import type { SyncItem } from './EditSyncsTab';

export interface BuildInfo {
  id: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  startedAt: string;
  endedAt: string | null;
  duration: string;
  datasets: SyncItem[];
}

interface BuildViewProps {
  build: BuildInfo | null;
  onRebuild?: () => void;
  /** Called when user clicks "Open →" on a dataset row */
  onOpenDataset?: (datasetName: string, datasetId?: string) => void;
}

const STATUS_COLORS: Record<string, string> = {
  queued: '#a7b6c2',
  waiting: '#2d72d2',
  running: '#2d72d2',
  succeeded: '#238551',
  failed: '#cd4246',
  cancelled: '#8a9ba8',
};

export default function BuildView({ build, onRebuild, onOpenDataset }: BuildViewProps) {
  if (!build) {
    return (
      <div className={styles.buildEmpty}>
        <div className={styles.buildEmptyIcon}>
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1">
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <line x1="3" y1="9" x2="21" y2="9" />
            <line x1="9" y1="3" x2="9" y2="21" />
          </svg>
        </div>
        <h3>No hay builds</h3>
        <p>Crea un sync y ejecútalo para ver el progreso aquí.</p>
      </div>
    );
  }

  const isRunning = build.status === 'running' || build.status === 'queued';
  const statusColor = STATUS_COLORS[build.status] || '#8a9ba8';

  return (
    <div className={styles.buildLayout}>
      {/* ── Left: Build info ── */}
      <aside className={styles.buildInfoPanel}>
        <h4 className={styles.buildInfoTitle}>Build info</h4>
        <div className={styles.buildInfoGrid}>
          <span className={styles.buildInfoLabel}>Status</span>
          <span className={styles.buildInfoValue}>
            <span className={styles.buildStatusDot} style={{ background: statusColor }} />
            {build.status.charAt(0).toUpperCase() + build.status.slice(1)}
          </span>

          <span className={styles.buildInfoLabel}>Duration</span>
          <span className={styles.buildInfoValue}>{build.duration || '—'}</span>

          <span className={styles.buildInfoLabel}>Started</span>
          <span className={styles.buildInfoValue}>{build.startedAt}</span>

          <span className={styles.buildInfoLabel}>Ended</span>
          <span className={styles.buildInfoValue}>{build.endedAt || '—'}</span>

          <span className={styles.buildInfoLabel}>Progress</span>
          <span className={styles.buildInfoValue}>
            {build.datasets.filter(d => d.status === 'succeeded').length} of {build.datasets.length} jobs succeeded
          </span>

          <span className={styles.buildInfoLabel}>Build ID</span>
          <span className={styles.buildInfoValue} style={{ fontFamily: 'monospace', fontSize: 11 }}>
            {build.id}
          </span>
        </div>
      </aside>

      {/* ── Right: Build progress ── */}
      <main className={styles.buildMain}>
        <div className={styles.buildProgressHeader}>
          <h4>Build progress</h4>
          {onRebuild && (
            <button className={styles.buildRebuildBtn} onClick={onRebuild}>
              Rebuild ▾
            </button>
          )}
        </div>

        {/* Status legend */}
        <div className={styles.buildLegend}>
          {['Queued', 'Waiting', 'Running', 'Succeeded', 'Failed', 'Cancelled'].map(s => (
            <span key={s} className={styles.buildLegendItem}>
              <span
                className={styles.buildLegendDot}
                style={{ background: STATUS_COLORS[s.toLowerCase()] }}
              />
              {s}
            </span>
          ))}
        </div>

        {/* Gantt bar */}
        <div className={styles.buildGantt}>
          {build.datasets.map(ds => (
            <div key={ds.id} className={styles.buildGanttRow}>
              <span className={styles.buildGanttLabel}>{ds.name}</span>
              <div className={styles.buildGanttBarTrack}>
                <div
                  className={styles.buildGanttBar}
                  style={{
                    background: STATUS_COLORS[ds.status] || '#8a9ba8',
                    width: ds.status === 'succeeded' ? '100%'
                      : ds.status === 'running' ? '60%'
                      : ds.status === 'failed' ? '45%'
                      : '0%',
                    transition: 'width 1s ease',
                  }}
                />
              </div>
            </div>
          ))}
        </div>

        {/* Datasets table */}
        <div className={styles.buildDatasetsTable}>
          <div className={styles.buildDatasetsHead}>
            <span>Datasets</span>
            <span>Start time</span>
            <span>Duration</span>
            <span>Status</span>
            <span>Actions</span>
          </div>
          {build.datasets.map(ds => (
            <div key={ds.id} className={styles.buildDatasetsRow}>
              <div className={styles.buildDatasetName}>
                <span className={styles.buildDatasetNameText}>{ds.name}</span>
                <span className={styles.buildDatasetPath}>{ds.path}</span>
              </div>
              <span>{build.startedAt}</span>
              <span>{build.duration}</span>
              <span className={styles.buildDatasetStatus}>
                <span className={styles.buildStatusDot} style={{ background: STATUS_COLORS[ds.status] }} />
                {ds.status.charAt(0).toUpperCase() + ds.status.slice(1)}
              </span>
              <span className={styles.buildDatasetActions}>
                {ds.status === 'succeeded' && onOpenDataset ? (
                  <button
                    title="Open dataset"
                    onClick={() => onOpenDataset(ds.name)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      width: 28,
                      height: 28,
                      borderRadius: 3,
                      border: '1px solid #d3d8de',
                      background: '#fff',
                      color: '#5c7080',
                      cursor: 'pointer',
                      transition: 'all 0.15s',
                      flexShrink: 0,
                      padding: 0,
                    }}
                    onMouseEnter={e => {
                      e.currentTarget.style.background = '#2d72d2';
                      e.currentTarget.style.color = '#fff';
                      e.currentTarget.style.borderColor = '#2d72d2';
                    }}
                    onMouseLeave={e => {
                      e.currentTarget.style.background = '#fff';
                      e.currentTarget.style.color = '#5c7080';
                      e.currentTarget.style.borderColor = '#d3d8de';
                    }}
                  >
                    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M3 8h10M9 4l4 4-4 4" />
                    </svg>
                  </button>
                ) : (
                  <>
                    <button className={styles.buildActionBtn} title="Compare">⊞</button>
                    <button className={styles.buildActionBtn} title="Telemetry">◎</button>
                  </>
                )}
              </span>
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}
