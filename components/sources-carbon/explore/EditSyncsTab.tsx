// components/sources-carbon/explore/EditSyncsTab.tsx
// Carbon version of components/sources/explore/EditSyncsTab.tsx — same
// contract and EXACTLY the same business logic (three panel modes: overview,
// selection, schedule; toggle/select-all/run/save-schedule/drop-schedule).
// Rebuilt with Carbon:
//   · Custom checkbox squares  → Checkbox (real, keyboard-operable, with
//     indeterminate support for "select all")
//   · Hero/steps/details cards  → Tile
//   · Native <select>s           → Dropdown
//   · Interval <input type=number> → NumberInput
//   · AM/PM button pair          → ContentSwitcher
//   · <details>/<summary>        → Accordion/AccordionItem
//   · Copy-RID icon (no feedback) → CopyButton (built-in "Copied!" feedback)
//   · Status/next-run pills       → Tag

'use client';

import React, { useState, useCallback, useMemo, useEffect } from 'react';
import Image from 'next/image';
import {
  Checkbox, Tile, Tag, Button, IconButton, Dropdown, NumberInput, TextInput,
  ContentSwitcher, Switch, Accordion, AccordionItem, CopyButton,
} from '@carbon/react';
import {
  Replicate, ChevronRight, Play, PlayFilled, Checkmark, Close, Download,
  Time, Calendar, List, CheckmarkFilled, ErrorFilled, Renew, FolderOpen,
  DataBase, TouchInteraction,
} from '@carbon/icons-react';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import styles from './editSyncsTab.module.css';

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
// OPTIONS
// ─────────────────────────────────────────────────────────────────

const RUN_MODE_OPTIONS = [
  { id: 'schedule', label: 'On a schedule' },
  { id: 'manual', label: 'Manual only' },
];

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

const BUILD_STATUS: Record<SyncItem['status'], { label: string; color: string; Icon: typeof CheckmarkFilled }> = {
  succeeded: { label: 'Succeeded', color: 'var(--cds-support-success)', Icon: CheckmarkFilled },
  failed: { label: 'Failed', color: 'var(--cds-support-error)', Icon: ErrorFilled },
  running: { label: 'Running…', color: 'var(--cds-support-info)', Icon: Renew },
  pending: { label: 'Pending', color: 'var(--cds-text-secondary)', Icon: Time },
};

// ─────────────────────────────────────────────────────────────────
// DETAIL ROW — reusable label + value row for the Details section
// ─────────────────────────────────────────────────────────────────

