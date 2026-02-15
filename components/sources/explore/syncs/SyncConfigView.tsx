// components/sources/explore/syncs/SyncConfigView.tsx
/**
 * Sync Configuration View — Palantir Foundry style
 *
 * Shown when user clicks "Configure →" from EditSyncsTab.
 * Allows users to control their own sync schedule instead of
 * relying on the automatic polling scheduler.
 *
 * PARADIGM SHIFT:
 *   Before: polling-scheduler auto-enqueued syncs every N minutes
 *   After:  user configures schedule here → saved to user_credentials.metadata.sync_schedule
 *           → polling-scheduler checks sync_schedule.enabled before enqueuing
 *           → workers execute same jobs on user-defined intervals
 *
 * SAVES TO: PUT /api/integrations/sync-config
 *   → user_credentials.metadata.sync_schedule = {
 *       enabled: boolean,
 *       interval_minutes: number,
 *       transaction_type: 'SNAPSHOT' | 'UPDATE' | 'APPEND',
 *       configured_at: ISO string,
 *       configured_by: 'user'
 *     }
 *
 * READS FROM: GET /api/integrations/sync-config?userId=X&credentialId=Y
 *   → Returns current sync_schedule + last_sync_stats from metadata
 */

'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { toast } from 'sonner';
import styles from './syncs.module.css';
import type { SyncItem } from '../EditSyncsTab';

// ============================================================================
// TYPES
// ============================================================================

type TransactionType = 'SNAPSHOT' | 'UPDATE' | 'APPEND';

interface SyncSchedule {
  enabled: boolean;
  interval_minutes: number;
  transaction_type: TransactionType;
  configured_at?: string;
  configured_by?: string;
}

interface SyncStatus {
  last_full_sync?: string;
  last_incremental_sync?: string;
  last_sync_stats?: {
    tables_processed?: number;
    rows_ingested?: number;
    documents_generated?: number;
  };
  adaptive_interval_minutes?: number;
}

interface SyncConfigViewProps {
  syncs: SyncItem[];
  userId: string;
  credentialId: string | null;
  serviceType: string;
  sourceName: string;
  sourcePath: string;
  onBack: () => void;
  onSaved?: () => void;
}

// ============================================================================
// INTERVAL PRESETS
// ============================================================================

const PRESETS = [
  { label: '15m', minutes: 15 },
  { label: '30m', minutes: 30 },
  { label: '1h', minutes: 60 },
  { label: '3h', minutes: 180 },
  { label: '6h', minutes: 360 },
  { label: '12h', minutes: 720 },
  { label: '24h', minutes: 1440 },
];

const TRANSACTION_TYPES: Array<{
  type: TransactionType;
  name: string;
  badge: string;
  desc: string;
}> = [
  {
    type: 'UPDATE',
    name: 'Update (Incremental)',
    badge: 'Recommended',
    desc: 'Only sync changed or new rows since the last sync. Efficient and fast — uses timestamp detection to minimize data transfer.',
  },
  {
    type: 'SNAPSHOT',
    name: 'Snapshot (Full replace)',
    badge: '',
    desc: 'Replace the entire dataset with a fresh copy each sync. Guarantees completeness but uses more resources.',
  },
  {
    type: 'APPEND',
    name: 'Append only',
    badge: '',
    desc: 'Only add new rows. Never update or delete existing data. Useful for event logs and time-series data.',
  },
];

// ============================================================================
// COMPONENT
// ============================================================================

