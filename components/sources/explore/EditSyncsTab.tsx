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

import React, { useState, useCallback, useMemo, useEffect } from 'react';
import Image from 'next/image';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import styles from '@/app/(app)/[slug]/integraciones/integrations.module.css';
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
  /** Enrichment fields from the real dataset */
  row_count?: number | null;
  last_sync_at?: string | null;
  created_at?: string | null;
  /** Project & Files navigation targets — populated from
   *  metadata.outputFolder so the Location row can deep-link
   *  to the exact folder where the sync writes its output. */
  projectId?: string | null;
  folderId?: string | null;
}

export interface SyncSchedule {
  enabled: boolean;
  interval: number;
  unit: 'minutes' | 'hours' | 'days' | 'weeks' | 'months';
  time?: string;       // HH:mm format
  timezone?: string;   // e.g. "Europe/Madrid"
}

interface EditSyncsTabProps {
  syncs: SyncItem[];
  userId: string;
  credentialId?: string | null;
  serviceType?: string;
  /** Real source logo (e.g. integration.logo) — used by Details → Source row.
   *  Falls back to a generic database icon when omitted. */
  sourceLogo?: string;
  /** Display name of the integration (e.g. integration.name). Falls back to
   *  a capitalized serviceType when omitted. */
  sourceName?: string;
  onRunSync?: (syncIds: string[]) => void;
  onSaveSchedule?: (syncId: string, schedule: SyncSchedule) => void;
  /**
   * Camino Z: when the user clicks a sync name in the Overview table, the
   * parent passes that sync id here so we auto-open the schedule panel for
   * it. The parent clears the prop via `onFocusConsumed` once we've applied
   * the focus, so a later tab navigation doesn't re-trigger this.
   */
  initialFocusedSyncId?: string | null;
  onFocusConsumed?: () => void;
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
  { value: 'weeks', label: 'Week' },
  { value: 'months', label: 'Month' },
];

// ─────────────────────────────────────────────────────────────────
// DETAIL ROW — reusable label + value row for the Details section
// ─────────────────────────────────────────────────────────────────

function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 13 }}>
      <span style={{ color: 'var(--ws-text-tertiary)', minWidth: 130, flexShrink: 0 }}>{label}</span>
      {children}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// COMPONENT
// ─────────────────────────────────────────────────────────────────

