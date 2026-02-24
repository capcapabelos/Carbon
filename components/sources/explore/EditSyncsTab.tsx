// components/sources/explore/EditSyncsTab.tsx
// Edit Syncs tab — v3.0
//
// Three interaction states:
//   A) Default — no selection: shows overview + "Run all syncs" footer
//   B) Selection — toggle checked: right panel shows "N selected" + "Run N sync"
//   C) Schedule — click on sync row (not toggle): right panel shows schedule config
//
// Props from SourceDetailView:
//   syncs, userId, credentialId, serviceType,
//   onRunSync(syncIds), onSaveSchedule(syncId, schedule)

'use client';

import React, { useState, useCallback, useMemo } from 'react';
import styles from '@/app/dashboard/integraciones/integrations.module.css';
import syncStyles from './syncs/syncs.module.css';

// ─────────────────────────────────────────────────────────────────
// TYPES
// ─────────────────────────────────────────────────────────────────

export interface SyncItem {
  id: string;
  name: string;
  path: string;
  status: 'succeeded' | 'running' | 'failed' | 'pending';
  /** Schedule config (if any) */
  schedule?: SyncSchedule | null;
}

export interface SyncSchedule {
  enabled: boolean;
  interval: number;
  unit: 'minutes' | 'hours' | 'days';
  time?: string;       // HH:mm format
  timezone?: string;   // e.g. "Europe/Madrid"
}

interface EditSyncsTabProps {
  syncs: SyncItem[];
  userId: string;
  credentialId?: string | null;
  serviceType?: string;
  onRunSync?: (syncIds: string[]) => void;
  onSaveSchedule?: (syncId: string, schedule: SyncSchedule) => void;
  onConfigure?: (selectedSyncs: SyncItem[]) => void;
}

type PanelMode = 'overview' | 'selection' | 'schedule';

// ─────────────────────────────────────────────────────────────────
// TIMEZONE OPTIONS
// ─────────────────────────────────────────────────────────────────

const TIMEZONES = [
  { value: 'Europe/Madrid', label: 'Madrid (CET) +01:00' },
  { value: 'Europe/London', label: 'London (GMT) +00:00' },
  { value: 'America/New_York', label: 'New York (EST) -05:00' },
  { value: 'America/Chicago', label: 'Chicago (CST) -06:00' },
  { value: 'America/Denver', label: 'Denver (MST) -07:00' },
  { value: 'America/Los_Angeles', label: 'Los Angeles (PST) -08:00' },
  { value: 'America/Sao_Paulo', label: 'São Paulo (BRT) -03:00' },
  { value: 'Asia/Tokyo', label: 'Tokyo (JST) +09:00' },
  { value: 'Asia/Shanghai', label: 'Shanghai (CST) +08:00' },
  { value: 'Australia/Sydney', label: 'Sydney (AEST) +10:00' },
  { value: 'UTC', label: 'UTC +00:00' },
];

const UNIT_OPTIONS: { value: SyncSchedule['unit']; label: string }[] = [
  { value: 'minutes', label: 'Minute' },
  { value: 'hours', label: 'Hour' },
  { value: 'days', label: 'Day' },
];

// ─────────────────────────────────────────────────────────────────
// COMPONENT
// ─────────────────────────────────────────────────────────────────

