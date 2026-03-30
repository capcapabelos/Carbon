// components/sources/explore/syncs/SyncWizardView.tsx
// Post-sync wizard — overview landing page before detailed configuration.
// Shown after a successful sync when "Run syncs after creating" toggle is ON.
// Clicking "Start" navigates to the existing SyncConfigView for schedule/transaction setup.

'use client';

import React, { useState, useMemo, useCallback } from 'react';
import { toast } from 'sonner';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import type { SyncItem, SyncSchedule } from '../EditSyncsTab';
import SyncConfigView from './SyncConfigView';
import styles from './SyncWizardView.module.css';

// ============================================================================
// TYPES
// ============================================================================

interface SyncWizardViewProps {
  syncs: SyncItem[];
  userId: string;
  credentialId: string | null;
  serviceType: string;
  sourceName: string;
  sourcePath: string;
  onBack: () => void;
  onSaved?: () => void;
  onRunSync?: (syncIds: string[]) => void;
  onSaveSchedule?: (syncId: string, schedule: SyncSchedule) => void;
}

const TIMEZONES = [
  { value: 'Europe/Madrid', label: 'Madrid (CET) +01:00' },
  { value: 'Europe/London', label: 'London (GMT) +00:00' },
  { value: 'America/New_York', label: 'New York (EST) -05:00' },
  { value: 'America/Los_Angeles', label: 'Los Angeles (PST) -08:00' },
  { value: 'UTC', label: 'UTC +00:00' },
];

const UNIT_OPTIONS: { value: SyncSchedule['unit']; label: string }[] = [
  { value: 'minutes', label: 'Minute' },
  { value: 'hours', label: 'Hour' },
  { value: 'days', label: 'Day' },
];

// ============================================================================
// COMPONENT
// ============================================================================