export default function EditSyncsTab({
  syncs,
  userId,
  credentialId,
  serviceType,
  sourceLogo,
  sourceName,
  onRunSync,
  onSaveSchedule,
  initialFocusedSyncId,
  onFocusConsumed,
}: EditSyncsTabProps) {
  // ── Workspace navigation — used by Details → Location to deep-link into the
  //    Projects & Files view. The workspace is a SPA shell, so navigation is
  //    NOT URL-based: we hand the FilesTab a `deepState` payload via
  //    navigateTo() and FilesTab.tsx consumes it to open the right project +
  //    folder (see FilesTab.tsx:233-246, the `Deep navigation from
  //    WorkspaceShell` effect). ──
  const { navigateTo } = useWorkspace();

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
  const [savedFeedback, setSavedFeedback] = useState(false);

  // Mark form as dirty (clears saved indicator)
  const dirty = () => setSavedFeedback(false);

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
    setSavedFeedback(false);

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
    } else if (sync?.schedule?.enabled === false) {
      // Previously saved as manual
      setScheduleEnabled(false);
      setScheduleInterval(1);
      setScheduleUnit('days');
      setScheduleTime('12:00');
      setScheduleAmPm('AM');
      setScheduleTimezone('Europe/Madrid');
    } else {
      // Never configured — default to manual
      setScheduleEnabled(false);
      setScheduleInterval(1);
      setScheduleUnit('days');
      setScheduleTime('12:00');
      setScheduleAmPm('AM');
      setScheduleTimezone('Europe/Madrid');
    }
  }, [hasSelection, syncs]);

  // ── Auto-focus from parent (Overview link) ──
  //
  // When the user clicks a sync name in the Overview table, the parent passes
  // that sync id via `initialFocusedSyncId` and we run handleRowClick on it
  // immediately. We wait until the requested sync actually exists in `syncs`
  // (it might not on the very first render if the parent hadn't finished
  // loading existingSyncFiles yet) and then call onFocusConsumed so the
  // parent clears its pending state — this makes the focus a one-shot
  // effect that doesn't re-trigger on later tab navigations.
  useEffect(() => {
    if (!initialFocusedSyncId) return;
    const exists = syncs.some(s => s.id === initialFocusedSyncId);
    if (!exists) return;
    handleRowClick(initialFocusedSyncId);
    onFocusConsumed?.();
  }, [initialFocusedSyncId, syncs, handleRowClick, onFocusConsumed]);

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

  // ── Run only (manual mode — fire without persisting any schedule change) ──
  //
  // Used by the standalone Run button that appears alongside Save when the
  // sync is in "Manual only" mode. It bypasses the schedule persist entirely
  // and just triggers the sync via the parent's handleRunSync, which owns the
  // toast / build state / polling loop. The local runningSyncIds set drives
  // the per-row "running" indicator in the sidebar so the user gets immediate
  // visual feedback while the parent's polling catches up.
  const handleRunSingle = useCallback((syncId: string) => {
    setRunningSyncIds(new Set([syncId]));
    onRunSync?.([syncId]);
    setTimeout(() => setRunningSyncIds(new Set()), 1500);
  }, [onRunSync]);

  // ── Save schedule (with optional fire-and-forget run) ──
  //
  // The `alsoRun` flag controls whether a successful save also triggers an
  // immediate sync:
  //   • Schedule mode  → alsoRun=true   (button label: "Save & Run")
  //   • Manual mode    → alsoRun=false  (separate Run button next to Save)
  //
  // Order matters: we await the save first because if persistence fails we
  // don't want to fire a run with stale config. Once save succeeds, the run
  // is fire-and-forget — the parent's handleRunSync owns the toast, the
  // build state, and the polling loop, so we don't await it here (the user
  // would otherwise see "Saving…" for the entire duration of the sync).
  const handleSave = useCallback(async (alsoRun: boolean) => {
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

    let savedOk = false;
    try {
      await onSaveSchedule?.(focusedSyncId, schedule);
      savedOk = true;
      setSavedFeedback(true);
    } catch {
      setSavedFeedback(false);
    }
    setSavingSchedule(false);

    if (savedOk && alsoRun) {
      onRunSync?.([focusedSyncId]);
    }
  }, [focusedSyncId, scheduleEnabled, scheduleInterval, scheduleUnit, scheduleTime, scheduleAmPm, scheduleTimezone, onSaveSchedule, onRunSync]);

  // ── Drop schedule (immediate save) ──
  const handleDropSchedule = useCallback(async () => {
    if (!focusedSyncId) return;
    setScheduleEnabled(false);
    setSavingSchedule(true);
    try {
      await onSaveSchedule?.(focusedSyncId, {
        enabled: false,
        interval: scheduleInterval,
        unit: scheduleUnit,
        time: scheduleTime,
        timezone: scheduleTimezone,
      });
      setSavedFeedback(true);
    } catch {
      setSavedFeedback(false);
    }
    setSavingSchedule(false);
  }, [focusedSyncId, scheduleInterval, scheduleUnit, scheduleTime, scheduleTimezone, onSaveSchedule]);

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
                  border: `1.5px solid ${selectedIds.size === syncs.length && syncs.length > 0 ? '#2d72d2' : 'var(--ws-border-strong)'}`,
                  background: selectedIds.size === syncs.length && syncs.length > 0 ? '#2d72d2' : 'var(--ws-bg-elevated)',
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

            {syncs.map((sync, i) => {
              const isChecked = selectedIds.has(sync.id);
              const isFocused = focusedSyncId === sync.id && !hasSelection;
              const isRunning = runningSyncIds.has(sync.id);

              return (
                <button
                  key={`${sync.id}-${i}`}
                  className={`${styles.editSyncsItem} ${isFocused ? styles.editSyncsItemActive : ''}`}
                  onClick={() => handleRowClick(sync.id)}
                  style={{ position: 'relative' }}
                >
                  {/* Checkbox toggle */}
                  <span
                    onClick={(e) => handleToggle(sync.id, e)}
                    style={{
                      width: 16, height: 16, borderRadius: 3,
                      border: `1.5px solid ${isChecked ? '#2d72d2' : 'var(--ws-border-strong)'}`,
                      background: isChecked ? '#2d72d2' : 'var(--ws-bg-elevated)',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      cursor: 'pointer', flexShrink: 0, transition: 'all 0.15s',
                    }}
                  >
                    {isChecked && (
                      <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="#fff" strokeWidth="2.5"><polyline points="3 8 6.5 11.5 13 5" /></svg>
                    )}
                  </span>

                  {/* Sync icon — 'data-sync' from IconColorPicker in the canonical sync color (#E07B39) */}
                  {renderIconByName('data-sync', 14, '#E07B39')}

                  {/* Sync info */}
                  <div className={styles.editSyncsItemInfo} style={{ minWidth: 0 }}>
                    <span className={styles.editSyncsItemName} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {truncateName(sync.name)}
                    </span>
                    <span className={styles.editSyncsItemPath}>
                      {sync.schedule?.enabled
                        ? `Every ${sync.schedule.interval} ${sync.schedule.unit}`
                        : 'Manual'}
                    </span>
                  </div>

                  {/* Running indicator */}
                  {isRunning && (
                    <span style={{
                      width: 6, height: 6, borderRadius: '50%', background: '#2d72d2',
                      animation: 'pulse 1s infinite', flexShrink: 0,
                    }} />
                  )}

                  <span style={{ color: 'var(--ws-text-tertiary)', flexShrink: 0 }}>›</span>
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
                    <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-secondary)" strokeWidth="1">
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
                      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="var(--ws-text-secondary)" strokeWidth="1.5">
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
                      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="var(--ws-text-secondary)" strokeWidth="1.5">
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
                      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="var(--ws-text-secondary)" strokeWidth="1.5">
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
              <div className={styles.estSelectionIcon}>
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="2" strokeLinecap="round">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="7 10 12 15 17 10" />
                  <line x1="12" y1="15" x2="12" y2="3" />
                </svg>
              </div>

              <p style={{ fontSize: 15, fontWeight: 600, color: 'var(--ws-text)', margin: 0 }}>
                {selectedIds.size} sync{selectedIds.size !== 1 ? 's' : ''} selected
              </p>

              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                {/* Run N sync button */}
                <button
                  onClick={handleRunSelected}
                  className={styles.estRunSelectedBtn}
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
                  background: 'none', border: 'none', color: '#2d72d2', /* accent - keep */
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
                padding: '16px 24px', borderBottom: '1px solid var(--ws-border-light)',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--ws-text)' }}>
                    Configure
                  </span>
                  <span className={styles.estSyncBadge}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                      <polyline points="7 10 12 15 17 10" />
                      <line x1="12" y1="15" x2="12" y2="3" />
                    </svg>
                    Sync
                  </span>
                  <span style={{ fontSize: 13, color: 'var(--ws-text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    for {truncateName(focusedSync.name, 50)}
                  </span>
                </div>

                {/* Commit actions — shape depends on schedule mode:
                    • Schedule mode  → single atomic "Save & Run" button
                      (persists metadata.schedule + nextSyncAt AND fires the
                      sync; the recurring tick takes over from there)
                    • Manual mode    → two independent buttons:
                      "Run" (fire the sync without touching schedule config)
                      and "Save" (persist enabled=false so the cron leaves
                      this sync alone, with no immediate side effect)
                    The split exists because in manual mode the two intents
                    are genuinely orthogonal: a user might just want to fire
                    a one-off sync without changing config, or just want to
                    flip the sync from scheduled to manual without firing
                    anything. Forcing them through a single button would
                    create the same "engaño" we removed from schedule mode. */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                  {scheduleEnabled ? (
                    <button
                      onClick={() => handleSave(true)}
                      disabled={savingSchedule || savedFeedback}
                      title="Save the schedule and trigger an immediate sync"
                      style={{
                        padding: '6px 16px', borderRadius: 4,
                        background: savedFeedback ? '#1c6e42' : '#238551',
                        color: '#fff', border: 'none',
                        fontSize: 12, fontWeight: 600,
                        cursor: savingSchedule || savedFeedback ? 'default' : 'pointer',
                        fontFamily: 'inherit',
                        opacity: savingSchedule ? 0.7 : 1,
                        display: 'inline-flex', alignItems: 'center', gap: 5,
                        transition: 'background 0.2s',
                      }}
                    >
                      {savingSchedule ? 'Saving…' : savedFeedback ? (
                        <>
                          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="round"><polyline points="3 8 6.5 11.5 13 5" /></svg>
                          Saved &amp; Running
                        </>
                      ) : (
                        <>
                          <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor"><polygon points="3,1 14,8 3,15" /></svg>
                          Save &amp; Run
                        </>
                      )}
                    </button>
                  ) : (
                    <>
                      {/* Run only — fires the sync without persisting any
                          schedule change. Good for one-off manual runs. */}
                      <button
                        onClick={() => handleRunSingle(focusedSync.id)}
                        disabled={savingSchedule}
                        title="Run this sync now without changing its config"
                        className={styles.estRunSingleBtn}
                        style={{
                          padding: '6px 14px', borderRadius: 4,
                          fontSize: 12, fontWeight: 600,
                          cursor: savingSchedule ? 'default' : 'pointer',
                          opacity: savingSchedule ? 0.6 : 1,
                          display: 'inline-flex', alignItems: 'center', gap: 5,
                        }}
                      >
                        <svg width="10" height="10" viewBox="0 0 16 16" fill="#2d72d2">
                          <polygon points="3,1 14,8 3,15" />
                        </svg>
                        Run
                      </button>
                      {/* Save only — persists manual mode (enabled=false +
                          nextSyncAt=null) without firing anything. */}
                      <button
                        onClick={() => handleSave(false)}
                        disabled={savingSchedule || savedFeedback}
                        title="Save this sync as manual-only (no schedule)"
                        style={{
                          padding: '6px 16px', borderRadius: 4,
                          background: savedFeedback ? '#1c6e42' : '#238551',
                          color: '#fff', border: 'none',
                          fontSize: 12, fontWeight: 600,
                          cursor: savingSchedule || savedFeedback ? 'default' : 'pointer',
                          fontFamily: 'inherit',
                          opacity: savingSchedule ? 0.7 : 1,
                          display: 'inline-flex', alignItems: 'center', gap: 5,
                          transition: 'background 0.2s',
                        }}
                      >
                        {savingSchedule ? 'Saving…' : savedFeedback ? (
                          <>
                            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="round"><polyline points="3 8 6.5 11.5 13 5" /></svg>
                            Saved
                          </>
                        ) : 'Save'}
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Schedule section */}
              <div style={{ padding: '0 24px' }}>
                {/* Schedule header
                    The standalone Run button was removed: Save & Run is now
                    atomic, so a separate Run is redundant inside the schedule
                    panel. Bulk Run still lives in the footer (Run all syncs)
                    and the selection mode panel (Run N syncs). */}
                <div style={{
                  display: 'flex', alignItems: 'center', gap: 8,
                  padding: '16px 0', borderBottom: '1px solid var(--ws-border)',
                }}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-secondary)" strokeWidth="1.5">
                    <rect x="3" y="4" width="18" height="18" rx="2" />
                    <path d="M16 2v4M8 2v4M3 10h18" />
                  </svg>
                  <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--ws-text)' }}>Schedule</span>
                </div>

                {/* Run this import */}
                <div style={{ padding: '20px 0', borderBottom: '1px solid var(--ws-border)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20 }}>
                    <span style={{ fontSize: 13, color: 'var(--ws-text-secondary)', whiteSpace: 'nowrap' }}>Run this import</span>
                    <select
                      value={scheduleEnabled ? 'schedule' : 'manual'}
                      onChange={e => { setScheduleEnabled(e.target.value === 'schedule'); dirty(); }}
                      style={{
                        padding: '6px 28px 6px 10px', borderRadius: 4,
                        border: '1px solid var(--ws-border-light)', background: 'var(--ws-bg-elevated)',
                        fontSize: 13, color: 'var(--ws-text)', fontFamily: 'inherit',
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
                      <h4 style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text)', margin: '0 0 16px' }}>
                        Schedule Details
                      </h4>

                      {/* Run every N unit */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
                        <span style={{ fontSize: 13, color: 'var(--ws-text-secondary)', width: 80, flexShrink: 0 }}>Run every</span>
                        <input
                          type="number"
                          min={1}
                          max={999}
                          value={scheduleInterval}
                          onChange={e => { setScheduleInterval(Math.max(1, parseInt(e.target.value) || 1)); dirty(); }}
                          style={{
                            width: 64, padding: '6px 10px', borderRadius: 4,
                            border: '1px solid var(--ws-border-light)', background: 'var(--ws-bg-elevated)',
                            fontSize: 13, fontFamily: 'inherit', textAlign: 'center',
                          }}
                        />
                        <select
                          value={scheduleUnit}
                          onChange={e => { setScheduleUnit(e.target.value as SyncSchedule['unit']); dirty(); }}
                          style={{
                            padding: '6px 28px 6px 10px', borderRadius: 4,
                            border: '1px solid var(--ws-border-light)', background: 'var(--ws-bg-elevated)',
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
                          <span style={{ fontSize: 13, color: 'var(--ws-text-secondary)', width: 80, flexShrink: 0 }}>At</span>
                          <input
                            type="text"
                            value={scheduleTime}
                            onChange={e => { setScheduleTime(e.target.value); dirty(); }}
                            placeholder="12:00"
                            style={{
                              width: 72, padding: '6px 10px', borderRadius: 4,
                              border: '1px solid var(--ws-border-light)', background: 'var(--ws-bg-elevated)',
                              fontSize: 13, fontFamily: 'inherit', textAlign: 'center',
                            }}
                          />
                          <div style={{
                            display: 'flex', borderRadius: 4, overflow: 'hidden',
                            border: '1px solid var(--ws-border-light)',
                          }}>
                            {(['AM', 'PM'] as const).map(v => (
                              <button
                                key={v}
                                onClick={() => { setScheduleAmPm(v); dirty(); }}
                                className={`${styles.estAmPmBtn} ${scheduleAmPm === v ? styles.estAmPmBtnActive : ''}`}
                              >
                                {v}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Timezone */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                        <span style={{ fontSize: 13, color: 'var(--ws-text-secondary)', width: 80, flexShrink: 0 }}> </span>
                        <select
                          value={scheduleTimezone}
                          onChange={e => { setScheduleTimezone(e.target.value); dirty(); }}
                          style={{
                            padding: '6px 28px 6px 10px', borderRadius: 4,
                            border: '1px solid var(--ws-border-light)', background: 'var(--ws-bg-elevated)',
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

                {/* Details section — collapsed by default, reflects persisted state only */}
                <details style={{ padding: '20px 0', borderBottom: '1px solid var(--ws-border)' }}>
                  <summary style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', listStyle: 'none', userSelect: 'none' }}>
                    {renderIconByName('info-sign', 16, 'var(--ws-text-secondary)')}
                    <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--ws-text)', flex: 1 }}>Details</span>
                  </summary>
                  <div style={{ padding: '16px 0 0 24px', display: 'flex', flexDirection: 'column', gap: 16 }}>
                    {/* Output dataset */}
                    <DetailRow label="Output dataset">
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#2d72d2', fontFamily: '"SF Mono", monospace', fontSize: 12 }}>
                        {renderIconByName('th', 13, '#2d72d2')}
                        {focusedSync.name}
                      </span>
                    </DetailRow>
                    {/* Source — real integration logo + display name. Falls back
                        gracefully to the generic database icon and capitalized
                        serviceType when the parent didn't provide them. */}
                    <DetailRow label="Source">
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#2d72d2', fontSize: 12 }}>
                        {sourceLogo ? (
                          <span
                            aria-hidden
                            style={{
                              position: 'relative',
                              display: 'inline-block',
                              width: 14,
                              height: 14,
                              flexShrink: 0,
                            }}
                          >
                            <Image
                              src={sourceLogo}
                              alt={sourceName || serviceType || 'source'}
                              fill
                              sizes="14px"
                              style={{ objectFit: 'contain' }}
                            />
                          </span>
                        ) : (
                          renderIconByName('database', 13, '#2d72d2')
                        )}
                        {sourceName
                          ? sourceName
                          : serviceType
                            ? serviceType.charAt(0).toUpperCase() + serviceType.slice(1)
                            : 'PostgreSQL'}
                      </span>
                    </DetailRow>
                    {/* Location — deep-links to the sync's folder in Project & Files.
                        Uses the workspace shell's internal navigateTo + deepState
                        contract (FilesTab.tsx:233-246), which is how every other
                        in-app navigation to a project/folder works. */}
                    <DetailRow label="Location">
                      {focusedSync.path ? (
                        <a
                          href="#"
                          onClick={(e) => {
                            e.preventDefault();
                            navigateTo({
                              type: 'files',
                              label: 'Files',
                              deepState: {
                                ...(focusedSync.projectId ? { projectId: focusedSync.projectId } : {}),
                                ...(focusedSync.folderId ? { folderId: focusedSync.folderId } : {}),
                              },
                            });
                          }}
                          title={focusedSync.path}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                            color: '#2d72d2',
                            fontFamily: '"SF Mono", monospace',
                            fontSize: 12,
                            textDecoration: 'none',
                            maxWidth: 320,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            cursor: 'pointer',
                          }}
                          onMouseEnter={(e) => { e.currentTarget.style.textDecoration = 'underline'; }}
                          onMouseLeave={(e) => { e.currentTarget.style.textDecoration = 'none'; }}
                        >
                          {renderIconByName('folder-open', 13, '#2d72d2')}
                          {focusedSync.path}
                        </a>
                      ) : (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--ws-text-tertiary)' }}>
                          {renderIconByName('folder-open', 13, 'var(--ws-text-tertiary)')}
                          —
                        </span>
                      )}
                    </DetailRow>
                    {/* Build status */}
                    <DetailRow label="Build details">
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: focusedSync.status === 'succeeded' ? '#238551' : focusedSync.status === 'failed' ? '#cd4246' : focusedSync.status === 'running' ? '#2d72d2' : 'var(--ws-text)' }}>
                        {renderIconByName(focusedSync.status === 'succeeded' ? 'tick-circle' : focusedSync.status === 'failed' ? 'error' : focusedSync.status === 'running' ? 'refresh' : 'time', 13, 'currentColor')}
                        {focusedSync.status === 'succeeded' ? 'Succeeded' : focusedSync.status === 'failed' ? 'Failed' : focusedSync.status === 'running' ? 'Running…' : 'Pending'}
                        {focusedSync.last_sync_at && (
                          <span style={{ color: 'var(--ws-text-tertiary)', fontSize: 11, marginLeft: 4 }}>
                            on {new Date(focusedSync.last_sync_at).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}, {new Date(focusedSync.last_sync_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
                          </span>
                        )}
                      </span>
                    </DetailRow>
                    {/* Row count */}
                    {focusedSync.row_count != null && focusedSync.row_count > 0 && (
                      <DetailRow label="Rows">
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                          {renderIconByName('list', 13, 'var(--ws-text-secondary)')}
                          {focusedSync.row_count.toLocaleString()}
                        </span>
                      </DetailRow>
                    )}
                    {/* Next run — persisted state only */}
                    <DetailRow label="Next run">
                      {focusedSync.schedule?.enabled ? (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 10px', borderRadius: 4, background: 'rgba(45,114,210,0.08)', color: '#2d72d2', fontWeight: 600, fontSize: 11 }}>
                            {renderIconByName('timeline-events', 11, '#2d72d2')}
                            Every {focusedSync.schedule.interval} {focusedSync.schedule.unit}
                          </span>
                          <button
                            onClick={handleDropSchedule}
                            style={{
                              display: 'inline-flex', alignItems: 'center', gap: 5,
                              padding: '4px 10px', borderRadius: 4,
                              border: '1px solid rgba(205,66,70,0.3)', background: 'rgba(205,66,70,0.06)',
                              color: '#cd4246', fontSize: 11, fontWeight: 600,
                              cursor: 'pointer', fontFamily: 'inherit', transition: 'all 0.15s',
                            }}
                            onMouseEnter={e => { e.currentTarget.style.background = 'rgba(205,66,70,0.12)'; e.currentTarget.style.borderColor = 'rgba(205,66,70,0.5)'; }}
                            onMouseLeave={e => { e.currentTarget.style.background = 'rgba(205,66,70,0.06)'; e.currentTarget.style.borderColor = 'rgba(205,66,70,0.3)'; }}
                          >
                            {renderIconByName('cross', 10, '#cd4246')}
                            Drop
                          </button>
                        </span>
                      ) : (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 10px', borderRadius: 4, background: 'var(--ws-bg-subtle)', color: 'var(--ws-text-secondary)', fontWeight: 600, fontSize: 11 }}>
                          {renderIconByName('hand', 11, 'var(--ws-text-secondary)')}
                          Manual
                        </span>
                      )}
                    </DetailRow>
                    {/* Sync RID */}
                    <DetailRow label="Sync RID">
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 10px', borderRadius: 4, border: '1px solid var(--ws-border-light)', background: 'var(--ws-bg-elevated)', fontFamily: '"SF Mono", monospace', fontSize: 11, color: 'var(--ws-text-secondary)', maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {focusedSync.id}
                        <span style={{ cursor: 'pointer', flexShrink: 0, display: 'inline-flex' }} onClick={() => navigator.clipboard.writeText(focusedSync.id)}>
                          {renderIconByName('duplicate', 12, 'var(--ws-text-tertiary)')}
                        </span>
                      </span>
                    </DetailRow>
                    {/* Created at */}
                    {focusedSync.created_at && (
                      <DetailRow label="Created">
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--ws-text-secondary)' }}>
                          {renderIconByName('calendar', 13, 'var(--ws-text-tertiary)')}
                          {new Date(focusedSync.created_at).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
                        </span>
                      </DetailRow>
                    )}
                  </div>
                </details>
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