export default function SyncConfigView({
  syncs,
  userId,
  credentialId,
  serviceType,
  sourceName,
  sourcePath,
  onBack,
  onSaved,
}: SyncConfigViewProps) {
  // ── State ──
  const [enabled, setEnabled] = useState(true);
  const [intervalMinutes, setIntervalMinutes] = useState(30);
  const [transactionType, setTransactionType] = useState<TransactionType>('UPDATE');
  const [syncStatus, setSyncStatus] = useState<SyncStatus>({});
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [hasChanges, setHasChanges] = useState(false);

  // ── Load existing config ──
  useEffect(() => {
    if (!credentialId) {
      setIsLoading(false);
      return;
    }

    const loadConfig = async () => {
      try {
        const resp = await fetch(
          `/api/integrations/sync-config?userId=${userId}&credentialId=${credentialId}`
        );
        if (!resp.ok) throw new Error('Failed to load config');
        const data = await resp.json();

        if (data.syncSchedule) {
          setEnabled(data.syncSchedule.enabled ?? true);
          setIntervalMinutes(data.syncSchedule.interval_minutes ?? 30);
          setTransactionType(data.syncSchedule.transaction_type ?? 'UPDATE');
        }
        if (data.syncStatus) {
          setSyncStatus(data.syncStatus);
        }
      } catch (err) {
        console.error('[SyncConfig] Load error:', err);
      } finally {
        setIsLoading(false);
      }
    };

    loadConfig();
  }, [userId, credentialId]);

  // ── Save config ──
  const handleSave = useCallback(async () => {
    if (!credentialId) {
      toast.error('No credential ID available');
      return;
    }

    setIsSaving(true);
    try {
      const resp = await fetch('/api/integrations/sync-config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          credentialId,
          serviceType,
          syncSchedule: {
            enabled,
            interval_minutes: intervalMinutes,
            transaction_type: transactionType,
            configured_at: new Date().toISOString(),
            configured_by: 'user',
          },
        }),
      });

      if (!resp.ok) throw new Error('Failed to save');

      toast.success('Sync configuration saved');
      setHasChanges(false);
      onSaved?.();
    } catch (err) {
      toast.error('Failed to save sync configuration');
      console.error('[SyncConfig] Save error:', err);
    } finally {
      setIsSaving(false);
    }
  }, [userId, credentialId, serviceType, enabled, intervalMinutes, transactionType, onSaved]);

  // ── Trigger manual sync ──
  const handleTriggerSync = useCallback(async () => {
    if (!credentialId) return;

    try {
      const resp = await fetch(`/api/integrations/${serviceType}/tables`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          credentialId,
          selectedTables: syncs.map(s => s.name),
          syncConfig: {},
        }),
      });

      if (!resp.ok) throw new Error('Failed to trigger');
      toast.success('Sync triggered — check Builds tab for progress');
    } catch (err) {
      toast.error('Failed to trigger sync');
    }
  }, [userId, credentialId, serviceType, syncs]);

  // ── Track changes ──
  const updateField = useCallback((setter: Function, value: any) => {
    setter(value);
    setHasChanges(true);
  }, []);

  // ── Helpers ──
  const lastSync = syncStatus.last_incremental_sync || syncStatus.last_full_sync;
  const formatTimeAgo = (iso: string) => {
    const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    return `${Math.floor(hours / 24)}d ago`;
  };

  if (isLoading) {
    return (
      <div className={styles.scContainer}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 60, color: '#5c7080', gap: 10 }}>
          <div style={{ width: 18, height: 18, border: '2px solid #e0e3e8', borderTopColor: '#2d72d2', borderRadius: '50%', animation: 'spin 0.7s linear infinite' }} />
          Loading configuration…
        </div>
      </div>
    );
  }

  return (
    <div className={styles.scContainer}>
      {/* ── Back bar ── */}
      <div className={styles.scBackBar}>
        <button className={styles.scBackBtn} onClick={onBack}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M10 3L5 8l5 5" />
          </svg>
          Back to Edit syncs
        </button>
      </div>

      {/* ── Header ── */}
      <div className={styles.scHeader}>
        <h2 className={styles.scHeaderTitle}>
          Configure {syncs.length} sync{syncs.length !== 1 ? 's' : ''}
        </h2>
        <div className={styles.scHeaderPath}>{sourcePath}</div>
      </div>

      {/* ── Body ── */}
      <div className={styles.scBody}>

        {/* ════ Schedule Card ════ */}
        <div className={styles.scCard}>
          <div className={styles.scCardHeader}>
            <svg className={styles.scCardIcon} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
              <circle cx="10" cy="10" r="8" />
              <path d="M10 5v5l3.5 2" />
            </svg>
            <span className={styles.scCardTitle}>Schedule</span>
          </div>
          <div className={styles.scCardBody}>
            {/* Frequency */}
            <div className={styles.scScheduleRow}>
              <span className={styles.scScheduleLabel}>Sync frequency</span>
              <select
                className={styles.scScheduleSelect}
                value={intervalMinutes}
                onChange={e => updateField(setIntervalMinutes, parseInt(e.target.value))}
              >
                <option value={5}>Every 5 minutes</option>
                <option value={10}>Every 10 minutes</option>
                <option value={15}>Every 15 minutes</option>
                <option value={30}>Every 30 minutes</option>
                <option value={60}>Every 1 hour</option>
                <option value={180}>Every 3 hours</option>
                <option value={360}>Every 6 hours</option>
                <option value={720}>Every 12 hours</option>
                <option value={1440}>Every 24 hours</option>
              </select>
            </div>

            {/* Presets */}
            <div className={styles.scScheduleRow}>
              <span className={styles.scScheduleLabel}>Quick set</span>
              <div className={styles.scPresets}>
                {PRESETS.map(p => (
                  <button
                    key={p.minutes}
                    className={`${styles.scPreset} ${intervalMinutes === p.minutes ? styles.scPresetActive : ''}`}
                    onClick={() => updateField(setIntervalMinutes, p.minutes)}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Enable toggle */}
            <div className={styles.scToggleRow}>
              <button
                className={`${styles.scToggle} ${enabled ? styles.scToggleOn : ''}`}
                onClick={() => updateField(setEnabled, !enabled)}
              >
                <div className={styles.scToggleKnob} />
              </button>
              <div>
                <div className={styles.scToggleLabel}>
                  {enabled ? 'Automatic sync enabled' : 'Automatic sync disabled'}
                </div>
                <div className={styles.scToggleDesc}>
                  {enabled
                    ? `Data will be refreshed every ${intervalMinutes < 60 ? `${intervalMinutes} minutes` : `${Math.round(intervalMinutes / 60)} hours`}`
                    : 'Data will only sync when you trigger it manually'
                  }
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* ════ Transaction Type Card ════ */}
        <div className={`${styles.scCard} ${!enabled ? styles.scDisabledOverlay : ''}`}>
          <div className={styles.scCardHeader}>
            <svg className={styles.scCardIcon} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
              <rect x="3" y="3" width="14" height="14" rx="2" />
              <path d="M3 8h14M8 3v14" />
            </svg>
            <span className={styles.scCardTitle}>Transaction type</span>
          </div>
          <div className={styles.scCardBody}>
            <div className={styles.scTransactionOptions}>
              {TRANSACTION_TYPES.map(tt => (
                <div
                  key={tt.type}
                  className={`${styles.scTransactionOption} ${transactionType === tt.type ? styles.scTransactionOptionActive : ''}`}
                  onClick={() => updateField(setTransactionType, tt.type)}
                >
                  <div className={styles.scTransactionRadio}>
                    <div className={styles.scTransactionRadioDot} />
                  </div>
                  <div className={styles.scTransactionInfo}>
                    <div className={styles.scTransactionName}>
                      {tt.name}
                      {tt.badge && (
                        <span className={styles.scTransactionBadge}>{tt.badge}</span>
                      )}
                    </div>
                    <div className={styles.scTransactionDesc}>{tt.desc}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* ════ Datasets in this sync ════ */}
        {syncs.length > 0 && (
          <div className={styles.scCard}>
            <div className={styles.scCardHeader}>
              <svg className={styles.scCardIcon} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M3 4h14M3 10h14M3 16h14" />
              </svg>
              <span className={styles.scCardTitle}>Datasets ({syncs.length})</span>
            </div>
            <div className={styles.scCardBody} style={{ padding: 0 }}>
              <table className={styles.scSyncTable}>
                <thead>
                  <tr>
                    <th>Dataset</th>
                    <th>Path</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {syncs.map(sync => (
                    <tr key={sync.id}>
                      <td>
                        <div className={styles.scSyncTableName}>
                          <svg className={styles.scSyncTableIcon} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                            <rect x="2" y="3" width="12" height="10" rx="1.5" />
                            <path d="M2 6h12" />
                          </svg>
                          {sync.name}
                        </div>
                      </td>
                      <td style={{ color: '#8a9ba8', fontSize: 12 }}>{sync.path}</td>
                      <td>
                        <span style={{
                          display: 'inline-flex', alignItems: 'center', gap: 5,
                          fontSize: 12, fontWeight: 500,
                          color: sync.status === 'succeeded' ? '#238551'
                               : sync.status === 'running' ? '#2d72d2'
                               : sync.status === 'failed' ? '#cd4246' : '#8a9ba8',
                        }}>
                          <span style={{
                            width: 6, height: 6, borderRadius: '50%',
                            background: sync.status === 'succeeded' ? '#238551'
                                      : sync.status === 'running' ? '#2d72d2'
                                      : sync.status === 'failed' ? '#cd4246' : '#c5cbd3',
                          }} />
                          {sync.status.charAt(0).toUpperCase() + sync.status.slice(1)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ════ Sync Status Card ════ */}
        <div className={styles.scCard}>
          <div className={styles.scCardHeader}>
            <svg className={styles.scCardIcon} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M10 2v4M10 14v4M2 10h4M14 10h4" />
              <circle cx="10" cy="10" r="3" />
            </svg>
            <span className={styles.scCardTitle}>Sync status</span>
          </div>
          <div className={styles.scCardBody}>
            <div className={styles.scStatusGrid}>
              <div className={styles.scStatusItem}>
                <span className={styles.scStatusLabel}>Last sync</span>
                <span className={`${styles.scStatusValue} ${lastSync ? styles.scStatusValueSuccess : ''}`}>
                  {lastSync ? formatTimeAgo(lastSync) : 'Never'}
                </span>
              </div>
              <div className={styles.scStatusItem}>
                <span className={styles.scStatusLabel}>Next sync</span>
                <span className={`${styles.scStatusValue} ${enabled ? styles.scStatusValuePending : ''}`}>
                  {enabled
                    ? (lastSync
                        ? `in ~${intervalMinutes}m`
                        : 'After first save')
                    : 'Disabled'
                  }
                </span>
              </div>
              <div className={styles.scStatusItem}>
                <span className={styles.scStatusLabel}>Tables processed</span>
                <span className={styles.scStatusValue}>
                  {syncStatus.last_sync_stats?.tables_processed ?? '—'}
                </span>
              </div>
              <div className={styles.scStatusItem}>
                <span className={styles.scStatusLabel}>Rows ingested</span>
                <span className={styles.scStatusValue}>
                  {syncStatus.last_sync_stats?.rows_ingested?.toLocaleString() ?? '—'}
                </span>
              </div>
            </div>

            <button className={styles.scTriggerBtn} onClick={handleTriggerSync}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M2 8a6 6 0 0 1 10.3-4.2M14 8a6 6 0 0 1-10.3 4.2" />
                <path d="M12 1v3.5h-3.5M4 15v-3.5h3.5" />
              </svg>
              Trigger sync now
            </button>
          </div>
        </div>
      </div>

      {/* ── Footer ── */}
      <div className={styles.scFooter}>
        <button className={styles.scCancelBtn} onClick={onBack}>
          Cancel
        </button>
        <button
          className={styles.scSaveBtn}
          onClick={handleSave}
          disabled={isSaving}
        >
          {isSaving ? 'Saving…' : 'Save configuration'}
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M3 8h10M9 4l4 4-4 4" />
          </svg>
        </button>
      </div>
    </div>
  );
}