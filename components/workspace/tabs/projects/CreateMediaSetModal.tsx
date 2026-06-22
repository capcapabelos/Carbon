// components/workspace/tabs/projects/CreateMediaSetModal.tsx
// "Create media set" wizard (Node parity) — opened from +New › Media set.
//
// Four steps in the left rail: Path · Schema · Transaction policy · Advanced
// settings. Path and Schema are built; Transaction policy and Advanced
// settings are placeholders for now. Schema reuses MEDIA_SCHEMAS (the media
// SSOT) for the family list.

'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import { MEDIA_SCHEMAS, type MediaSchema } from '@/lib/media/mediaTypes';

// ============================================================================
// STEPS
// ============================================================================

type StepId = 'path' | 'schema' | 'transaction' | 'advanced';

const STEPS: { id: StepId; label: string }[] = [
  { id: 'path', label: 'Path' },
  { id: 'schema', label: 'Schema' },
  { id: 'transaction', label: 'Transaction policy' },
  { id: 'advanced', label: 'Advanced settings' },
];

const RETENTION_OPTIONS: { id: string; label: string }[] = [
  { id: '24h', label: '24 hours' },
  { id: '7d', label: '7 days' },
  { id: '14d', label: '14 days' },
  { id: '30d', label: '30 days' },
  { id: '90d', label: '90 days' },
  { id: '365d', label: '365 days' },
  { id: 'never', label: 'Never delete' },
];

export interface MediaSetCreatePayload {
  name: string;
  schemaType: string | null;
  schemaLabel: string | null;
  primaryFormat: string | null;
  additionalFormats: string[];
  transactionPolicy: 'transactionless' | 'transactional';
  retention: { enabled: boolean; window: string };
}

// ============================================================================
// HELPERS
// ============================================================================