export default function SyncWizardView({
  syncs,
  userId,
  credentialId,
  serviceType,
  sourceName,
  sourcePath,
  onBack,
  onSaved,
  onRunSync,
  onSaveSchedule,
}: SyncWizardViewProps) {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [configuring, setConfiguring] = useState(false);
  const [showSummary, setShowSummary] = useState(false);
  const [configuredIds, setConfiguredIds] = useState<Set<string>>(new Set());

  // Schedule panel state (when clicking sync body)
  const [focusedSyncId, setFocusedSyncId] = useState<string | null>(null);
  const [scheduleEnabled, setScheduleEnabled] = useState(true);
  const [scheduleInterval, setScheduleInterval] = useState(1);
  const [scheduleUnit, setScheduleUnit] = useState<SyncSchedule['unit']>('days');
  const [scheduleTime, setScheduleTime] = useState('12:00');
  const [scheduleAmPm, setScheduleAmPm] = useState<'AM' | 'PM'>('AM');
  const [scheduleTimezone, setScheduleTimezone] = useState('Europe/Madrid');
  const [savingSchedule, setSavingSchedule] = useState(false);

  const hasSelection = selectedIds.size > 0;
  const focusedSync = syncs.find(s => s.id === focusedSyncId);

  // Content mode: selection wins over schedule, both win over overview
  const contentMode = hasSelection ? 'selection' : focusedSyncId ? 'schedule' : 'overview';

  const selectedSyncs = useMemo(
    () => syncs.filter(s => selectedIds.has(s.id)),
    [syncs, selectedIds]
  );

  const scheduledCount = syncs.filter(s => configuredIds.has(s.id) || s.schedule?.enabled).length;
  const progressPct = syncs.length > 0 ? Math.round((scheduledCount / syncs.length) * 100) : 0;
  const allConfigured = scheduledCount === syncs.length && syncs.length > 0;

  const toggleSync = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setFocusedSyncId(null);
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const handleRowClick = useCallback((syncId: string) => {
    if (hasSelection) return;
    const sync = syncs.find(s => s.id === syncId);
    setFocusedSyncId(syncId);
    if (sync?.schedule?.enabled) {
      setScheduleEnabled(true);
      setScheduleInterval(sync.schedule.interval);
      setScheduleUnit(sync.schedule.unit);
      if (sync.schedule.time) setScheduleTime(sync.schedule.time);
      if (sync.schedule.timezone) setScheduleTimezone(sync.schedule.timezone);
    } else {
      setScheduleEnabled(true);
      setScheduleInterval(1);
      setScheduleUnit('days');
    }
  }, [hasSelection, syncs]);

  const handleSaveSchedule = useCallback(async () => {
    if (!focusedSyncId) return;
    setSavingSchedule(true);
    const schedule: SyncSchedule = {
      enabled: scheduleEnabled,
      interval: scheduleInterval,
      unit: scheduleUnit,
      time: scheduleUnit === 'days' ? scheduleTime : undefined,
      timezone: scheduleTimezone,
    };
    await onSaveSchedule?.(focusedSyncId, schedule);
    setConfiguredIds(prev => new Set(prev).add(focusedSyncId));
    setSavingSchedule(false);
    toast.success('Schedule saved');
  }, [focusedSyncId, scheduleEnabled, scheduleInterval, scheduleUnit, scheduleTime, scheduleTimezone, onSaveSchedule]);

  const handleRunSelected = () => {
    if (selectedIds.size === 0) return;
    onRunSync?.(Array.from(selectedIds));
  };

  const handleRunSingle = (syncId: string) => {
    onRunSync?.([syncId]);
  };

  const clearSelection = () => setSelectedIds(new Set());

  // ── If user clicked Start → show SyncConfigView with selected syncs ──
  if (configuring) {
    return (
      <SyncConfigView
        syncs={selectedSyncs}
        userId={userId}
        credentialId={credentialId}
        serviceType={serviceType}
        sourceName={sourceName}
        sourcePath={sourcePath}
        onBack={() => setConfiguring(false)}
        onSaved={onSaved}
      />
    );
  }

  // ── Summary view ──
  if (showSummary) {
    return (
      <div className={styles.container}>
        <div className={styles.summaryPage}>
          <h2 className={styles.summaryHeading}>Summary</h2>

          <div className={styles.heroCard}>
            <div className={styles.heroIcon}>
              {renderDatasetIcon(48, 'var(--ws-text-secondary)')}
            </div>
            <h3 className={styles.heroTitle}>
              {syncs.length} sync{syncs.length !== 1 ? 's' : ''} created
            </h3>
            <p className={styles.summaryConfigured}>
              {scheduledCount} of {syncs.length} configured
            </p>
            <p className={styles.heroDesc}>
              Your sync{syncs.length !== 1 ? 's are' : ' is'} successfully set up.
              You can view the details for {syncs.length === 1 ? 'this sync' : 'these syncs'} on the{' '}
              <button className={styles.summaryLink} onClick={onSaved || onBack}>Source page</button>.
            </p>
          </div>

          <button className={styles.summaryGoBtn} onClick={onSaved || onBack}>
            Go to Source page
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M3 8h10M9 4l4 4-4 4" />
            </svg>
          </button>
        </div>
      </div>
    );
  }

  // ── Overview landing ──
  return (
    <div className={styles.container}>
      {/* ── Top bar ── */}
      <div className={styles.topBar}>
        <div className={styles.topBarLeft}>
          <button className={styles.backBtn} onClick={onBack}>←</button>
          <div className={styles.topBarTitle}>
            <span className={styles.topBarHeading}>
              {syncs.length} new sync{syncs.length !== 1 ? 's' : ''}
            </span>
            <span className={styles.topBarSub}>
              Syncing data from {sourceName} - {new Date().toISOString()}
            </span>
          </div>
        </div>
        <button
          className={`${styles.finishBtn} ${allConfigured ? styles.finishBtnReady : ''}`}
          onClick={() => setShowSummary(true)}
        >
          Finish and view summary
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M3 8h10M9 4l4 4-4 4" />
          </svg>
        </button>
      </div>

      {/* ── Body: sidebar + content ── */}
      <div className={styles.body}>
        {/* ═══ LEFT SIDEBAR ═══ */}
        <aside className={styles.sidebar}>
          {/* Overview nav */}
          <div className={`${styles.navItem} ${styles.navItemActive}`}>
            <span className={styles.navItemLabel}>Overview</span>
            <span className={styles.navItemArrow}>›</span>
          </div>

          {/* Syncs list */}
          <div className={styles.syncsSection}>
            <div className={styles.syncsHeader}>
              <span className={styles.syncsTitle}>Syncs</span>
              <span className={styles.syncsCount}>{syncs.length}</span>
            </div>

            {syncs.map(sync => {
              const isChecked = selectedIds.has(sync.id);
              const isFocused = focusedSyncId === sync.id;
              return (
                <div
                  key={sync.id}
                  className={`${styles.syncItem} ${isFocused ? styles.syncItemFocused : ''}`}
                  onClick={() => handleRowClick(sync.id)}
                >
                  <div
                    className={`${styles.syncCheckbox} ${isChecked ? styles.syncCheckboxChecked : ''}`}
                    onClick={e => toggleSync(sync.id, e)}
                  >
                    {isChecked && (
                      <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="#fff" strokeWidth="2.5">
                        <polyline points="3 8 6.5 11.5 13 5" />
                      </svg>
                    )}
                  </div>
                  <div className={styles.syncInfo}>
                    <div className={styles.syncName}>
                      {renderDatasetIcon(16, isFocused ? '#2d72d2' : 'var(--ws-text-secondary)')}
                      <span>{sync.name}</span>
                    </div>
                    <div className={styles.syncPath}>{sync.path}</div>
                  </div>
                  <span className={styles.syncArrow}>›</span>
                </div>
              );
            })}
          </div>

          {/* Configuration Progress */}
          <div className={styles.progressSection}>
            <div className={styles.progressHeader}>
              <svg className={styles.progressIcon} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M10 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16M10 6v4l2.5 1.5" />
              </svg>
              <span className={styles.progressTitle}>Configuration Progress</span>
            </div>

            <div className={styles.progressStat}>
              <svg className={styles.progressStatIcon} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
                <rect x="3" y="4" width="14" height="14" rx="2" />
                <path d="M3 8h14M7 2v4M13 2v4" />
              </svg>
              <span className={styles.progressStatText}>
                {scheduledCount}/{syncs.length} syncs have schedules
              </span>
            </div>

            <div className={styles.progressBar}>
              <div className={styles.progressBarFill} style={{ width: `${progressPct}%` }} />
            </div>
          </div>
        </aside>

        {/* ═══ RIGHT CONTENT ═══ */}
        <div className={styles.content}>

          {contentMode === 'schedule' && focusedSync ? (
            /* ── SCHEDULE MODE: Configure individual sync ── */
            <div className={styles.schedulePanel}>
              {/* Header */}
              <div className={styles.schedulePanelHeader}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--ws-text)' }}>Configure</span>
                  <span className={styles.syncBadge}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                      <polyline points="7 10 12 15 17 10" />
                      <line x1="12" y1="15" x2="12" y2="3" />
                    </svg>
                    Sync
                  </span>
                  <span style={{ fontSize: 13, color: 'var(--ws-text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    for {focusedSync.name}
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                  <button className={styles.saveScheduleBtn} onClick={handleSaveSchedule} disabled={savingSchedule}>
                    {savingSchedule ? 'Saving…' : 'Save'}
                  </button>
                </div>
              </div>

              {/* Schedule section */}
              <div className={styles.scheduleBody}>
                {/* Schedule header row */}
                <div className={styles.scheduleSectionRow}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-secondary)" strokeWidth="1.5">
                      <rect x="3" y="4" width="18" height="18" rx="2" />
                      <path d="M16 2v4M8 2v4M3 10h18" />
                    </svg>
                    <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--ws-text)' }}>Schedule</span>
                  </div>
                  <button className={styles.runSingleBtn} onClick={() => handleRunSingle(focusedSync.id)}>
                    <svg width="10" height="10" viewBox="0 0 16 16" fill="#2d72d2"><polygon points="3,1 14,8 3,15" /></svg>
                    Run
                  </button>
                </div>

                {/* Run this import */}
                <div className={styles.scheduleSectionRow}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, width: '100%' }}>
                    <span style={{ fontSize: 13, color: 'var(--ws-text-secondary)', whiteSpace: 'nowrap' }}>Run this import</span>
                    <select className={styles.scheduleSelect}
                      value={scheduleEnabled ? 'schedule' : 'manual'}
                      onChange={e => setScheduleEnabled(e.target.value === 'schedule')}>
                      <option value="schedule">On a schedule</option>
                      <option value="manual">Manual only</option>
                    </select>
                  </div>
                </div>

                {scheduleEnabled && (
                  <div style={{ padding: '0 0 20px' }}>
                    <h4 style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text)', margin: '0 0 16px' }}>Schedule Details</h4>

                    {/* Run every */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
                      <span style={{ fontSize: 13, color: 'var(--ws-text-secondary)', width: 80, flexShrink: 0 }}>Run every</span>
                      <input type="number" min={1} max={999} value={scheduleInterval}
                        onChange={e => setScheduleInterval(Math.max(1, parseInt(e.target.value) || 1))}
                        className={styles.scheduleInput} style={{ width: 64, textAlign: 'center' }} />
                      <select value={scheduleUnit} onChange={e => setScheduleUnit(e.target.value as SyncSchedule['unit'])}
                        className={styles.scheduleSelect} style={{ flex: 1 }}>
                        {UNIT_OPTIONS.map(u => <option key={u.value} value={u.value}>{u.label}</option>)}
                      </select>
                    </div>

                    {/* At time (days only) */}
                    {scheduleUnit === 'days' && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
                        <span style={{ fontSize: 13, color: 'var(--ws-text-secondary)', width: 80, flexShrink: 0 }}>At</span>
                        <input type="text" value={scheduleTime} onChange={e => setScheduleTime(e.target.value)}
                          placeholder="12:00" className={styles.scheduleInput} style={{ width: 72, textAlign: 'center' }} />
                        <div className={styles.amPmGroup}>
                          {(['AM', 'PM'] as const).map(v => (
                            <button key={v} onClick={() => setScheduleAmPm(v)}
                              className={`${styles.amPmBtn} ${scheduleAmPm === v ? styles.amPmBtnActive : ''}`}>{v}</button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Timezone */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <span style={{ fontSize: 13, color: 'var(--ws-text-secondary)', width: 80, flexShrink: 0 }}> </span>
                      <select value={scheduleTimezone} onChange={e => setScheduleTimezone(e.target.value)}
                        className={styles.scheduleSelect} style={{ flex: 1 }}>
                        {TIMEZONES.map(tz => <option key={tz.value} value={tz.value}>{tz.label}</option>)}
                      </select>
                    </div>
                  </div>
                )}

              </div>
            </div>

          ) : contentMode === 'selection' ? (
            /* ── SELECTION MODE: Run syncs ── */
            <div className={styles.selectionState}>
              <div className={styles.selectionIcon}>
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="2" strokeLinecap="round">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="7 10 12 15 17 10" />
                  <line x1="12" y1="15" x2="12" y2="3" />
                </svg>
              </div>

              <p className={styles.selectionCount}>
                {selectedIds.size} sync{selectedIds.size !== 1 ? 's' : ''} selected
              </p>

              <button className={styles.runBtn} onClick={handleRunSelected}>
                <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor">
                  <polygon points="3,1 14,8 3,15" />
                </svg>
                Run {selectedIds.size} sync{selectedIds.size !== 1 ? 's' : ''}
              </button>

              <button className={styles.clearBtn} onClick={clearSelection}>
                Clear selection
              </button>
            </div>
          ) : (
            /* ── OVERVIEW MODE: Info + next steps ── */
            <>
              <h2 className={styles.contentHeading}>
                Configure {syncs.length} sync{syncs.length !== 1 ? 's' : ''}
              </h2>

              {/* Hero card */}
              <div className={styles.heroCard}>
                <svg className={styles.heroIcon} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <rect x="8" y="6" width="8" height="36" rx="2" />
                  <rect x="20" y="14" width="8" height="28" rx="2" />
                  <rect x="32" y="10" width="8" height="32" rx="2" />
                </svg>
                <h3 className={styles.heroTitle}>
                  {syncs.length} sync{syncs.length !== 1 ? 's' : ''} created, but need{syncs.length === 1 ? 's' : ''} to be configured
                </h3>
                <p className={styles.heroDesc}>
                  You have successfully created {syncs.length} sync{syncs.length !== 1 ? 's' : ''}.
                  We recommend configuring {syncs.length === 1 ? 'this sync' : 'these syncs'} so{' '}
                  {syncs.length === 1 ? 'it runs' : 'they run'} on a regular schedule moving forward.
                </p>
              </div>

              {/* Recommended next steps */}
              <div className={styles.stepsCard}>
                <div className={styles.stepsHeader}>Recommended next steps</div>

                <div className={styles.stepItem}>
                  <svg className={styles.stepIcon} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <path d="M4 4l4 4-4 4" />
                    <path d="M10 12h6" />
                  </svg>
                  <div className={styles.stepInfo}>
                    <h4 className={styles.stepTitle}>Select a sync from the left</h4>
                    <p className={styles.stepDesc}>
                      Configure the dataset if it should be imported regularly.
                    </p>
                  </div>
                </div>

                <div className={styles.stepItem}>
                  <svg className={styles.stepIcon} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <circle cx="10" cy="10" r="8" />
                    <path d="M10 5v5l3 2" />
                  </svg>
                  <div className={styles.stepInfo}>
                    <h4 className={styles.stepTitle}>Add a schedule</h4>
                    <p className={styles.stepDesc}>
                      Choose how often you want to import that dataset into Foundry,
                      based on your desired data freshness for your workflows.
                    </p>
                  </div>
                </div>

              </div>
            </>
          )}
        </div>
      </div>

      {/* ── Footer (only in overview mode, not schedule) ── */}
      {contentMode !== 'schedule' && (
        <div className={styles.footer}>
          <span className={styles.footerLabel}>
            {scheduledCount}/{syncs.length} syncs configured
          </span>
          {contentMode === 'selection' ? (
            <button className={styles.startBtn} onClick={handleRunSelected} disabled={selectedIds.size === 0}>
              <svg width="10" height="10" viewBox="0 0 16 16" fill="currentColor"><polygon points="3,1 14,8 3,15" /></svg>
              Run {selectedIds.size} sync{selectedIds.size !== 1 ? 's' : ''}
            </button>
          ) : (
            <button className={styles.startBtn} onClick={() => setShowSummary(true)}>
              Finish
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M3 8h10M9 4l4 4-4 4" />
              </svg>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
