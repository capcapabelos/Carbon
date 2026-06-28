// components/sources/explore/NewMediaSetSyncView.tsx
// Palantir Node — "New media set sync" configuration view (source → media set).
//
// Opened from the Overview "Media set syncs" capability card ("+ New") on a
// media-capable source (S3, Azure Blob, …). Rendered as a sub-view of
// SourceDetailView; the 3rd breadcrumb segment is published via onSubViewChange.
//
// This is the EXTENDED (full-page) form of the Project & Files "Create media set"
// modal (CreateMediaSetModal): the same media-set creation primitives — the
// media-family grid (MEDIA_SCHEMAS SSOT), primary + additional formats, retention
// and transaction policy — laid out as a left-rail wizard with a second
// "Sync configuration" section for the source-side pull settings.
//
// UI-first: there is no media-sync backend yet, so Save is an honest stub (the
// media import engine — listing, format conversion, transactional writes — is a
// later iteration, mirroring how Table exports / CDC syncs landed UI-first).

'use client';

import React, { useState, useCallback, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import styles from '@/app/(app)/[slug]/integraciones/integrations.module.css';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import ProjectLocationPicker from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import type { LocationSelection } from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import { MEDIA_SCHEMAS, MULTIMODAL, type MediaSchema } from '@/lib/media/mediaTypes';
import EditBuildPolicyModal from './EditBuildPolicyModal';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import { openProjectFile } from '@/components/workspace/tabs/projects/openProjectFile';

interface NewMediaSetSyncViewProps {
  userId: string;
  serviceId: string;      // integration.id, e.g. 's3'
  credentialId: string | null;
  sourceName: string;     // connection display name → header subtitle
  serviceName: string;    // service display name, e.g. 'Amazon S3'
  loadMediaSync?: any;    // editing a saved sync (stub — no backend yet)
  onTitleChange?: (label: string) => void;
  onBack: () => void;
}

const BLUE = '#2d72d2';
type SectionId = 'media' | 'sync';

const SECTIONS: { id: SectionId; label: string }[] = [
  { id: 'media', label: 'Media set creation' },
  { id: 'sync', label: 'Sync configuration' },
];

const RUN_UNITS = ['Hour', 'Day', 'Week', 'Month'];
const TIMEZONES = [
  'Madrid (CEST) +02:00',
  'UTC +00:00',
  'London (BST) +01:00',
  'New York (EDT) -04:00',
  'Los Angeles (PDT) -07:00',
  'Singapore (SGT) +08:00',
];

const RETENTION_OPTIONS: { id: string; label: string }[] = [
  { id: '24h', label: '24 hours' },
  { id: '7d', label: '7 days' },
  { id: '30d', label: '30 days' },
  { id: '90d', label: '90 days' },
  { id: '365d', label: '365 days' },
  { id: 'never', label: 'Never delete' },
];

function pad(n: number): string { return String(n).padStart(2, '0'); }
function localStamp(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
function formatOption(fmt: string): string {
  return `${fmt} (.${fmt.toLowerCase()})`;
}

// ── Small shared bits (mirrors CreateMediaSetModal) ──────────────────

function Radio({ selected }: { selected: boolean }) {
  return (
    <span style={{ width: 16, height: 16, flexShrink: 0, borderRadius: '50%', border: `1.5px solid ${selected ? BLUE : 'var(--ws-border-strong)'}`, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
      {selected && <span style={{ width: 8, height: 8, borderRadius: '50%', background: BLUE }} />}
    </span>
  );
}

function Toggle({ on, onClick }: { on: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on}
      style={{ width: 36, height: 20, flexShrink: 0, borderRadius: 10, border: 'none', padding: 0, cursor: 'pointer', position: 'relative', background: on ? BLUE : 'var(--ws-text-quaternary)', transition: 'background .15s' }}>
      <span style={{ position: 'absolute', top: 2, left: on ? 18 : 2, width: 16, height: 16, borderRadius: '50%', background: '#fff', boxShadow: '0 1px 2px rgba(0,0,0,.25)', transition: 'left .15s' }} />
    </button>
  );
}

function TransactionCard({ selected, onSelect, title, subtitle, bullets, recommended }: {
  selected: boolean; onSelect: () => void; title: string; subtitle: string; bullets: string[]; recommended?: boolean;
}) {
  return (
    <div onClick={onSelect}
      style={{ border: `1px solid ${selected ? BLUE : 'var(--ws-border-strong)'}`, background: selected ? 'rgba(45,114,210,.05)' : 'var(--ws-bg-elevated)', borderRadius: 4, padding: '13px 16px', cursor: 'pointer', flex: 1, minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <span style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--ws-text)' }}>{title}</span>
        <span style={{ flex: 1 }} />
        {recommended && <span style={{ fontSize: 11, fontWeight: 600, color: BLUE, background: 'rgba(45,114,210,.12)', borderRadius: 3, padding: '2px 7px' }}>Recommended</span>}
        <Radio selected={selected} />
      </div>
      <div style={{ fontSize: 12, color: 'var(--ws-text-secondary)', marginTop: 4 }}>{subtitle}</div>
      <ul style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 12.5, color: 'var(--ws-text-secondary)', lineHeight: 1.5 }}>
        {bullets.map((b) => <li key={b}>{b}</li>)}
      </ul>
    </div>
  );
}

// A single filter row: bold label + description on the left, toggle on the right,
// and an optional input revealed underneath when the filter is enabled.
function FilterRow({ label, desc, on, onToggle, last, children }: {
  label: string; desc: string; on: boolean; onToggle: () => void; last?: boolean; children?: React.ReactNode;
}) {
  return (
    <div style={{ padding: '14px 0', borderBottom: last ? 'none' : '1px solid var(--ws-border-subtle)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
        <div style={{ flex: 1, minWidth: 0, fontSize: 13.5, fontWeight: 600, color: 'var(--ws-text)' }}>{label}</div>
        <Toggle on={on} onClick={onToggle} />
      </div>
      {on && children && <div style={{ marginTop: 10 }}>{children}</div>}
      <div style={{ fontSize: 12.5, color: 'var(--ws-text-secondary)', marginTop: on && children ? 8 : 4, lineHeight: 1.45 }}>{desc}</div>
    </div>
  );
}

// A compact custom dropdown (button + chevron, click-outside-to-close popover).
// `caret: 'updown'` renders the AM/PM stepper glyph instead of a down chevron.
function Select({ value, options, onChange, caret = 'down' }: {
  value: string; options: string[]; onChange: (v: string) => void; caret?: 'down' | 'updown';
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open]);
  return (
    <div ref={ref} style={{ position: 'relative', width: '100%', minWidth: 0 }}>
      <button type="button" onClick={() => setOpen((o) => !o)}
        style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '7px 11px', background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)', borderRadius: 3, fontSize: 13, color: 'var(--ws-text)', cursor: 'pointer', fontFamily: 'inherit' }}>
        <span style={{ flex: 1, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{value}</span>
        {renderIconByName(caret === 'updown' ? 'double-caret-vertical' : 'chevron-down', 14, 'var(--ws-text-tertiary)')}
      </button>
      {open && (
        <div style={{ position: 'absolute', top: 'calc(100% + 4px)', left: 0, right: 0, minWidth: 150, maxHeight: 260, overflowY: 'auto', background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)', borderRadius: 4, boxShadow: '0 8px 24px rgba(0,0,0,.18)', zIndex: 20, padding: 4 }}>
          {options.map((o) => (
            <div key={o} onClick={() => { onChange(o); setOpen(false); }}
              style={{ padding: '7px 10px', borderRadius: 3, cursor: 'pointer', fontSize: 13, color: o === value ? '#2d72d2' : 'var(--ws-text)', background: o === value ? 'var(--ws-bg-subtle)' : 'transparent', whiteSpace: 'nowrap' }}>
              {o}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function NewMediaSetSyncView({ userId, serviceId, credentialId, sourceName, serviceName, loadMediaSync, onTitleChange, onBack }: NewMediaSetSyncViewProps) {
  const { navigateTo, trackRecent } = useWorkspace();
  // The two rail items are scroll anchors into ONE continuous page (Sync
  // configuration sits directly below Transaction policy — not a separate view).
  const [section, setSection] = useState<SectionId>('media');
  const contentRef = useRef<HTMLDivElement>(null);
  const mediaRef = useRef<HTMLDivElement>(null);
  const syncRef = useRef<HTMLDivElement>(null);

  // Auto-named like Foundry ("New sync - <timestamp>"); the start time is stamped
  // once on mount and shown read-only in the header + destination breadcrumb.
  const started = useRef<Date>(new Date()).current;
  const syncName = `New sync - ${localStamp(started)}`;
  const startedIso = started.toISOString();

  const [location, setLocation] = useState<LocationSelection | null>(null);
  const [locationPickerOpen, setLocationPickerOpen] = useState(false);

  // Media-set schema (the family the synced items are stored as). Image by default.
  const allSchemas: MediaSchema[] = [...MEDIA_SCHEMAS, MULTIMODAL];
  const [schemaId, setSchemaId] = useState<string>('image');
  const [additionalFormats, setAdditionalFormats] = useState<string[]>([]);
  const [addOpen, setAddOpen] = useState(false);
  const addRef = useRef<HTMLDivElement>(null);

  const [transactionPolicy, setTransactionPolicy] = useState<'transactionless' | 'transactional'>('transactionless');

  // Additional constraints (collapsed by default) → retention policy.
  const [constraintsOpen, setConstraintsOpen] = useState(false);
  const [retentionEnabled, setRetentionEnabled] = useState(false);
  const [retentionWindow, setRetentionWindow] = useState('never');
  const [retentionOpen, setRetentionOpen] = useState(false);
  const retentionRef = useRef<HTMLDivElement>(null);

  // Sync configuration (source pull side).
  const [scheduleMode, setScheduleMode] = useState<'manual' | 'scheduled'>('manual');
  const [runEveryN, setRunEveryN] = useState('1');
  const [runEveryUnit, setRunEveryUnit] = useState('Day');
  const [atHour, setAtHour] = useState('12');
  const [atMinute, setAtMinute] = useState('00');
  const [atMeridiem, setAtMeridiem] = useState('AM');
  const [timezone, setTimezone] = useState(TIMEZONES[0]);
  const [excludeSynced, setExcludeSynced] = useState(false);
  const [pathMatchOn, setPathMatchOn] = useState(false);
  const [pathMatch, setPathMatch] = useState('');
  const [sizeLimitOn, setSizeLimitOn] = useState(false);
  const [sizeLimit, setSizeLimit] = useState('');
  const [ignoreNonSchema, setIgnoreNonSchema] = useState(false);
  // Build policy = declarative YAML controlling WHEN the sync may run (always /
  // never / frequency / time / and / or). Default "always"; edited in a modal.
  const [buildPolicyOpen, setBuildPolicyOpen] = useState(false);
  const [buildPolicyYaml, setBuildPolicyYaml] = useState('type: always\nalways: {}');
  const [buildPolicyLabel, setBuildPolicyLabel] = useState('Always');
  // Detail phase = the view that pops after "Save media set sync": Overview +
  // Configuration tabs, mirroring the table-export Save→detail flow. UI-first.
  const [phase, setPhase] = useState<'config' | 'detail'>('config');
  const [detailTab, setDetailTab] = useState<'overview' | 'configuration'>('overview');
  const [syncRid, setSyncRid] = useState('');
  const [ridCopied, setRidCopied] = useState(false);
  // The created output media set's project_files row (for "Open output media set").
  const [mediaSetFile, setMediaSetFile] = useState<any>(null);
  // Snapshot of the editable config at the last save — the detail "Editing media
  // sync" Save stays disabled until the current config differs from it.
  const [savedSnapshot, setSavedSnapshot] = useState('');

  const [saving, setSaving] = useState(false);

  const schema = allSchemas.find((s) => s.id === schemaId) ?? MEDIA_SCHEMAS[0];
  const primary = schema.formats[0] || '';
  const addOptions = schema.formats.filter((f) => f !== primary && !additionalFormats.includes(f));

  useEffect(() => { onTitleChange?.(syncName); }, [syncName]); // eslint-disable-line react-hooks/exhaustive-deps

  // Close the dropdowns on outside click.
  useEffect(() => {
    if (!addOpen && !retentionOpen) return;
    const handler = (e: MouseEvent) => {
      if (addOpen && addRef.current && !addRef.current.contains(e.target as Node)) setAddOpen(false);
      if (retentionOpen && retentionRef.current && !retentionRef.current.contains(e.target as Node)) setRetentionOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [addOpen, retentionOpen]);

  const selectSchema = useCallback((s: MediaSchema) => {
    setSchemaId(s.id);
    setAdditionalFormats([]);
  }, []);

  // Serialized snapshot of the editable config (Filters + Build policy) — what
  // the detail-tab Save persists. `isDirty` drives whether that Save is enabled.
  const configSnapshot = JSON.stringify({
    excludeSynced, pathMatchOn, pathMatch, sizeLimitOn, sizeLimit, ignoreNonSchema, buildPolicyYaml,
  });
  const isDirty = configSnapshot !== savedSnapshot;

  const handleSave = async () => {
    if (saving || !location) return;
    setSaving(true);
    try {
      const rid = `ri.magritte..media-extract.${crypto.randomUUID()}`;
      // The sync config rides on the OUTPUT media set's metadata — that media set
      // is the sync target (where the source's files land on each run).
      const mediaSync = {
        source: serviceId,
        credentialId,
        syncRid: rid,
        filters: {
          excludeAlreadySynced: excludeSynced,
          pathMatches: pathMatchOn ? pathMatch : null,
          fileSizeLimitBytes: sizeLimitOn ? sizeLimit : null,
          ignoreNonSchema,
        },
        schedule: scheduleMode === 'scheduled'
          ? { mode: 'scheduled', runEvery: { every: runEveryN, unit: runEveryUnit }, at: { hour: atHour, minute: atMinute, meridiem: atMeridiem }, timezone }
          : { mode: 'manual' },
        buildPolicy: buildPolicyYaml,
      };
      // Create the output media set at the chosen Project & Files location, fully
      // configured (schema/format/transaction/retention) + the sync config. Same
      // endpoint the "Create media set" wizard uses (handleMediaSetCreate).
      const resp = await fetch('/api/projects/media-set', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: location.projectId,
          parentId: location.folderId,
          name: syncName,
          schemaType: schemaId,
          schemaLabel: schema.label,
          primaryFormat: primary || null,
          additionalFormats,
          transactionPolicy,
          retention: { enabled: retentionEnabled, window: retentionWindow },
          mediaSync,
        }),
      });
      if (!resp.ok) {
        const e = await resp.json().catch(() => ({}));
        throw new Error(e?.message || e?.error || 'Failed to create the output media set');
      }
      const data = await resp.json();
      setMediaSetFile(data?.file ?? null);
      setSyncRid(rid);
      setSavedSnapshot(configSnapshot);
      setDetailTab('overview');
      setPhase('detail');
      onTitleChange?.(syncName);
      toast.success('Media set sync saved', { description: `Output media set created in ${location.projectName}.` });
    } catch (e: any) {
      toast.error(e?.message || 'Failed to save media set sync');
    } finally {
      setSaving(false);
    }
  };

  const copyRid = useCallback(() => {
    if (!syncRid) return;
    try { navigator.clipboard?.writeText(syncRid); } catch { /* noop */ }
    setRidCopied(true);
    setTimeout(() => setRidCopied(false), 1500);
  }, [syncRid]);

  // Open the created output media set in Project & Files (its DataAssetView).
  const openMediaSet = () => {
    if (mediaSetFile) openProjectFile(mediaSetFile, { navigateTo: (v) => navigateTo(v as any), trackRecent });
    else toast.info('Output media set', { description: 'Save the sync first to create it.' });
  };

  // A blue, underlined link to the output media set — reused in the Overview
  // Properties and the editing Configuration's Media set card.
  const mediaSetLink = (
    <button onClick={openMediaSet}
      style={{ border: 'none', background: 'none', padding: 0, font: 'inherit', color: '#2d72d2', textDecoration: 'underline', cursor: 'pointer', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%', textAlign: 'left' }}>
      {syncName}
    </button>
  );

  // Rail click → smooth-scroll to the section. Scroll → highlight the section
  // currently in view (lightweight scroll spy via bounding rects, robust to the
  // offsetParent). Both sections render on one scrollable page.
  const goToSection = useCallback((id: SectionId) => {
    setSection(id);
    (id === 'media' ? mediaRef : syncRef).current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);
  const handleScroll = useCallback(() => {
    const c = contentRef.current;
    const sync = syncRef.current;
    if (!c || !sync) return;
    const top = sync.getBoundingClientRect().top - c.getBoundingClientRect().top;
    setSection(top <= c.clientHeight * 0.3 ? 'sync' : 'media');
  }, []);

  // ── Media set creation section ──────────────────────────────────────
  const mediaSection = (
    <div style={{ maxWidth: 880, width: '100%', margin: '0 auto', padding: '28px 40px' }}>
      <h2 style={{ fontSize: 20, fontWeight: 600, margin: '0 0 22px', color: 'var(--ws-text)' }}>Media set creation</h2>

      {/* Confirm destination for output media set */}
      <div className={styles.wizCard}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
          <h4 className={styles.wizCardHeading} style={{ margin: 0 }}>Confirm destination for output media set</h4>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0, fontSize: 12, color: 'var(--ws-text-secondary)' }}>
            {renderIconByName('git-branch', 13, 'currentColor')} master
          </span>
        </div>
        {/* Breadcrumb path → output media set (New) */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: '9px 12px', border: '1px solid var(--ws-border)', borderRadius: 3, background: 'var(--ws-bg-elevated)' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#2d72d2', fontSize: 13, minWidth: 0 }}>
            {renderIconByName('projects', 15, '#8b949e')}
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{location?.projectName || `${sourceName} output`}</span>
          </span>
          {location?.folderPath && (
            <>
              <span style={{ color: 'var(--ws-text-tertiary)' }}>{renderIconByName('chevron-right', 13, 'currentColor')}</span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--ws-text-secondary)', fontSize: 13, minWidth: 0 }}>
                {renderIconByName('folder-close', 15, '#E8A838')}
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{location.folderPath.split('/').filter(Boolean).pop() || location.projectName}</span>
              </span>
            </>
          )}
          <span style={{ color: 'var(--ws-text-tertiary)' }}>{renderIconByName('chevron-right', 13, 'currentColor')}</span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--ws-text)', fontSize: 13, minWidth: 0 }}>
            {renderIconByName(schema.icon, 15, schema.color)}
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{syncName}</span>
          </span>
          <span style={{ flexShrink: 0, padding: '2px 9px', borderRadius: 3, fontSize: 11.5, fontWeight: 500, color: '#0f9960', background: 'rgba(15,153,96,0.1)', border: '1px solid rgba(15,153,96,0.25)' }}>New</span>
        </div>
        {/* Location — exactly like table exports: pick where the output media set
            lands in Project & Files (defaults to the source's output folder). */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 14 }}>
          <label className={styles.wizFieldLabel}>Location</label>
          {location ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', border: '1px solid var(--ws-border)', borderRadius: 3, background: 'var(--ws-bg-elevated)' }}>
              <span style={{ display: 'inline-flex', flexShrink: 0 }}>{renderIconByName('folder-open', 18, '#E8A838')}</span>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: 13, color: 'var(--ws-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{location.folderPath.split('/').filter(Boolean).pop() || location.projectName}</div>
                <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{location.folderPath}</div>
              </div>
              <button onClick={() => setLocationPickerOpen(true)} style={{ flexShrink: 0, border: '1px solid var(--ws-border)', borderRadius: 3, background: 'transparent', cursor: 'pointer', color: 'var(--ws-text-secondary)', fontSize: 12.5, fontWeight: 500, padding: '5px 12px', fontFamily: 'inherit' }}>Change</button>
            </div>
          ) : (
            <button onClick={() => setLocationPickerOpen(true)} style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-start', gap: 8, width: '100%', padding: '10px 12px', border: '1px solid var(--ws-border)', borderRadius: 3, background: 'var(--ws-bg-elevated)', cursor: 'pointer', color: 'var(--ws-text)', fontSize: 13, fontWeight: 500, fontFamily: 'inherit' }}>
              <span style={{ display: 'inline-flex', flexShrink: 0 }}>{renderIconByName('folder-open', 15, '#E8A838')}</span>
              Select location
            </button>
          )}
          <span style={{ fontSize: 12, lineHeight: 1.45, color: 'var(--ws-text-tertiary)' }}>Choose where the output media set is saved in Project &amp; Files. By default, syncs use the source&apos;s output folder.</span>
        </div>
      </div>

      {/* Media family grid (extended form of the modal's schema dropdown) */}
      <div className={styles.wizCard}>
        <h4 className={styles.wizCardHeading}>Media set type</h4>
        <p style={{ fontSize: 12.5, color: 'var(--ws-text-secondary)', margin: '0 0 14px', lineHeight: 1.5 }}>
          Choose the kind of media items this set will store. Items are converted to the type&apos;s primary format on import.
        </p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 10 }}>
          {allSchemas.map((s) => {
            const sel = s.id === schemaId;
            const sub = s.id === MULTIMODAL.id
              ? 'No format constraints'
              : s.formats.slice(0, 4).join(', ') + (s.formats.length > 4 ? ', …' : '');
            return (
              <button key={s.id} onClick={() => selectSchema(s)}
                style={{ display: 'flex', alignItems: 'center', gap: 11, textAlign: 'left', padding: '11px 13px', borderRadius: 4, cursor: 'pointer', background: sel ? 'rgba(45,114,210,0.04)' : 'var(--ws-bg-elevated)', border: `1.5px solid ${sel ? BLUE : 'var(--ws-border)'}` }}>
                <span style={{ width: 40, height: 40, flexShrink: 0, borderRadius: 4, background: 'var(--ws-bg-subtle)', border: '1px solid var(--ws-border-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  {renderIconByName(s.icon, 22, s.color)}
                </span>
                <span style={{ minWidth: 0, flex: 1 }}>
                  <span style={{ display: 'block', fontSize: 13.5, fontWeight: 600, color: 'var(--ws-text)' }}>{s.label}</span>
                  <span style={{ display: 'block', fontSize: 11.5, color: 'var(--ws-text-tertiary)', marginTop: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{sub}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Format card */}
      {schema.id !== MULTIMODAL.id && (
        <div className={styles.wizCard}>
          <h4 className={styles.wizCardHeading}>Format</h4>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 16 }}>
            <label className={styles.wizFieldLabel}>Primary media format</label>
            <span style={{ fontSize: 12, color: 'var(--ws-text-tertiary)' }}>Media items will be stored in this format.</span>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '9px 12px', border: '1px solid var(--ws-border)', borderRadius: 3, background: 'var(--ws-bg-subtle)', fontSize: 13, color: 'var(--ws-text)' }}>
              <span>{formatOption(primary)}</span>
              {renderIconByName('lock', 13, 'var(--ws-text-quaternary)')}
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }} ref={addRef}>
            <label className={styles.wizFieldLabel}>Additional media input formats <span style={{ color: '#2d72d2', fontWeight: 500 }}>(optional)</span></label>
            <span style={{ fontSize: 12, color: 'var(--ws-text-tertiary)' }}>Media items of these formats will be converted to the primary format upon import.</span>
            <div style={{ position: 'relative' }}>
              <div onClick={() => setAddOpen((o) => !o)}
                style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', minHeight: 38, padding: '6px 10px', background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)', borderRadius: 3, cursor: 'pointer' }}>
                {additionalFormats.length === 0 ? (
                  <span style={{ fontSize: 13, color: 'var(--ws-text-tertiary)' }}>Select media formats</span>
                ) : additionalFormats.map((f) => (
                  <span key={f} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '2px 4px 2px 8px', background: 'var(--ws-bg-subtle)', border: '1px solid var(--ws-border-subtle)', borderRadius: 3, fontSize: 12, color: 'var(--ws-text)' }}>
                    {formatOption(f)}
                    <button aria-label={`Remove ${f}`} onClick={(e) => { e.stopPropagation(); setAdditionalFormats((prev) => prev.filter((x) => x !== f)); }}
                      style={{ display: 'inline-flex', border: 'none', background: 'none', color: 'var(--ws-text-tertiary)', cursor: 'pointer', padding: 0 }}>
                      {renderIconByName('cross', 11, 'currentColor')}
                    </button>
                  </span>
                ))}
              </div>
              {addOpen && addOptions.length > 0 && (
                <div style={{ position: 'absolute', top: 'calc(100% + 4px)', left: 0, right: 0, maxHeight: 240, overflowY: 'auto', background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)', borderRadius: 4, boxShadow: '0 8px 24px rgba(0,0,0,.18)', zIndex: 5, padding: 4 }}>
                  {addOptions.map((f) => (
                    <div key={f} onClick={() => { setAdditionalFormats((prev) => [...prev, f]); setAddOpen(false); }}
                      style={{ padding: '8px 10px', borderRadius: 3, cursor: 'pointer', fontSize: 13, color: 'var(--ws-text)' }}>
                      {formatOption(f)}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Additional constraints (expandable) → retention */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '6px 0 14px' }}>
        <span style={{ flex: 1, height: 1, background: 'var(--ws-border-subtle)' }} />
        <button onClick={() => setConstraintsOpen((o) => !o)}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, border: 'none', background: 'none', cursor: 'pointer', color: 'var(--ws-text-secondary)', fontSize: 13, fontWeight: 500, fontFamily: 'inherit' }}>
          {renderIconByName(constraintsOpen ? 'minus' : 'plus', 14, 'currentColor')} Additional constraints
        </button>
        <span style={{ flex: 1, height: 1, background: 'var(--ws-border-subtle)' }} />
      </div>
      {constraintsOpen && (
        <div className={styles.wizCard} ref={retentionRef}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
            <div style={{ flex: 1 }}>
              <h4 className={styles.wizCardHeading} style={{ margin: '0 0 3px' }}>Retention policy</h4>
              <p style={{ fontSize: 12.5, color: 'var(--ws-text-secondary)', margin: 0, lineHeight: 1.45 }}>
                Media items will only be accessible for the configured retention window, after which they will be permanently deleted.
              </p>
            </div>
            <Toggle on={retentionEnabled} onClick={() => setRetentionEnabled((v) => !v)} />
          </div>
          {retentionEnabled && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--ws-border-subtle)' }}>
              <span style={{ flex: 1, fontSize: 13, color: 'var(--ws-text)' }}>Permanently delete <strong style={{ fontWeight: 600 }}>all media items older than</strong></span>
              <div style={{ position: 'relative' }}>
                <button onClick={() => setRetentionOpen((o) => !o)}
                  style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 160, padding: '7px 11px', background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)', borderRadius: 3, fontSize: 13, color: 'var(--ws-text)', cursor: 'pointer' }}>
                  <span style={{ flex: 1, textAlign: 'left' }}>{RETENTION_OPTIONS.find((o) => o.id === retentionWindow)?.label}</span>
                  {renderIconByName('chevron-down', 14, 'var(--ws-text-tertiary)')}
                </button>
                {retentionOpen && (
                  <div style={{ position: 'absolute', top: 'calc(100% + 4px)', right: 0, minWidth: 180, background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)', borderRadius: 4, boxShadow: '0 8px 24px rgba(0,0,0,.18)', zIndex: 5, padding: 4 }}>
                    {RETENTION_OPTIONS.map((o) => (
                      <div key={o.id} onClick={() => { setRetentionWindow(o.id); setRetentionOpen(false); }}
                        style={{ padding: '8px 10px', borderRadius: 3, cursor: 'pointer', fontSize: 13, color: o.id === retentionWindow ? '#2d72d2' : 'var(--ws-text)', background: o.id === retentionWindow ? 'var(--ws-bg-subtle)' : 'transparent' }}>
                        {o.label}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Transaction policy */}
      <div className={styles.wizCard}>
        <h4 className={styles.wizCardHeading}>Transaction policy</h4>
        <div style={{ display: 'flex', gap: 12 }}>
          <TransactionCard
            selected={transactionPolicy === 'transactionless'}
            onSelect={() => setTransactionPolicy('transactionless')}
            title="Transactionless" recommended
            subtitle="Updates reflected immediately."
            bullets={['Writes are immediately reflected per item', 'Failures are limited to an item', 'No snapshot concept: deletion and overwrite happen per-item']}
          />
          <TransactionCard
            selected={transactionPolicy === 'transactional'}
            onSelect={() => setTransactionPolicy('transactional')}
            title="Transactional"
            subtitle="Transaction-based guarantees, similar to datasets."
            bullets={['One open transaction at a time per media set', 'Maximum of 10,000 files written per transaction', 'No writes committed upon build failure', 'Supports snapshot and incremental builds']}
          />
        </div>
      </div>
    </div>
  );

  // Filters + Build policy cards — shared by the creation Sync config (config
  // phase) and the detail "Editing media sync" config (Configuration tab).
  const filtersCard = (
    <div className={styles.wizCard} style={{ padding: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '14px 18px', borderBottom: '1px solid var(--ws-border-subtle)', fontSize: 14, fontWeight: 600, color: 'var(--ws-text)' }}>
        {renderIconByName('filter', 15, 'var(--ws-text-secondary)')} Filters
      </div>
      <div style={{ padding: '0 18px' }}>
        <FilterRow label="Exclude files already synced" desc="If enabled, do not re-ingest files with a path that already exists in the media set." on={excludeSynced} onToggle={() => setExcludeSynced((v) => !v)} />
        <FilterRow label="Path matches" desc="Only sync files whose path (relative to the root of the source) matches the regular expression." on={pathMatchOn} onToggle={() => setPathMatchOn((v) => !v)}>
          <input className={styles.wizFieldInput} value={pathMatch} onChange={(e) => setPathMatch(e.target.value)} placeholder="Enter a regular expression…" />
        </FilterRow>
        <FilterRow label="File size limit" desc="If specified, only upload items whose size does not exceed this limit." on={sizeLimitOn} onToggle={() => setSizeLimitOn((v) => !v)}>
          <div style={{ display: 'flex', alignItems: 'stretch', border: '1px solid var(--ws-border)', borderRadius: 3, background: 'var(--ws-bg-elevated)', overflow: 'hidden' }}>
            <input type="number" min={0} value={sizeLimit} onChange={(e) => setSizeLimit(e.target.value)} placeholder="Enter a numeric limit on file size…"
              style={{ flex: 1, minWidth: 0, border: 'none', outline: 'none', background: 'transparent', padding: '8px 11px', fontSize: 13, color: 'var(--ws-text)', fontFamily: 'inherit' }} />
            <span style={{ display: 'flex', alignItems: 'center', padding: '0 11px', fontSize: 12.5, color: 'var(--ws-text-tertiary)', borderLeft: '1px solid var(--ws-border-subtle)' }}>bytes</span>
          </div>
        </FilterRow>
        <FilterRow last label="Ignore items not matching schema" desc="If true, any items which do not match the schema will simply be ignored. If false, items not matching the schema will cause the sync to fail." on={ignoreNonSchema} onToggle={() => setIgnoreNonSchema((v) => !v)} />
      </div>
    </div>
  );

  const buildPolicyCard = (
    <div className={styles.wizCard} style={{ padding: 0, marginBottom: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '14px 18px', borderBottom: '1px solid var(--ws-border-subtle)' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 9, fontSize: 14, fontWeight: 600, color: 'var(--ws-text)' }}>
          {renderIconByName('build', 15, 'var(--ws-text-secondary)')} Build policy
        </span>
        <button onClick={() => setBuildPolicyOpen(true)}
          style={{ flexShrink: 0, border: '1px solid var(--ws-border)', borderRadius: 3, background: 'var(--ws-bg-elevated)', cursor: 'pointer', color: 'var(--ws-text)', fontSize: 12.5, fontWeight: 500, padding: '5px 14px', fontFamily: 'inherit' }}>
          Edit
        </button>
      </div>
      <div style={{ padding: '16px 18px' }}>
        <div style={{ fontSize: 13, color: 'var(--ws-text-secondary)', marginBottom: 10 }}>Control when your Sync is allowed to run.</div>
        <span style={{ display: 'inline-flex', padding: '3px 10px', borderRadius: 3, fontSize: 12, fontWeight: 500, color: '#0f9960', background: 'rgba(15,153,96,0.1)', border: '1px solid rgba(15,153,96,0.25)' }}>{buildPolicyLabel}</span>
      </div>
    </div>
  );

  // ── Sync configuration section (creation): Schedule + Filters + Build policy ──
  const syncSection = (
    <div style={{ maxWidth: 880, width: '100%', margin: '0 auto', padding: '28px 40px' }}>
      <h2 style={{ fontSize: 20, fontWeight: 600, margin: '0 0 22px', color: 'var(--ws-text)' }}>Sync configuration</h2>

      {/* Schedule — header row with a Manual / On schedule segmented control */}
      <div className={styles.wizCard}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 9, fontSize: 14, fontWeight: 600, color: 'var(--ws-text)' }}>
            {renderIconByName('calendar', 15, 'var(--ws-text-secondary)')} Schedule
          </span>
          <div style={{ display: 'inline-flex', border: '1px solid var(--ws-border)', borderRadius: 4, overflow: 'hidden', flexShrink: 0 }}>
            {([{ id: 'manual', label: 'Manual' }, { id: 'scheduled', label: 'On schedule' }] as const).map((o, i) => {
              const sel = scheduleMode === o.id;
              return (
                <button key={o.id} onClick={() => setScheduleMode(o.id)}
                  style={{ padding: '6px 14px', fontSize: 12.5, fontWeight: 500, fontFamily: 'inherit', cursor: 'pointer', border: 'none', borderLeft: i > 0 ? '1px solid var(--ws-border)' : 'none', background: sel ? 'var(--ws-bg-elevated)' : 'var(--ws-bg-subtle)', color: sel ? 'var(--ws-text)' : 'var(--ws-text-tertiary)' }}>
                  {o.label}
                </button>
              );
            })}
          </div>
        </div>
        {scheduleMode === 'scheduled' && (
          <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--ws-border-subtle)', display: 'grid', gridTemplateColumns: '84px 1fr', rowGap: 14, columnGap: 12, alignItems: 'center' }}>
            <span style={{ fontSize: 13, color: 'var(--ws-text-secondary)' }}>Run every</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input type="number" min={1} value={runEveryN} onChange={(e) => setRunEveryN(e.target.value)}
                style={{ width: 64, padding: '7px 10px', background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)', borderRadius: 3, fontSize: 13, color: 'var(--ws-text)', fontFamily: 'inherit', outline: 'none' }} />
              <div style={{ flex: 1, maxWidth: 320 }}><Select value={runEveryUnit} options={RUN_UNITS} onChange={setRunEveryUnit} /></div>
            </div>

            <span style={{ fontSize: 13, color: 'var(--ws-text-secondary)' }}>At</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input value={atHour} onChange={(e) => setAtHour(e.target.value.replace(/\D/g, '').slice(0, 2))} inputMode="numeric"
                style={{ width: 46, textAlign: 'center', padding: '7px 8px', background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)', borderRadius: 3, fontSize: 13, color: 'var(--ws-text)', fontFamily: 'inherit', outline: 'none' }} />
              <span style={{ color: 'var(--ws-text-secondary)' }}>:</span>
              <input value={atMinute} onChange={(e) => setAtMinute(e.target.value.replace(/\D/g, '').slice(0, 2))} inputMode="numeric"
                style={{ width: 46, textAlign: 'center', padding: '7px 8px', background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)', borderRadius: 3, fontSize: 13, color: 'var(--ws-text)', fontFamily: 'inherit', outline: 'none' }} />
              <div style={{ width: 80 }}><Select value={atMeridiem} options={['AM', 'PM']} onChange={setAtMeridiem} caret="updown" /></div>
            </div>

            <span />
            <div style={{ maxWidth: 230 }}><Select value={timezone} options={TIMEZONES} onChange={setTimezone} /></div>
          </div>
        )}
      </div>

      {filtersCard}

      {buildPolicyCard}
    </div>
  );

  // ── "Editing media sync" — the detail Configuration tab. Distinct from the
  //    creation flow: a Media set REFERENCE (not the type grid), then the shared
  //    Filters + Build policy. (No Subfolder, no branch, no Schedule — those live
  //    in the Overview's Manage schedules.) ──────────────────────────────────
  const editConfigBody = (
    <div style={{ maxWidth: 880, width: '100%', margin: '0 auto', padding: '28px 40px' }}>
      <h2 style={{ fontSize: 20, fontWeight: 600, margin: '0 0 22px', color: 'var(--ws-text)', textAlign: 'center' }}>Editing media sync</h2>

      {/* Media set — reference to the created output media set */}
      <div className={styles.wizCard}>
        <h4 className={styles.wizCardHeading}>Media set</h4>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0, fontSize: 13 }}>
          <span style={{ display: 'inline-flex', flexShrink: 0 }}>{renderIconByName('media', 15, '#2d72d2')}</span>
          {mediaSetLink}
        </span>
      </div>

      {filtersCard}

      {buildPolicyCard}
    </div>
  );

  // The config body (rail + stacked sections) — shown both in the config phase
  // and in the detail phase's Configuration tab.
  const configBody = (
    <div style={{ display: 'flex', flex: 1, minHeight: 0, overflow: 'hidden' }}>
      <aside style={{ width: 210, flexShrink: 0, padding: '16px 12px', borderRight: '1px solid var(--ws-border)', display: 'flex', flexDirection: 'column', gap: 2, background: 'var(--ws-bg-elevated)' }}>
        {SECTIONS.map((s) => {
          const active = s.id === section;
          return (
            <button key={s.id} onClick={() => goToSection(s.id)}
              style={{ display: 'flex', alignItems: 'center', width: '100%', padding: '9px 12px', borderRadius: 4, border: 'none', cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit', fontSize: 13.5, fontWeight: active ? 600 : 500, color: active ? '#2d72d2' : 'var(--ws-text-secondary)', background: active ? 'rgba(45,114,210,0.08)' : 'transparent' }}>
              {s.label}
            </button>
          );
        })}
      </aside>
      <main ref={contentRef} onScroll={handleScroll} className={styles.sdvContent} style={{ flex: 1, minWidth: 0, overflowY: 'auto' }}>
        <div ref={mediaRef}>{mediaSection}</div>
        <div ref={syncRef}>{syncSection}</div>
      </main>
    </div>
  );

  // ── Overview tab (detail phase) — calca the table-export overview ──
  const overviewBody = (
    <div style={{ maxWidth: 720, width: '100%', margin: '0 auto', padding: '28px 24px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 24 }}>
        <div style={{ width: 48, height: 48, borderRadius: 8, background: 'rgba(45,114,210,0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          {renderIconByName('import', 26, '#2d72d2')}
        </div>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 22, fontWeight: 600, color: 'var(--ws-text)' }}>Media sync for {syncName}</div>
          <div style={{ fontSize: 13, color: 'var(--ws-text-tertiary)' }}>{serviceName}</div>
        </div>
      </div>

      {/* Properties */}
      <div className={styles.wizCard} style={{ padding: 0 }}>
        <div style={{ padding: '16px 24px', borderBottom: '1px solid var(--ws-border-subtle)' }}>
          <h4 style={{ margin: 0, fontSize: 14, fontWeight: 600, color: 'var(--ws-text)' }}>Properties</h4>
        </div>
        <div style={{ padding: '18px 24px', display: 'grid', gridTemplateColumns: '150px minmax(0,1fr)', rowGap: 18, columnGap: 16, fontSize: 13, alignItems: 'center' }}>
          <span style={{ color: 'var(--ws-text-secondary)' }}>Output media set</span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <span style={{ display: 'inline-flex', flexShrink: 0 }}>{renderIconByName('media', 15, '#2d72d2')}</span>
            {mediaSetLink}
          </span>
          <span style={{ color: 'var(--ws-text-secondary)' }}>Source</span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <span style={{ display: 'inline-flex', flexShrink: 0 }}>{renderIconByName('data-cloud', 15, '#8b949e')}</span>
            <span style={{ color: '#2d72d2', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{serviceName} - {startedIso}</span>
          </span>
          <span style={{ color: 'var(--ws-text-secondary)' }}>Sync RID</span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', padding: '5px 10px', border: '1px solid var(--ws-border)', borderRadius: 3, background: 'var(--ws-bg-subtle)', fontFamily: 'var(--font-mono, monospace)', fontSize: 12, color: 'var(--ws-text)', maxWidth: 300, minWidth: 0 }}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{syncRid}</span>
            </span>
            <button onClick={copyRid} aria-label="Copy RID" title={ridCopied ? 'Copied' : 'Copy RID'} style={{ display: 'flex', border: 'none', background: 'transparent', cursor: 'pointer', color: ridCopied ? '#2d8659' : 'var(--ws-text-tertiary)', flexShrink: 0 }}>
              {renderIconByName(ridCopied ? 'small-tick' : 'clipboard', 14, 'currentColor')}
            </button>
          </span>
        </div>
      </div>

      {/* Schedules — empty state */}
      <div className={styles.wizCard} style={{ padding: 0 }}>
        <div style={{ padding: '14px 24px', borderBottom: '1px solid var(--ws-border-subtle)' }}>
          <h4 style={{ margin: 0, fontSize: 14, fontWeight: 600, color: 'var(--ws-text)' }}>Schedules</h4>
        </div>
        <div style={{ padding: '32px 24px', textAlign: 'center' }}>
          <div style={{ fontSize: 13, color: 'var(--ws-text-secondary)', marginBottom: 14 }}>Schedule this media sync to run it on a regular cadence</div>
          <button onClick={() => toast.info('Schedules', { description: 'Scheduling lands with the media import engine.' })}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 5, border: 'none', background: 'transparent', cursor: 'pointer', color: '#2d72d2', fontSize: 13, fontWeight: 500, fontFamily: 'inherit' }}>
            Manage schedules {renderIconByName('arrow-top-right', 13, 'currentColor')}
          </button>
        </div>
      </div>
    </div>
  );

  // ── Detail chrome (tabs + actions), shown in the detail phase ──
  const detailChrome = (
    <div style={{ position: 'sticky', top: 0, zIndex: 10, display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 24px', borderBottom: '1px solid var(--ws-border)', background: 'var(--ws-bg-elevated)', flexShrink: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 22 }}>
        {(['overview', 'configuration'] as const).map((id) => (
          <button key={id} onClick={() => setDetailTab(id)} style={{ border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'inherit', fontSize: 13.5, padding: '13px 0', color: detailTab === id ? 'var(--ws-text)' : 'var(--ws-text-secondary)', fontWeight: detailTab === id ? 600 : 500, borderBottom: `2px solid ${detailTab === id ? '#2d72d2' : 'transparent'}`, textTransform: 'capitalize' }}>
            {id}
          </button>
        ))}
      </div>
      {/* Right actions depend on the active tab — Overview: open/pipeline/run;
          Configuration ("Editing media sync"): delete + save. */}
      {detailTab === 'overview' ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <button onClick={openMediaSet}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--ws-text-secondary)', fontSize: 13, fontWeight: 500, fontFamily: 'inherit' }}>
            {renderIconByName('media', 14, 'currentColor')} Open output media set {renderIconByName('arrow-top-right', 13, 'currentColor')}
          </button>
          <button onClick={() => toast.info('Create new pipeline', { description: 'Wire this sync into a pipeline — a later iteration.' })}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--ws-text-secondary)', fontSize: 13, fontWeight: 500, fontFamily: 'inherit' }}>
            {renderIconByName('data-lineage', 14, 'currentColor')} Create new pipeline
          </button>
          <button className={styles.wizContinueBtn} onClick={() => toast.message('Run media set sync', { description: 'The media import engine is a later iteration.' })}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 16px' }}>
            {renderIconByName('play', 13, '#fff')} Run
          </button>
        </div>
      ) : (
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <button onClick={() => { toast.message('Sync deleted', { description: 'No backend yet — this exits the editor.' }); onBack(); }}
            style={{ display: 'inline-flex', alignItems: 'center', border: 'none', background: 'transparent', cursor: 'pointer', color: '#c23030', fontSize: 13, fontWeight: 500, fontFamily: 'inherit' }}>
            Delete sync
          </button>
          <button className={styles.wizContinueBtn} disabled={!isDirty}
            onClick={() => { setSavedSnapshot(configSnapshot); toast.success('Changes saved', { description: 'Sync configuration updated.' }); }}
            title={!isDirty ? 'No unsaved changes' : undefined}
            style={{ padding: '6px 16px', ...(!isDirty ? { opacity: 0.5, cursor: 'not-allowed' } : {}) }}>
            Save
          </button>
        </div>
      )}
    </div>
  );

  return (
    <div className={styles.sdvContainer}>
      {phase === 'config' ? (
        <>
          {/* ── Sticky header (Save) ── */}
          <div style={{ position: 'sticky', top: 0, zIndex: 10, display: 'flex', alignItems: 'center', gap: 11, padding: '9px 24px', borderBottom: '1px solid var(--ws-border)', background: 'var(--ws-bg-elevated)', flexShrink: 0 }}>
            <button onClick={onBack} aria-label="Back" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 26, height: 26, border: 'none', background: 'transparent', borderRadius: 3, cursor: 'pointer', color: 'var(--ws-text-secondary)' }}>
              {renderIconByName('arrow-left', 16, 'currentColor')}
            </button>
            <div style={{ width: 30, height: 30, borderRadius: 6, background: 'rgba(45,114,210,0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              {renderIconByName('import', 16, '#2d72d2')}
            </div>
            <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
              <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--ws-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{syncName}</span>
              <span style={{ fontSize: 12, color: 'var(--ws-text-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Syncing data from {serviceName} · {startedIso}</span>
            </div>
            <button className={styles.wizContinueBtn} onClick={handleSave} disabled={saving || !location}
              title={!location ? 'Choose a location for the output media set first' : undefined}
              style={{ padding: '7px 16px', ...((saving || !location) ? { opacity: 0.5, cursor: saving ? 'wait' : 'not-allowed' } : {}) }}>
              {saving ? 'Saving…' : 'Save media set sync'}
            </button>
          </div>
          {configBody}
        </>
      ) : (
        <>
          {detailChrome}
          <main className={styles.sdvContent} style={{ flex: 1, minWidth: 0, overflowY: 'auto' }}>
            {detailTab === 'overview' ? overviewBody : editConfigBody}
          </main>
        </>
      )}

      {locationPickerOpen && typeof document !== 'undefined' && createPortal(
        <ProjectLocationPicker
          userId={userId}
          title="Select where to save the output media set"
          onSelect={(loc) => { setLocation(loc); setLocationPickerOpen(false); }}
          onClose={() => setLocationPickerOpen(false)}
        />,
        document.body,
      )}

      {buildPolicyOpen && (
        <EditBuildPolicyModal
          initialYaml={buildPolicyYaml}
          onCancel={() => setBuildPolicyOpen(false)}
          onSave={(yaml, type) => {
            setBuildPolicyYaml(yaml);
            setBuildPolicyLabel(type ? type.charAt(0).toUpperCase() + type.slice(1) : 'Custom');
            setBuildPolicyOpen(false);
          }}
        />
      )}
    </div>
  );
}