function defaultName(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  const date = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  const time = `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  return `Media set - ${date} ${time}`;
}

function formatOption(fmt: string): string {
  return `${fmt} (.${fmt.toLowerCase()})`;
}

// ============================================================================
// STYLES
// ============================================================================

const S = {
  overlay: { position: 'fixed', inset: 0, background: 'rgba(17,20,24,.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 } as React.CSSProperties,
  card: { width: 820, maxWidth: 'calc(100vw - 32px)', height: 520, maxHeight: 'calc(100vh - 32px)', background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)', borderRadius: 4, boxShadow: '0 12px 40px rgba(0,0,0,.28)', display: 'flex', flexDirection: 'column', fontFamily: 'inherit', overflow: 'hidden' } as React.CSSProperties,

  header: { display: 'flex', alignItems: 'center', gap: 9, padding: '12px 16px', borderBottom: '1px solid var(--ws-border-subtle)', flexShrink: 0 } as React.CSSProperties,
  title: { fontSize: 15, fontWeight: 600, color: 'var(--ws-text)', flex: 1 } as React.CSSProperties,
  closeBtn: { width: 26, height: 26, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: 'none', background: 'none', color: 'var(--ws-text-tertiary)', cursor: 'pointer', borderRadius: 3 } as React.CSSProperties,

  body: { flex: 1, display: 'flex', minHeight: 0, background: 'var(--ws-bg)' } as React.CSSProperties,

  rail: { width: 200, flexShrink: 0, padding: '14px 10px', display: 'flex', flexDirection: 'column', gap: 2, borderRight: '1px solid var(--ws-border-subtle)' } as React.CSSProperties,
  step: { display: 'flex', alignItems: 'center', gap: 11, padding: '9px 12px', borderRadius: 4, fontSize: 13.5 } as React.CSSProperties,
  stepCircle: { width: 24, height: 24, flexShrink: 0, borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 600 } as React.CSSProperties,

  content: { flex: 1, minWidth: 0, overflowY: 'auto', padding: 24 } as React.CSSProperties,

  panelCard: { border: '1px solid var(--ws-border)', borderRadius: 4, background: 'var(--ws-bg-elevated)' } as React.CSSProperties,
  panelHeader: { padding: '12px 16px', borderBottom: '1px solid var(--ws-border-subtle)', fontSize: 14, fontWeight: 600, color: 'var(--ws-text)' } as React.CSSProperties,
  panelBody: { padding: 16 } as React.CSSProperties,

  fieldLabel: { fontSize: 13, fontWeight: 600, color: 'var(--ws-text)', margin: '0 0 7px' } as React.CSSProperties,
  inputWrap: { position: 'relative', display: 'flex', alignItems: 'center' } as React.CSSProperties,
  inputIcon: { position: 'absolute', left: 10, display: 'inline-flex', pointerEvents: 'none' } as React.CSSProperties,
  input: { width: '100%', padding: '8px 11px 8px 32px', fontSize: 13.5, color: 'var(--ws-text)', background: 'var(--ws-bg)', border: '1px solid var(--ws-border-strong)', borderRadius: 4, outline: 'none' } as React.CSSProperties,

  locationRow: { display: 'flex', gap: 8 } as React.CSSProperties,
  locationBox: { flex: 1, display: 'flex', alignItems: 'center', gap: 8, padding: '8px 11px', background: 'var(--ws-bg)', border: '1px solid var(--ws-border-strong)', borderRadius: 4, fontSize: 13.5, color: 'var(--ws-text)' } as React.CSSProperties,
  browseBtn: { display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 12px', background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border-strong)', borderRadius: 4, fontSize: 13, fontWeight: 500, color: 'var(--ws-text)', cursor: 'pointer' } as React.CSSProperties,

  selectCard: { display: 'flex', alignItems: 'center', gap: 11, width: '100%', padding: '9px 12px', background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border-strong)', borderRadius: 4, cursor: 'pointer', textAlign: 'left' } as React.CSSProperties,
  selectIconBox: { width: 38, height: 38, flexShrink: 0, borderRadius: 4, background: 'var(--ws-bg)', border: '1px solid var(--ws-border-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center' } as React.CSSProperties,
  selectTitle: { fontSize: 13.5, fontWeight: 600, color: 'var(--ws-text)' } as React.CSSProperties,
  selectSub: { fontSize: 11.5, color: 'var(--ws-text-tertiary)', marginTop: 1 } as React.CSSProperties,
  selectPlaceholder: { flex: 1, color: 'var(--ws-text-tertiary)' } as React.CSSProperties,
  dropdown: { position: 'absolute', top: 'calc(100% + 4px)', left: 0, right: 0, maxHeight: 280, overflowY: 'auto', background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)', borderRadius: 4, boxShadow: '0 8px 24px rgba(0,0,0,.18)', zIndex: 5, padding: 4 } as React.CSSProperties,
  dropdownUp: { position: 'absolute', bottom: 'calc(100% + 4px)', left: 0, right: 0, maxHeight: 280, overflowY: 'auto', background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)', borderRadius: 4, boxShadow: '0 -8px 24px rgba(0,0,0,.18)', zIndex: 5, padding: 4 } as React.CSSProperties,
  dropItem: { display: 'flex', alignItems: 'center', gap: 11, padding: '8px 10px', borderRadius: 3, cursor: 'pointer' } as React.CSSProperties,
  dropIconBox: { width: 34, height: 34, flexShrink: 0, borderRadius: 4, background: 'var(--ws-bg)', border: '1px solid var(--ws-border-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center' } as React.CSSProperties,
  dropTitle: { fontSize: 13.5, fontWeight: 600, color: 'var(--ws-text)' } as React.CSSProperties,
  dropFormats: { fontSize: 11.5, color: '#2d72d2', marginTop: 1 } as React.CSSProperties,
  dropItemText: { padding: '8px 10px', borderRadius: 3, cursor: 'pointer', fontSize: 13.5, color: 'var(--ws-text)' } as React.CSSProperties,

  formatCard: { border: '1px solid var(--ws-border)', borderRadius: 4, background: 'var(--ws-bg-elevated)', marginTop: 18 } as React.CSSProperties,
  fieldHint: { fontSize: 12, color: 'var(--ws-text-tertiary)', margin: '2px 0 8px' } as React.CSSProperties,
  optionalTag: { color: '#2d72d2', fontWeight: 500 } as React.CSSProperties,
  primaryField: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 11px', background: 'var(--ws-bg)', border: '1px solid var(--ws-border-strong)', borderRadius: 4, fontSize: 13.5, color: 'var(--ws-text)' } as React.CSSProperties,
  multiBox: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', minHeight: 38, padding: '6px 10px', background: 'var(--ws-bg)', border: '1px solid var(--ws-border-strong)', borderRadius: 4, cursor: 'pointer' } as React.CSSProperties,
  multiPlaceholder: { fontSize: 13.5, color: 'var(--ws-text-tertiary)' } as React.CSSProperties,
  chip: { display: 'inline-flex', alignItems: 'center', gap: 5, padding: '2px 4px 2px 8px', background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border-subtle)', borderRadius: 3, fontSize: 12, color: 'var(--ws-text)' } as React.CSSProperties,
  chipX: { display: 'inline-flex', border: 'none', background: 'none', color: 'var(--ws-text-tertiary)', cursor: 'pointer', padding: 0, fontSize: 12, lineHeight: 1 } as React.CSSProperties,

  txnHead: { display: 'flex', alignItems: 'center' } as React.CSSProperties,
  txnTitle: { fontSize: 13.5, fontWeight: 600, color: 'var(--ws-text)' } as React.CSSProperties,
  txnSub: { fontSize: 12, color: 'var(--ws-text-secondary)', marginTop: 2 } as React.CSSProperties,
  txnBullets: { margin: '8px 0 0', paddingLeft: 18, fontSize: 12.5, color: 'var(--ws-text-secondary)', lineHeight: 1.5 } as React.CSSProperties,
  txnBadge: { fontSize: 11, fontWeight: 600, color: '#2d72d2', background: 'rgba(45,114,210,.12)', borderRadius: 3, padding: '2px 7px' } as React.CSSProperties,

  advCard: { border: '1px solid var(--ws-border)', borderRadius: 4, background: 'var(--ws-bg-elevated)' } as React.CSSProperties,
  advTop: { display: 'flex', alignItems: 'flex-start', gap: 12, padding: '14px 16px' } as React.CSSProperties,
  advTitle: { fontSize: 13.5, fontWeight: 600, color: 'var(--ws-text)' } as React.CSSProperties,
  advDesc: { fontSize: 12.5, color: 'var(--ws-text-secondary)', marginTop: 3, lineHeight: 1.45 } as React.CSSProperties,
  advRow: { display: 'flex', alignItems: 'center', gap: 12, padding: '14px 16px', borderTop: '1px solid var(--ws-border-subtle)' } as React.CSSProperties,
  advRowLabel: { flex: 1, fontSize: 13, color: 'var(--ws-text)' } as React.CSSProperties,
  advSelect: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 180, padding: '7px 11px', background: 'var(--ws-bg)', border: '1px solid var(--ws-border-strong)', borderRadius: 4, fontSize: 13, color: 'var(--ws-text)', cursor: 'pointer' } as React.CSSProperties,
  advDropdown: { position: 'absolute', top: 'calc(100% + 4px)', right: 0, minWidth: 200, maxHeight: 260, overflowY: 'auto', background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)', borderRadius: 4, boxShadow: '0 8px 24px rgba(0,0,0,.18)', zIndex: 5, padding: 4 } as React.CSSProperties,
  learnMore: { color: '#2d72d2', fontWeight: 500, cursor: 'pointer' } as React.CSSProperties,

  footer: { display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '10px 16px', borderTop: '1px solid var(--ws-border-subtle)', background: 'var(--ws-bg-elevated)', flexShrink: 0 } as React.CSSProperties,
  backBtn: { padding: '7px 16px', fontSize: 13, fontWeight: 600, color: 'var(--ws-text)', background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)', borderRadius: 3, cursor: 'pointer' } as React.CSSProperties,
  nextBtn: { padding: '7px 18px', fontSize: 13, fontWeight: 600, color: '#fff', background: '#2d72d2', border: 'none', borderRadius: 3, cursor: 'pointer' } as React.CSSProperties,
  nextBtnDisabled: { padding: '7px 18px', fontSize: 13, fontWeight: 600, color: '#fff', background: '#2d72d2', border: 'none', borderRadius: 3, opacity: 0.5, cursor: 'not-allowed' } as React.CSSProperties,
};

// ============================================================================
// RAIL STEP
// ============================================================================

function RailStep({
  index, label, state, onClick,
}: {
  index: number;
  label: string;
  state: 'active' | 'done' | 'todo';
  onClick?: () => void;
}) {
  const circle: React.CSSProperties =
    state === 'active'
      ? { ...S.stepCircle, background: '#2d72d2', color: '#fff' }
      : state === 'done'
      ? { ...S.stepCircle, background: 'rgba(45,114,210,.18)', color: '#2d72d2' }
      : { ...S.stepCircle, background: 'transparent', border: '1.5px solid var(--ws-border-strong)', color: 'var(--ws-text-tertiary)' };

  const labelColor =
    state === 'active' ? '#2d72d2' : state === 'done' ? 'var(--ws-text)' : 'var(--ws-text-tertiary)';

  return (
    <div
      style={{ ...S.step, cursor: state === 'done' ? 'pointer' : 'default' }}
      onClick={state === 'done' ? onClick : undefined}
    >
      <span style={circle}>{index}</span>
      <span style={{ color: labelColor, fontWeight: state === 'active' ? 600 : 500 }}>{label}</span>
    </div>
  );
}

// ============================================================================
// TRANSACTION POLICY CARD
// ============================================================================

function Radio({ selected }: { selected: boolean }) {
  return (
    <span style={{ width: 16, height: 16, flexShrink: 0, borderRadius: '50%', border: `1.5px solid ${selected ? '#2d72d2' : 'var(--ws-border-strong)'}`, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginLeft: 10 }}>
      {selected && <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#2d72d2' }} />}
    </span>
  );
}

function TransactionCard({
  selected, onSelect, title, subtitle, bullets, recommended, first,
}: {
  selected: boolean;
  onSelect: () => void;
  title: string;
  subtitle: string;
  bullets: string[];
  recommended?: boolean;
  first?: boolean;
}) {
  return (
    <div
      onClick={onSelect}
      style={{
        border: `1px solid ${selected ? '#2d72d2' : 'var(--ws-border-strong)'}`,
        background: selected ? 'rgba(45,114,210,.05)' : 'var(--ws-bg-elevated)',
        borderRadius: 4, padding: '13px 16px', cursor: 'pointer', marginTop: first ? 0 : 12,
      }}
    >
      <div style={S.txnHead}>
        <span style={S.txnTitle}>{title}</span>
        <span style={{ flex: 1 }} />
        {recommended && <span style={S.txnBadge}>Recommended</span>}
        <Radio selected={selected} />
      </div>
      <div style={S.txnSub}>{subtitle}</div>
      <ul style={S.txnBullets}>
        {bullets.map((b) => <li key={b}>{b}</li>)}
      </ul>
    </div>
  );
}

function Toggle({ on, onClick }: { on: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      style={{
        width: 36, height: 20, flexShrink: 0, borderRadius: 10, border: 'none', padding: 0, cursor: 'pointer',
        position: 'relative', background: on ? '#2d72d2' : 'var(--ws-text-quaternary)', transition: 'background .15s',
      }}
    >
      <span style={{
        position: 'absolute', top: 2, left: on ? 18 : 2, width: 16, height: 16, borderRadius: '50%',
        background: '#fff', boxShadow: '0 1px 2px rgba(0,0,0,.25)', transition: 'left .15s',
      }} />
    </button>
  );
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function CreateMediaSetModal({
  locationName, onCancel, onCreate,
}: {
  /** Folder the media set will be created in — seeded from where +New was clicked. */
  locationName: string;
  onCancel: () => void;
  /** Persist the configured media set. Resolves on success (parent closes the
   *  modal); rejects on failure (the modal re-enables Create). */
  onCreate: (payload: MediaSetCreatePayload) => Promise<void>;
}) {
  const [stepId, setStepId] = useState<StepId>('path');
  const [name, setName] = useState(defaultName);
  const [schemaId, setSchemaId] = useState<string | null>(null);
  const [schemaOpen, setSchemaOpen] = useState(false);
  // Format card (shown once a schema is chosen): each media-set type has one
  // canonical primary format (Document → PDF, Image → PNG, …) items are stored
  // in; the richness of convertible input formats lives in Additional.
  const [additionalFormats, setAdditionalFormats] = useState<string[]>([]);
  const [addOpen, setAddOpen] = useState(false);
  const [transactionPolicy, setTransactionPolicy] = useState<'transactionless' | 'transactional'>('transactionless');
  // Advanced settings: retention policy (Read-directly-from-source is omitted —
  // it needs a remote-source backing Node doesn't have yet).
  const [retentionEnabled, setRetentionEnabled] = useState(true);
  const [retentionWindow, setRetentionWindow] = useState('never');
  const [retentionOpen, setRetentionOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const schemaStepRef = useRef<HTMLDivElement>(null);
  const retentionRef = useRef<HTMLDivElement>(null);

  const currentIdx = STEPS.findIndex((s) => s.id === stepId);
  const isLast = currentIdx === STEPS.length - 1;
  const schema = schemaId ? MEDIA_SCHEMAS.find((s) => s.id === schemaId) ?? null : null;
  const primary = schema ? schema.formats[0] : '';
  const addOptions = schema
    ? schema.formats.filter((f) => f !== primary && !additionalFormats.includes(f))
    : [];

  const selectSchema = (s: MediaSchema) => {
    setSchemaId(s.id);
    setAdditionalFormats([]);
    setSchemaOpen(false);
  };

  // Close the schema-step dropdowns on outside click.
  useEffect(() => {
    if (!schemaOpen && !addOpen) return;
    const handler = (e: MouseEvent) => {
      if (schemaStepRef.current && !schemaStepRef.current.contains(e.target as Node)) {
        setSchemaOpen(false);
        setAddOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [schemaOpen, addOpen]);

  // Close the retention dropdown on outside click.
  useEffect(() => {
    if (!retentionOpen) return;
    const handler = (e: MouseEvent) => {
      if (retentionRef.current && !retentionRef.current.contains(e.target as Node)) setRetentionOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [retentionOpen]);

  // Close the modal on Escape.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel(); };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onCancel]);

  const canNext =
    stepId === 'path' ? name.trim().length > 0
    : stepId === 'schema' ? !!schemaId
    : true;

  const advance = () => {
    if (isLast || !canNext) return;
    setStepId(STEPS[currentIdx + 1].id);
  };
  const back = () => {
    if (currentIdx === 0) return;
    setStepId(STEPS[currentIdx - 1].id);
  };

  const create = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await onCreate({
        name: name.trim(),
        schemaType: schemaId,
        schemaLabel: schema?.label ?? null,
        primaryFormat: primary || null,
        additionalFormats,
        transactionPolicy,
        retention: { enabled: retentionEnabled, window: retentionWindow },
      });
    } catch {
      // Parent surfaced the error; re-enable Create so the user can retry.
      setSubmitting(false);
    }
  };

  return createPortal(
    <div style={S.overlay} onClick={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <div style={S.card} role="dialog" aria-modal="true" aria-label="Create media set">
        <div style={S.header}>
          <span style={S.title}>Create media set</span>
          <button style={S.closeBtn} onClick={onCancel} aria-label="Close">
            {renderIconByName('cross', 15, 'currentColor')}
          </button>
        </div>

        <div style={S.body}>
          {/* ── Left rail ── */}
          <div style={S.rail}>
            {STEPS.map((s, i) => (
              <RailStep
                key={s.id}
                index={i + 1}
                label={s.label}
                state={s.id === stepId ? 'active' : i < currentIdx ? 'done' : 'todo'}
                onClick={() => setStepId(s.id)}
              />
            ))}
          </div>

          {/* ── Content ── */}
          <div style={S.content}>
            {stepId === 'path' && (
              <div style={S.panelCard}>
                <div style={S.panelHeader}>Path</div>
                <div style={S.panelBody}>
                  <div style={S.fieldLabel}>Name</div>
                  <div style={S.inputWrap}>
                    <span style={S.inputIcon}>{renderIconByName('media', 15, '#2d72d2')}</span>
                    <input
                      style={S.input}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      autoFocus
                    />
                  </div>

                  <div style={{ ...S.fieldLabel, marginTop: 16 }}>Location</div>
                  <div style={S.locationRow}>
                    <div style={S.locationBox}>
                      {renderIconByName('folder-close', 15, '#E8A838')}
                      <span style={{ flex: 1 }}>{locationName}</span>
                      {renderIconByName('chevron-down', 14, 'var(--ws-text-tertiary)')}
                    </div>
                    <button style={S.browseBtn} type="button">
                      Browse {renderIconByName('chevron-down', 13, 'var(--ws-text-tertiary)')}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {stepId === 'schema' && (
              <div ref={schemaStepRef}>
                {/* ── Schema selector ── */}
                <div style={{ position: 'relative' }}>
                  <button
                    style={S.selectCard}
                    onClick={() => { setSchemaOpen((o) => !o); setAddOpen(false); }}
                  >
                    {schema ? (
                      <>
                        <span style={S.selectIconBox}>{renderIconByName(schema.icon, 22, schema.color)}</span>
                        <span style={{ flex: 1 }}>
                          <span style={{ display: 'block', ...S.selectTitle }}>{schema.label}</span>
                          <span style={{ display: 'block', ...S.selectSub }}>{schema.formats[0]}</span>
                        </span>
                      </>
                    ) : (
                      <span style={S.selectPlaceholder}>Select a media set schema type</span>
                    )}
                    {renderIconByName('chevron-down', 16, 'var(--ws-text-tertiary)')}
                  </button>
                  {schemaOpen && (
                    <div style={S.dropdown}>
                      {MEDIA_SCHEMAS.map((s) => (
                        <div
                          key={s.id}
                          style={{ ...S.dropItem, background: s.id === schemaId ? 'var(--ws-bg)' : 'transparent' }}
                          onClick={() => selectSchema(s)}
                        >
                          <span style={S.dropIconBox}>{renderIconByName(s.icon, 20, s.color)}</span>
                          <span style={{ flex: 1 }}>
                            <span style={{ display: 'block', ...S.dropTitle }}>{s.label}</span>
                            <span style={{ display: 'block', ...S.dropFormats }}>{s.formats[0]}</span>
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* ── Format card (specific file types within the schema) ── */}
                {schema && (
                  <div style={S.formatCard}>
                    <div style={S.panelHeader}>Format</div>
                    <div style={S.panelBody}>
                      <div style={S.fieldLabel}>Primary media format</div>
                      <div style={S.fieldHint}>Media items will be stored in this format.</div>
                      <div style={S.primaryField}>
                        <span>{formatOption(primary)}</span>
                        {renderIconByName('lock', 13, 'var(--ws-text-quaternary)')}
                      </div>

                      <div style={{ marginTop: 16 }}>
                        <div style={S.fieldLabel}>Additional media input formats <span style={S.optionalTag}>(optional)</span></div>
                        <div style={S.fieldHint}>Media items of these formats will be converted to the primary format upon upload.</div>
                        <div style={{ position: 'relative' }}>
                          <div
                            style={S.multiBox}
                            onClick={() => { setAddOpen((o) => !o); setSchemaOpen(false); }}
                          >
                            {additionalFormats.length === 0 ? (
                              <span style={S.multiPlaceholder}>Select media formats</span>
                            ) : (
                              additionalFormats.map((f) => (
                                <span key={f} style={S.chip}>
                                  {formatOption(f)}
                                  <button
                                    style={S.chipX}
                                    aria-label={`Remove ${f}`}
                                    onClick={(e) => { e.stopPropagation(); setAdditionalFormats((prev) => prev.filter((x) => x !== f)); }}
                                  >
                                    {renderIconByName('cross', 11, 'currentColor')}
                                  </button>
                                </span>
                              ))
                            )}
                          </div>
                          {addOpen && addOptions.length > 0 && (
                            <div style={S.dropdownUp}>
                              {addOptions.map((f) => (
                                <div
                                  key={f}
                                  style={S.dropItemText}
                                  onClick={() => { setAdditionalFormats((prev) => [...prev, f]); setAddOpen(false); }}
                                >
                                  {formatOption(f)}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {stepId === 'transaction' && (
              <div>
                <TransactionCard
                  first
                  selected={transactionPolicy === 'transactionless'}
                  onSelect={() => setTransactionPolicy('transactionless')}
                  title="Transactionless"
                  subtitle="Updates reflected immediately."
                  recommended
                  bullets={[
                    'Writes are immediately reflected per item',
                    'Failures are limited to an item',
                    'No snapshot concept: deletion and overwrite must happen on per-item basis',
                  ]}
                />
                <TransactionCard
                  selected={transactionPolicy === 'transactional'}
                  onSelect={() => setTransactionPolicy('transactional')}
                  title="Transactional"
                  subtitle="Transaction-based guarantees, similar to datasets."
                  bullets={[
                    'One open transaction at a time per media set',
                    'Maximum of 10,000 files written per transaction',
                    'No writes committed upon build failure',
                    'Supports snapshot and incremental builds',
                  ]}
                />
              </div>
            )}

            {stepId === 'advanced' && (
              <div ref={retentionRef} style={S.advCard}>
                <div style={S.advTop}>
                  <div style={{ flex: 1 }}>
                    <div style={S.advTitle}>Retention policy</div>
                    <div style={S.advDesc}>
                      Media items will only be accessible for the configured retention window, after which
                      they will be permanently deleted. <span style={S.learnMore}>Learn more.</span>
                    </div>
                  </div>
                  <Toggle on={retentionEnabled} onClick={() => setRetentionEnabled((v) => !v)} />
                </div>
                {retentionEnabled && (
                  <div style={S.advRow}>
                    <span style={S.advRowLabel}>
                      Permanently delete <strong style={{ fontWeight: 600 }}>all media items older than</strong>
                    </span>
                    <div style={{ position: 'relative' }}>
                      <button style={S.advSelect} onClick={() => setRetentionOpen((o) => !o)}>
                        <span style={{ flex: 1 }}>{RETENTION_OPTIONS.find((o) => o.id === retentionWindow)?.label}</span>
                        {renderIconByName('chevron-down', 14, 'var(--ws-text-tertiary)')}
                      </button>
                      {retentionOpen && (
                        <div style={S.advDropdown}>
                          {RETENTION_OPTIONS.map((o) => (
                            <div
                              key={o.id}
                              style={{
                                ...S.dropItemText,
                                color: o.id === retentionWindow ? '#2d72d2' : 'var(--ws-text)',
                                background: o.id === retentionWindow ? 'var(--ws-bg)' : 'transparent',
                              }}
                              onClick={() => { setRetentionWindow(o.id); setRetentionOpen(false); }}
                            >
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
          </div>
        </div>

        <div style={S.footer}>
          {currentIdx > 0 && (
            <button style={S.backBtn} onClick={back} disabled={submitting}>Back</button>
          )}
          <button
            style={(isLast ? submitting : !canNext) ? S.nextBtnDisabled : S.nextBtn}
            onClick={isLast ? create : advance}
            disabled={isLast ? submitting : !canNext}
          >
            {isLast ? (submitting ? 'Creating…' : 'Create') : 'Next'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