function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className={styles.detailRow}>
      <span className={styles.detailLabel}>{label}</span>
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
  //    folder. ──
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
  const focusedSync = syncs.find((s) => s.id === focusedSyncId);

  const panelMode: PanelMode = useMemo(() => {
    if (focusedSyncId && !hasSelection) return 'schedule';
    if (hasSelection) return 'selection';
    return 'overview';
  }, [focusedSyncId, hasSelection]);

  // ── Toggle checkbox ──
  const handleToggle = useCallback((syncId: string) => {
    setFocusedSyncId(null); // Clear schedule view when toggling
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(syncId)) next.delete(syncId);
      else next.add(syncId);
      return next;
    });
  }, []);

  // ── Click on sync row (not toggle) → schedule view ──
  const handleRowClick = useCallback((syncId: string) => {
    if (hasSelection) return; // Don't open schedule if in selection mode
    const sync = syncs.find((s) => s.id === syncId);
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
  useEffect(() => {
    if (!initialFocusedSyncId) return;
    const exists = syncs.some((s) => s.id === initialFocusedSyncId);
    if (!exists) return;
    handleRowClick(initialFocusedSyncId);
    onFocusConsumed?.();
  }, [initialFocusedSyncId, syncs, handleRowClick, onFocusConsumed]);

  // ── Toggle all ──
  const handleToggleAll = useCallback(() => {
    setFocusedSyncId(null);
    if (selectedIds.size === syncs.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(syncs.map((s) => s.id)));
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
    setTimeout(() => {
      setSelectedIds(new Set());
      setRunningSyncIds(new Set());
    }, 1500);
  }, [selectedIds, onRunSync]);

  // ── Run all syncs ──
  const handleRunAll = useCallback(() => {
    const ids = syncs.map((s) => s.id);
    setRunningSyncIds(new Set(ids));
    onRunSync?.(ids);
    setTimeout(() => setRunningSyncIds(new Set()), 1500);
  }, [syncs, onRunSync]);

  // ── Run only (manual mode — fire without persisting any schedule change) ──
  const handleRunSingle = useCallback((syncId: string) => {
    setRunningSyncIds(new Set([syncId]));
    onRunSync?.([syncId]);
    setTimeout(() => setRunningSyncIds(new Set()), 1500);
  }, [onRunSync]);

  // ── Save schedule (with optional fire-and-forget run) ──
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

  const truncateName = (name: string, max: number = 40) =>
    name.length > max ? name.substring(0, max) + '…' : name;

  const allSelected = selectedIds.size === syncs.length && syncs.length > 0;
  const someSelected = selectedIds.size > 0 && !allSelected;

  // ═══════════════════════════════════════════════════════════════
  // RENDER
  // ═══════════════════════════════════════════════════════════════

  return (
    <div className={styles.wrap}>
      <div className={styles.layout}>

        {/* ══ LEFT — sync list ══ */}
        <aside className={styles.sidebar}>
          <button className={styles.overviewBtn} onClick={() => { setFocusedSyncId(null); setSelectedIds(new Set()); }}>
            Overview
            <ChevronRight size={14} />
          </button>

          <div className={styles.listHeader}>
            <Checkbox
              id="edit-syncs-select-all"
              labelText={`Syncs (${syncs.length})`}
              checked={allSelected}
              indeterminate={someSelected}
              disabled={syncs.length === 0}
              onChange={handleToggleAll}
            />
          </div>

          {syncs.map((sync) => {
            const isChecked = selectedIds.has(sync.id);
            const isFocused = focusedSyncId === sync.id && !hasSelection;
            const isRunning = runningSyncIds.has(sync.id);

            return (
              <div
                key={sync.id}
                role="button"
                tabIndex={0}
                className={`${styles.syncRow} ${isFocused ? styles.syncRowActive : ''}`}
                onClick={() => handleRowClick(sync.id)}
                onKeyDown={(e) => { if (e.key === 'Enter') handleRowClick(sync.id); }}
              >
                <span className={styles.syncRowCheckbox}>
                  <Checkbox
                    id={`edit-syncs-row-${sync.id}`}
                    labelText={`Select ${sync.name}`}
                    hideLabel
                    checked={isChecked}
                    onChange={() => handleToggle(sync.id)}
                    onClick={(e) => e.stopPropagation()}
                  />
                </span>

                <Replicate size={14} style={{ fill: '#E07B39', flexShrink: 0 }} />

                <div className={styles.syncRowInfo}>
                  <span className={styles.syncRowName}>{truncateName(sync.name)}</span>
                  <span className={styles.syncRowMeta}>
                    {sync.schedule?.enabled ? `Every ${sync.schedule.interval} ${sync.schedule.unit}` : 'Manual'}
                  </span>
                </div>

                {isRunning && <span className={styles.runningDot} />}
                <ChevronRight size={14} className={styles.syncRowChevron} />
              </div>
            );
          })}

          {syncs.length > 0 && <span className={styles.sidebarFooterNote}>Showing all syncs</span>}
        </aside>

        {/* ══ RIGHT — panel by mode ══ */}
        <main className={styles.main}>

          {/* ── A) OVERVIEW ── */}
          {panelMode === 'overview' && syncs.length === 0 && (
            <div className={styles.emptyState}>
              <h3 className={styles.overviewTitle} style={{ padding: 0 }}>No syncs configured</h3>
              <p>Explore the source to add resources and create syncs.</p>
            </div>
          )}

          {panelMode === 'overview' && syncs.length > 0 && (
            <>
              <h3 className={styles.overviewTitle}>Configure {syncs.length} sync{syncs.length !== 1 ? 's' : ''}</h3>

              <Tile className={`${styles.card} ${styles.heroCard}`}>
                <span className={styles.heroIcon}><Replicate size={32} /></span>
                <h4>Edit the configuration of {syncs.length} sync{syncs.length !== 1 ? 's' : ''} on source</h4>
                <p className={styles.heroDesc}>
                  We recommend configuring this sync so it runs on a regular schedule moving forward.
                </p>
              </Tile>

              <Tile className={styles.card}>
                <h4 className={styles.stepsCardHeading}>To configure a sync</h4>
                <div className={styles.stepsList}>
                  <div className={styles.stepItem}>
                    <span className={styles.stepIcon}><List size={18} /></span>
                    <div>
                      <strong>Select a sync from the left</strong>
                      <p>Click on a sync to configure its schedule, or use the checkbox to select multiple for a batch run.</p>
                    </div>
                  </div>
                  <div className={styles.stepItem}>
                    <span className={styles.stepIcon}><Time size={18} /></span>
                    <div>
                      <strong>Add a schedule</strong>
                      <p>Choose how often you want to import that dataset, based on your desired data freshness for your workflows.</p>
                    </div>
                  </div>
                  <div className={styles.stepItem}>
                    <span className={styles.stepIcon}><Calendar size={18} /></span>
                    <div>
                      <strong>Run or schedule</strong>
                      <p>Run a sync immediately to pull fresh data, or save a schedule for automatic recurring imports.</p>
                    </div>
                  </div>
                </div>
              </Tile>
            </>
          )}

          {/* ── B) SELECTION ── */}
          {panelMode === 'selection' && (
            <div className={styles.selectionWrap}>
              <span className={styles.selectionIcon}><Download size={28} /></span>
              <p className={styles.selectionCount}>{selectedIds.size} sync{selectedIds.size !== 1 ? 's' : ''} selected</p>
              <Button kind="primary" renderIcon={PlayFilled} onClick={handleRunSelected}>
                Run {selectedIds.size} sync{selectedIds.size !== 1 ? 's' : ''}
              </Button>
              <Button kind="ghost" size="sm" onClick={handleClearSelection}>Clear selection</Button>
            </div>
          )}

          {/* ── C) SCHEDULE ── */}
          {panelMode === 'schedule' && focusedSync && (
            <div>
              {/* Header */}
              <div className={styles.scheduleHeaderRow}>
                <div className={styles.scheduleHeaderLeft}>
                  <span className={styles.scheduleHeaderTitle}>Configure</span>
                  <Tag type="cool-gray" size="sm" renderIcon={Replicate}>Sync</Tag>
                  <span className={styles.scheduleHeaderName} title={focusedSync.name}>for {truncateName(focusedSync.name, 50)}</span>
                </div>

                {/* Commit actions — shape depends on schedule mode:
                    • Schedule mode  → single atomic "Save & Run" button
                    • Manual mode    → two independent buttons: "Run" and "Save" */}
                <div className={styles.scheduleHeaderActions}>
                  {scheduleEnabled ? (
                    <Button
                      kind="primary"
                      size="sm"
                      renderIcon={savedFeedback ? Checkmark : Play}
                      disabled={savingSchedule || savedFeedback}
                      title="Save the schedule and trigger an immediate sync"
                      onClick={() => handleSave(true)}
                    >
                      {savingSchedule ? 'Saving…' : savedFeedback ? 'Saved & Running' : 'Save & Run'}
                    </Button>
                  ) : (
                    <>
                      <Button
                        kind="tertiary"
                        size="sm"
                        renderIcon={Play}
                        disabled={savingSchedule}
                        title="Run this sync now without changing its config"
                        onClick={() => handleRunSingle(focusedSync.id)}
                      >
                        Run
                      </Button>
                      <Button
                        kind="primary"
                        size="sm"
                        renderIcon={savedFeedback ? Checkmark : undefined}
                        disabled={savingSchedule || savedFeedback}
                        title="Save this sync as manual-only (no schedule)"
                        onClick={() => handleSave(false)}
                      >
                        {savingSchedule ? 'Saving…' : savedFeedback ? 'Saved' : 'Save'}
                      </Button>
                    </>
                  )}
                </div>
              </div>

              <div className={styles.scheduleBody}>
                {/* Schedule header */}
                <div className={styles.sectionHead}>
                  <Calendar size={16} style={{ fill: 'var(--cds-icon-secondary)' }} />
                  <span className={styles.sectionHeadTitle}>Schedule</span>
                </div>

                {/* Run this import */}
                <div className={styles.scheduleSection}>
                  <div className={styles.runImportRow}>
                    <span className={styles.runImportLabel}>Run this import</span>
                    <Dropdown
                      id="edit-syncs-run-mode"
                      type="inline"
                      titleText=""
                      label="Select mode"
                      items={RUN_MODE_OPTIONS}
                      itemToString={(item: typeof RUN_MODE_OPTIONS[number] | null) => item?.label ?? ''}
                      selectedItem={RUN_MODE_OPTIONS.find((o) => o.id === (scheduleEnabled ? 'schedule' : 'manual'))}
                      onChange={(d: { selectedItem: typeof RUN_MODE_OPTIONS[number] | null }) => { setScheduleEnabled(d.selectedItem?.id === 'schedule'); dirty(); }}
                      className={styles.runImportDropdown}
                    />
                  </div>

                  {scheduleEnabled && (
                    <>
                      <h4 className={styles.scheduleDetailsHeading}>Schedule details</h4>

                      {/* Run every N unit */}
                      <div className={styles.fieldRow}>
                        <span className={styles.fieldRowLabel}>Run every</span>
                        <NumberInput
                          id="edit-syncs-interval"
                          hideLabel
                          label="Interval"
                          min={1}
                          max={999}
                          value={scheduleInterval}
                          onChange={(_e: any, state: { value: number | string }) => { setScheduleInterval(Math.max(1, Number(state.value) || 1)); dirty(); }}
                          className={styles.intervalInput}
                        />
                        <Dropdown
                          id="edit-syncs-unit"
                          type="inline"
                          titleText=""
                          label="Select unit"
                          items={UNIT_OPTIONS}
                          itemToString={(item: typeof UNIT_OPTIONS[number] | null) => item?.label ?? ''}
                          selectedItem={UNIT_OPTIONS.find((u) => u.value === scheduleUnit)}
                          onChange={(d: { selectedItem: typeof UNIT_OPTIONS[number] | null }) => { setScheduleUnit(d.selectedItem?.value ?? 'days'); dirty(); }}
                          className={styles.unitDropdown}
                        />
                      </div>

                      {/* At time (only show for 'days' unit) */}
                      {scheduleUnit === 'days' && (
                        <div className={styles.fieldRow}>
                          <span className={styles.fieldRowLabel}>At</span>
                          <TextInput
                            id="edit-syncs-time"
                            hideLabel
                            labelText="Time"
                            value={scheduleTime}
                            onChange={(e) => { setScheduleTime(e.target.value); dirty(); }}
                            placeholder="12:00"
                            className={styles.timeInput}
                          />
                          <ContentSwitcher
                            selectedIndex={scheduleAmPm === 'AM' ? 0 : 1}
                            onChange={({ index }) => { setScheduleAmPm(index === 0 ? 'AM' : 'PM'); dirty(); }}
                            size="sm"
                          >
                            <Switch name="am" text="AM" />
                            <Switch name="pm" text="PM" />
                          </ContentSwitcher>
                        </div>
                      )}

                      {/* Timezone */}
                      <div className={styles.fieldRow}>
                        <span className={styles.fieldRowLabel} />
                        <Dropdown
                          id="edit-syncs-timezone"
                          type="inline"
                          titleText=""
                          label="Select timezone"
                          items={TIMEZONES}
                          itemToString={(item: typeof TIMEZONES[number] | null) => item?.label ?? ''}
                          selectedItem={TIMEZONES.find((tz) => tz.value === scheduleTimezone)}
                          onChange={(d: { selectedItem: typeof TIMEZONES[number] | null }) => { setScheduleTimezone(d.selectedItem?.value ?? 'Europe/Madrid'); dirty(); }}
                          className={styles.timezoneDropdown}
                        />
                      </div>
                    </>
                  )}
                </div>

                {/* Details — collapsed by default, reflects persisted state only */}
                <Accordion className={styles.detailsAccordion}>
                  <AccordionItem title="Details">
                    <div className={styles.detailsList}>
                      {/* Output dataset */}
                      <DetailRow label="Output dataset">
                        <span className={styles.datasetChip}>
                          <DataBase size={13} style={{ fill: 'var(--cds-link-primary)' }} />
                          {focusedSync.name}
                        </span>
                      </DetailRow>

                      {/* Source — real integration logo + display name */}
                      <DetailRow label="Source">
                        <span className={styles.sourceChip}>
                          {sourceLogo ? (
                            <span aria-hidden className={styles.sourceLogo}>
                              <Image src={sourceLogo} alt={sourceName || serviceType || 'source'} fill sizes="14px" style={{ objectFit: 'contain' }} />
                            </span>
                          ) : (
                            <DataBase size={13} style={{ fill: 'var(--cds-link-primary)' }} />
                          )}
                          {sourceName ? sourceName : serviceType ? serviceType.charAt(0).toUpperCase() + serviceType.slice(1) : 'PostgreSQL'}
                        </span>
                      </DetailRow>

                      {/* Location — deep-links to the sync's folder in Project & Files */}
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
                            className={styles.locationLink}
                          >
                            <FolderOpen size={13} />
                            {focusedSync.path}
                          </a>
                        ) : (
                          <span className={styles.locationEmpty}>
                            <FolderOpen size={13} />
                            —
                          </span>
                        )}
                      </DetailRow>

                      {/* Build status */}
                      <DetailRow label="Build details">
                        {(() => {
                          const s = BUILD_STATUS[focusedSync.status];
                          const StatusIcon = s.Icon;
                          return (
                            <span className={styles.buildStatusChip} style={{ color: s.color }}>
                              <StatusIcon size={13} style={{ fill: s.color }} />
                              {s.label}
                              {focusedSync.last_sync_at && (
                                <span className={styles.buildStatusMeta}>
                                  on {new Date(focusedSync.last_sync_at).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}, {new Date(focusedSync.last_sync_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
                                </span>
                              )}
                            </span>
                          );
                        })()}
                      </DetailRow>

                      {/* Row count */}
                      {focusedSync.row_count != null && focusedSync.row_count > 0 && (
                        <DetailRow label="Rows">
                          <span className={styles.rowCountChip}>
                            <List size={13} />
                            {focusedSync.row_count.toLocaleString()}
                          </span>
                        </DetailRow>
                      )}

                      {/* Next run — persisted state only */}
                      <DetailRow label="Next run">
                        {focusedSync.schedule?.enabled ? (
                          <span className={styles.nextRunRow}>
                            <Tag type="blue" size="sm" renderIcon={Time}>Every {focusedSync.schedule.interval} {focusedSync.schedule.unit}</Tag>
                            <Button kind="danger--ghost" size="sm" renderIcon={Close} onClick={handleDropSchedule}>Drop</Button>
                          </span>
                        ) : (
                          <Tag type="cool-gray" size="sm" renderIcon={TouchInteraction} className={styles.manualTag}>Manual</Tag>
                        )}
                      </DetailRow>

                      {/* Sync RID */}
                      <DetailRow label="Sync RID">
                        <span className={styles.ridChip}>
                          <span>{focusedSync.id}</span>
                          <CopyButton
                            align="top"
                            iconDescription="Copy sync RID"
                            onClick={() => navigator.clipboard.writeText(focusedSync.id)}
                          />
                        </span>
                      </DetailRow>

                      {/* Created at */}
                      {focusedSync.created_at && (
                        <DetailRow label="Created">
                          <span className={styles.createdChip}>
                            <Calendar size={13} />
                            {new Date(focusedSync.created_at).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
                          </span>
                        </DetailRow>
                      )}
                    </div>
                  </AccordionItem>
                </Accordion>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* ══ STICKY FOOTER ══ */}
      {syncs.length > 0 && panelMode === 'overview' && (
        <div className={styles.footer}>
          <span className={styles.footerLabel}>Configure {syncs.length} sync{syncs.length !== 1 ? 's' : ''}</span>
          <Button kind="primary" size="sm" renderIcon={PlayFilled} onClick={handleRunAll}>Run all syncs</Button>
        </div>
      )}
    </div>
  );
}