export default function EditSyncsTab({
  syncs,
  userId,
  credentialId,
  serviceType,
  onRunSync,
  onSaveSchedule,
  onConfigure,
}: EditSyncsTabProps) {
  // ── State ──
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [focusedSyncId, setFocusedSyncId] = useState<string | null>(null);
  const [runningSyncIds, setRunningSyncIds] = useState<Set<string>>(new Set());

  // Schedule form state (for focused sync)
  const [scheduleEnabled, setScheduleEnabled] = useState(true);
  const [scheduleInterval, setScheduleInterval] = useState(1);
  const [scheduleUnit, setScheduleUnit] = useState<SyncSchedule['unit']>('days');
  const [scheduleTime, setScheduleTime] = useState('12:00');
  const [scheduleAmPm, setScheduleAmPm] = useState<'AM' | 'PM'>('AM');
  const [scheduleTimezone, setScheduleTimezone] = useState('Europe/Madrid');
  const [savingSchedule, setSavingSchedule] = useState(false);

  // ── Derived ──
  const hasSelection = selectedIds.size > 0;
  const focusedSync = syncs.find(s => s.id === focusedSyncId);

  const panelMode: PanelMode = useMemo(() => {
    if (focusedSyncId && !hasSelection) return 'schedule';
    if (hasSelection) return 'selection';
    return 'overview';
  }, [focusedSyncId, hasSelection]);

  // ── Toggle checkbox ──
  const handleToggle = useCallback((syncId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setFocusedSyncId(null); // Clear schedule view when toggling
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(syncId)) next.delete(syncId);
      else next.add(syncId);
      return next;
    });
  }, []);

  // ── Click on sync row (not toggle) → schedule view ──
  const handleRowClick = useCallback((syncId: string) => {
    if (hasSelection) return; // Don't open schedule if in selection mode
    const sync = syncs.find(s => s.id === syncId);
    setFocusedSyncId(syncId);

    // Pre-populate schedule form from sync's existing schedule
    if (sync?.schedule?.enabled) {
      setScheduleEnabled(true);
      setScheduleInterval(sync.schedule.interval);
      setScheduleUnit(sync.schedule.unit);
      if (sync.schedule.time) {
        const [h, m] = sync.schedule.time.split(':').map(Number);
        const isPm = h >= 12;
        setScheduleTime(`${String(isPm ? (h === 12 ? 12 : h - 12) : (h === 0 ? 12 : h)).padStart(2, '0')}:${String(m).padStart(2, '0')}`);
        setScheduleAmPm(isPm ? 'PM' : 'AM');
      } else {
        setScheduleTime('12:00');
        setScheduleAmPm('AM');
      }
      setScheduleTimezone(sync.schedule.timezone || 'Europe/Madrid');
    } else {
      setScheduleEnabled(true);
      setScheduleInterval(1);
      setScheduleUnit('days');
      setScheduleTime('12:00');
      setScheduleAmPm('AM');
      setScheduleTimezone('Europe/Madrid');
    }
  }, [hasSelection, syncs]);

  // ── Toggle all ──
  const handleToggleAll = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setFocusedSyncId(null);
    if (selectedIds.size === syncs.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(syncs.map(s => s.id)));
    }
  }, [syncs, selectedIds]);

  // ── Clear selection ──
  const handleClearSelection = useCallback(() => {
    setSelectedIds(new Set());
  }, []);

  // ── Run selected syncs ──
  const handleRunSelected = useCallback(() => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setRunningSyncIds(new Set(ids));
    onRunSync?.(ids);
    // Clear selection after triggering
    setTimeout(() => {
      setSelectedIds(new Set());
      setRunningSyncIds(new Set());
    }, 1500);
  }, [selectedIds, onRunSync]);

  // ── Run all syncs ──
  const handleRunAll = useCallback(() => {
    const ids = syncs.map(s => s.id);
    setRunningSyncIds(new Set(ids));
    onRunSync?.(ids);
    setTimeout(() => setRunningSyncIds(new Set()), 1500);
  }, [syncs, onRunSync]);

  // ── Run single sync (from schedule panel) ──
  const handleRunSingle = useCallback((syncId: string) => {
    setRunningSyncIds(new Set([syncId]));
    onRunSync?.([syncId]);
    setTimeout(() => setRunningSyncIds(new Set()), 1500);
  }, [onRunSync]);

  // ── Save schedule ──
  const handleSaveSchedule = useCallback(async () => {
    if (!focusedSyncId) return;
    setSavingSchedule(true);

    // Convert 12h to 24h
    let [h, m] = scheduleTime.split(':').map(Number);
    if (scheduleAmPm === 'PM' && h !== 12) h += 12;
    if (scheduleAmPm === 'AM' && h === 12) h = 0;
    const time24 = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;

    const schedule: SyncSchedule = {
      enabled: scheduleEnabled,
      interval: scheduleInterval,
      unit: scheduleUnit,
      time: time24,
      timezone: scheduleTimezone,
    };

    onSaveSchedule?.(focusedSyncId, schedule);
    setSavingSchedule(false);
  }, [focusedSyncId, scheduleEnabled, scheduleInterval, scheduleUnit, scheduleTime, scheduleAmPm, scheduleTimezone, onSaveSchedule]);

  // ── Truncate sync name for display ──
  const truncateName = (name: string, max: number = 40) =>
    name.length > max ? name.substring(0, max) + '…' : name;

  // ═══════════════════════════════════════════════════════════════
  // RENDER
  // ═══════════════════════════════════════════════════════════════

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      <div className={styles.editSyncsLayout} style={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>

        {/* ══════════════════════════════════════════════════════
            LEFT SIDEBAR — Sync list with checkboxes
            ══════════════════════════════════════════════════════ */}
        <aside className={styles.editSyncsSidebar}>
          <button className={styles.editSyncsOverviewBtn} onClick={() => { setFocusedSyncId(null); setSelectedIds(new Set()); }}>
            Overview
            <span>›</span>
          </button>

          <div className={styles.editSyncsList}>
            <div className={styles.editSyncsListHeader} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {/* Select all checkbox */}
              <span
                onClick={handleToggleAll}
                style={{
                  width: 16, height: 16, borderRadius: 3,
                  border: `1.5px solid ${selectedIds.size === syncs.length && syncs.length > 0 ? '#2d72d2' : '#c5cbd3'}`,
                  background: selectedIds.size === syncs.length && syncs.length > 0 ? '#2d72d2' : '#fff',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  cursor: 'pointer', flexShrink: 0, transition: 'all 0.15s',
                }}
              >
                {selectedIds.size === syncs.length && syncs.length > 0 && (
                  <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="#fff" strokeWidth="2.5"><polyline points="3 8 6.5 11.5 13 5" /></svg>
                )}
                {selectedIds.size > 0 && selectedIds.size < syncs.length && (
                  <svg width="8" height="8" viewBox="0 0 16 16"><rect x="2" y="7" width="12" height="2" rx="1" fill="#fff" /></svg>
                )}
              </span>
              <span>Syncs ({syncs.length})</span>
            </div>

            {syncs.map(sync => {
              const isChecked = selectedIds.has(sync.id);
              const isFocused = focusedSyncId === sync.id && !hasSelection;
              const isRunning = runningSyncIds.has(sync.id);

              return (
                <button
                  key={sync.id}
                  className={`${styles.editSyncsItem} ${isFocused ? styles.editSyncsItemActive : ''}`}
                  onClick={() => handleRowClick(sync.id)}
                  style={{ position: 'relative' }}
                >
                  {/* Checkbox toggle */}
                  <span
                    onClick={(e) => handleToggle(sync.id, e)}
                    style={{
                      width: 16, height: 16, borderRadius: 3,
                      border: `1.5px solid ${isChecked ? '#2d72d2' : '#c5cbd3'}`,
                      background: isChecked ? '#2d72d2' : '#fff',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      cursor: 'pointer', flexShrink: 0, transition: 'all 0.15s',
                    }}
                  >
                    {isChecked && (
                      <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="#fff" strokeWidth="2.5"><polyline points="3 8 6.5 11.5 13 5" /></svg>
                    )}
                  </span>

                  {/* Table icon */}
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" opacity="0.5" style={{ flexShrink: 0 }}>
                    <rect x="2" y="3" width="20" height="18" rx="2" />
                  </svg>

                  {/* Sync info */}
                  <div className={styles.editSyncsItemInfo} style={{ minWidth: 0 }}>
                    <span className={styles.editSyncsItemName} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {truncateName(sync.name)}
                    </span>
                    <span className={styles.editSyncsItemPath}>{sync.path}</span>
                  </div>

                  {/* Running indicator */}
                  {isRunning && (
                    <span style={{
                      width: 6, height: 6, borderRadius: '50%', background: '#2d72d2',
                      animation: 'pulse 1s infinite', flexShrink: 0,
                    }} />
                  )}

                  <span style={{ color: '#a7b6c2', flexShrink: 0 }}>›</span>
                </button>
              );
            })}

            {syncs.length > 0 && (
              <span className={styles.editSyncsCount}>Showing all syncs</span>
            )}
          </div>
        </aside>

        {/* ══════════════════════════════════════════════════════
            RIGHT PANEL — Changes based on panelMode
            ══════════════════════════════════════════════════════ */}
        <main className={styles.editSyncsMain} style={{ overflow: 'auto' }}>

          {/* ── A) OVERVIEW: No selection, no focus ── */}
          {panelMode === 'overview' && syncs.length === 0 && (
            <div className={styles.editSyncsEmpty}>
              <h3>No syncs configured</h3>
              <p>Explore the source to add resources and create syncs.</p>
            </div>
          )}

          {panelMode === 'overview' && syncs.length > 0 && (
            <>
              <h3 className={styles.editSyncsTitle} style={{ padding: '20px 24px 0' }}>
                Configure {syncs.length} sync{syncs.length !== 1 ? 's' : ''}
              </h3>

              {/* Hero card */}
              <div className={styles.wizCard} style={{ margin: '16px 24px' }}>
                <div className={styles.editSyncsHero}>
                  <div className={styles.editSyncsHeroIcon}>
                    <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#5c7080" strokeWidth="1">
                      <line x1="8" y1="6" x2="8" y2="18" />
                      <line x1="12" y1="4" x2="12" y2="20" />
                      <line x1="16" y1="8" x2="16" y2="16" />
                    </svg>
                  </div>
                  <h4>Edit the configuration of {syncs.length} sync{syncs.length !== 1 ? 's' : ''} on source</h4>
                  <p className={styles.editSyncsHeroDesc}>
                    We recommend configuring this sync so it runs on a regular schedule moving forward.
                  </p>
                </div>
              </div>

              {/* Steps card */}
              <div className={styles.wizCard} style={{ margin: '0 24px 24px' }}>
                <h4 className={styles.wizCardHeading}>To configure a sync</h4>
                <div className={styles.editSyncsSteps}>
                  <div className={styles.editSyncsStepItem}>
                    <span className={styles.editSyncsStepIcon}>
                      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="#5c7080" strokeWidth="1.5">
                        <path d="M4 5h12M4 10h8M4 15h10" />
                        <circle cx="15" cy="12" r="3" />
                      </svg>
                    </span>
                    <div>
                      <strong>Select a sync from the left</strong>
                      <p>Click on a sync to configure its schedule, or use the checkbox to select multiple for a batch run.</p>
                    </div>
                  </div>
                  <div className={styles.editSyncsStepItem}>
                    <span className={styles.editSyncsStepIcon}>
                      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="#5c7080" strokeWidth="1.5">
                        <circle cx="10" cy="10" r="8" />
                        <path d="M10 5v5l3 2" />
                      </svg>
                    </span>
                    <div>
                      <strong>Add a schedule</strong>
                      <p>Choose how often you want to import that dataset, based on your desired data freshness for your workflows.</p>
                    </div>
                  </div>
                  <div className={styles.editSyncsStepItem}>
                    <span className={styles.editSyncsStepIcon}>
                      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="#5c7080" strokeWidth="1.5">
                        <rect x="3" y="3" width="14" height="14" rx="2" />
                        <path d="M3 8h14M8 3v14" />
                      </svg>
                    </span>
                    <div>
                      <strong>Run or schedule</strong>
                      <p>Run a sync immediately to pull fresh data, or save a schedule for automatic recurring imports.</p>
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}

          {/* ── B) SELECTION: Checkboxes active ── */}
          {panelMode === 'selection' && (
            <div style={{
              display: 'flex', flexDirection: 'column', alignItems: 'center',
              justifyContent: 'center', height: '100%', gap: 20, padding: 40,
            }}>
              {/* Download icon */}
              <div style={{
                width: 64, height: 64, borderRadius: 12,
                background: 'linear-gradient(135deg, #e8f0fe, #d2e3fc)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="2" strokeLinecap="round">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="7 10 12 15 17 10" />
                  <line x1="12" y1="15" x2="12" y2="3" />
                </svg>
              </div>

              <p style={{ fontSize: 15, fontWeight: 600, color: '#1c2127', margin: 0 }}>
                {selectedIds.size} sync{selectedIds.size !== 1 ? 's' : ''} selected
              </p>

              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                {/* Run N sync button */}
                <button
                  onClick={handleRunSelected}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 6,
                    padding: '8px 18px', borderRadius: 4,
                    background: '#2d72d2', color: '#fff',
                    border: 'none', fontSize: 13, fontWeight: 600,
                    cursor: 'pointer', fontFamily: 'inherit',
                    transition: 'background 0.15s',
                  }}
                  onMouseEnter={e => (e.currentTarget.style.background = '#215db0')}
                  onMouseLeave={e => (e.currentTarget.style.background = '#2d72d2')}
                >
                  <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor">
                    <polygon points="3,1 14,8 3,15" />
                  </svg>
                  Run {selectedIds.size} sync{selectedIds.size !== 1 ? 's' : ''}
                </button>
              </div>

              <button
                onClick={handleClearSelection}
                style={{
                  background: 'none', border: 'none', color: '#2d72d2',
                  fontSize: 13, cursor: 'pointer', fontFamily: 'inherit',
                  padding: '4px 8px',
                }}
              >
                Clear selection
              </button>
            </div>
          )}

          {/* ── C) SCHEDULE: Single sync config ── */}
          {panelMode === 'schedule' && focusedSync && (
            <div style={{ padding: 0 }}>
              {/* Header */}
              <div style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                padding: '16px 24px', borderBottom: '1px solid #dce0e5',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <span style={{ fontSize: 14, fontWeight: 600, color: '#1c2127' }}>
                    Configure
                  </span>
                  <span style={{
                    display: 'inline-flex', alignItems: 'center', gap: 5,
                    padding: '2px 10px', borderRadius: 3,
                    background: '#e8f0fe', color: '#2d72d2',
                    fontSize: 12, fontWeight: 500,
                  }}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                      <polyline points="7 10 12 15 17 10" />
                      <line x1="12" y1="15" x2="12" y2="3" />
                    </svg>
                    Sync
                  </span>
                  <span style={{ fontSize: 13, color: '#5c7080', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    for {truncateName(focusedSync.name, 50)}
                  </span>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                  <button
                    onClick={() => { /* TODO: open sync details */ }}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 5,
                      padding: '6px 12px', borderRadius: 4,
                      border: '1px solid #dce0e5', background: '#fff',
                      fontSize: 12, color: '#5c7080', cursor: 'pointer', fontFamily: 'inherit',
                    }}
                  >
                    View sync details
                    <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M4 12L12 4M12 4H6M12 4v6" />
                    </svg>
                  </button>
                  <button
                    onClick={handleSaveSchedule}
                    disabled={savingSchedule}
                    style={{
                      padding: '6px 16px', borderRadius: 4,
                      background: '#238551', color: '#fff', border: 'none',
                      fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
                      opacity: savingSchedule ? 0.7 : 1,
                    }}
                  >
                    {savingSchedule ? 'Saving…' : 'Save'}
                  </button>
                </div>
              </div>

              {/* Schedule section */}
              <div style={{ padding: '0 24px' }}>
                {/* Schedule header */}
                <div style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  padding: '16px 0', borderBottom: '1px solid #eff1f3',
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#5c7080" strokeWidth="1.5">
                      <rect x="3" y="4" width="18" height="18" rx="2" />
                      <path d="M16 2v4M8 2v4M3 10h18" />
                    </svg>
                    <span style={{ fontSize: 14, fontWeight: 600, color: '#1c2127' }}>Schedule</span>
                  </div>

                  <button
                    onClick={() => handleRunSingle(focusedSync.id)}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 5,
                      padding: '5px 14px', borderRadius: 4,
                      border: '1px solid #dce0e5', background: '#fff',
                      fontSize: 12, fontWeight: 500, color: '#1c2127',
                      cursor: 'pointer', fontFamily: 'inherit',
                    }}
                  >
                    <svg width="10" height="10" viewBox="0 0 16 16" fill="#2d72d2">
                      <polygon points="3,1 14,8 3,15" />
                    </svg>
                    Run
                  </button>
                </div>

                {/* Run this import */}
                <div style={{ padding: '20px 0', borderBottom: '1px solid #eff1f3' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20 }}>
                    <span style={{ fontSize: 13, color: '#5c7080', whiteSpace: 'nowrap' }}>Run this import</span>
                    <select
                      value={scheduleEnabled ? 'schedule' : 'manual'}
                      onChange={e => setScheduleEnabled(e.target.value === 'schedule')}
                      style={{
                        padding: '6px 28px 6px 10px', borderRadius: 4,
                        border: '1px solid #dce0e5', background: '#fff',
                        fontSize: 13, color: '#1c2127', fontFamily: 'inherit',
                        cursor: 'pointer', appearance: 'none',
                        backgroundImage: `url("data:image/svg+xml,%3Csvg width='10' height='6' viewBox='0 0 10 6' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M1 1l4 4 4-4' stroke='%235c7080' stroke-width='1.5' stroke-linecap='round'/%3E%3C/svg%3E")`,
                        backgroundRepeat: 'no-repeat',
                        backgroundPosition: 'right 10px center',
                      }}
                    >
                      <option value="schedule">On a schedule</option>
                      <option value="manual">Manual only</option>
                    </select>
                  </div>

                  {scheduleEnabled && (
                    <>
                      <h4 style={{ fontSize: 13, fontWeight: 600, color: '#1c2127', margin: '0 0 16px' }}>
                        Schedule Details
                      </h4>

                      {/* Run every N unit */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
                        <span style={{ fontSize: 13, color: '#5c7080', width: 80, flexShrink: 0 }}>Run every</span>
                        <input
                          type="number"
                          min={1}
                          max={999}
                          value={scheduleInterval}
                          onChange={e => setScheduleInterval(Math.max(1, parseInt(e.target.value) || 1))}
                          style={{
                            width: 64, padding: '6px 10px', borderRadius: 4,
                            border: '1px solid #dce0e5', background: '#fff',
                            fontSize: 13, fontFamily: 'inherit', textAlign: 'center',
                          }}
                        />
                        <select
                          value={scheduleUnit}
                          onChange={e => setScheduleUnit(e.target.value as SyncSchedule['unit'])}
                          style={{
                            padding: '6px 28px 6px 10px', borderRadius: 4,
                            border: '1px solid #dce0e5', background: '#fff',
                            fontSize: 13, fontFamily: 'inherit', cursor: 'pointer',
                            flex: 1, appearance: 'none',
                            backgroundImage: `url("data:image/svg+xml,%3Csvg width='10' height='6' viewBox='0 0 10 6' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M1 1l4 4 4-4' stroke='%235c7080' stroke-width='1.5' stroke-linecap='round'/%3E%3C/svg%3E")`,
                            backgroundRepeat: 'no-repeat',
                            backgroundPosition: 'right 10px center',
                          }}
                        >
                          {UNIT_OPTIONS.map(u => (
                            <option key={u.value} value={u.value}>{u.label}</option>
                          ))}
                        </select>
                      </div>

                      {/* At time (only show for 'days' unit) */}
                      {scheduleUnit === 'days' && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
                          <span style={{ fontSize: 13, color: '#5c7080', width: 80, flexShrink: 0 }}>At</span>
                          <input
                            type="text"
                            value={scheduleTime}
                            onChange={e => setScheduleTime(e.target.value)}
                            placeholder="12:00"
                            style={{
                              width: 72, padding: '6px 10px', borderRadius: 4,
                              border: '1px solid #dce0e5', background: '#fff',
                              fontSize: 13, fontFamily: 'inherit', textAlign: 'center',
                            }}
                          />
                          <div style={{
                            display: 'flex', borderRadius: 4, overflow: 'hidden',
                            border: '1px solid #dce0e5',
                          }}>
                            {(['AM', 'PM'] as const).map(v => (
                              <button
                                key={v}
                                onClick={() => setScheduleAmPm(v)}
                                style={{
                                  padding: '6px 12px', border: 'none',
                                  background: scheduleAmPm === v ? '#2d72d2' : '#fff',
                                  color: scheduleAmPm === v ? '#fff' : '#5c7080',
                                  fontSize: 12, fontWeight: 600, cursor: 'pointer',
                                  fontFamily: 'inherit',
                                }}
                              >
                                {v}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Timezone */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                        <span style={{ fontSize: 13, color: '#5c7080', width: 80, flexShrink: 0 }}> </span>
                        <select
                          value={scheduleTimezone}
                          onChange={e => setScheduleTimezone(e.target.value)}
                          style={{
                            padding: '6px 28px 6px 10px', borderRadius: 4,
                            border: '1px solid #dce0e5', background: '#fff',
                            fontSize: 13, fontFamily: 'inherit', cursor: 'pointer',
                            flex: 1, appearance: 'none',
                            backgroundImage: `url("data:image/svg+xml,%3Csvg width='10' height='6' viewBox='0 0 10 6' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M1 1l4 4 4-4' stroke='%235c7080' stroke-width='1.5' stroke-linecap='round'/%3E%3C/svg%3E")`,
                            backgroundRepeat: 'no-repeat',
                            backgroundPosition: 'right 10px center',
                          }}
                        >
                          {TIMEZONES.map(tz => (
                            <option key={tz.value} value={tz.value}>{tz.label}</option>
                          ))}
                        </select>
                      </div>
                    </>
                  )}
                </div>

                {/* Transaction type section (placeholder, matches Foundry UI) */}
                <div style={{ padding: '16px 0', borderBottom: '1px solid #eff1f3' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#5c7080" strokeWidth="1.5">
                      <rect x="3" y="3" width="18" height="18" rx="2" />
                      <path d="M3 9h18M9 3v18" />
                    </svg>
                    <span style={{ fontSize: 14, fontWeight: 600, color: '#1c2127' }}>Transaction type</span>
                  </div>
                  <p style={{ fontSize: 13, color: '#8a9ba8', margin: '8px 0 0', lineHeight: 1.5 }}>
                    Transaction types define how the platform adds new, updated data to your existing dataset.
                    Currently using <strong>SNAPSHOT</strong> (full replace on each sync).
                  </p>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* ══════════════════════════════════════════════════════
          STICKY FOOTER BAR
          ══════════════════════════════════════════════════════ */}
      {syncs.length > 0 && panelMode === 'overview' && (
        <div className={syncStyles.esFooter}>
          <span className={syncStyles.esFooterLabel}>
            Configure {syncs.length} sync{syncs.length !== 1 ? 's' : ''}
          </span>
          <button
            className={syncStyles.esConfigureBtn}
            onClick={handleRunAll}
            style={{ background: '#238551' }}
          >
            <svg width="10" height="10" viewBox="0 0 16 16" fill="currentColor">
              <polygon points="3,1 14,8 3,15" />
            </svg>
            Run all syncs
          </button>
        </div>
      )}

      {/* Pulse animation */}
      <style>{`
        @keyframes pulse {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.3; }
        }
      `}</style>
    </div>
  );
}