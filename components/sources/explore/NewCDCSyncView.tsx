// components/sources/explore/NewCDCSyncView.tsx
// Palantir Node — "New CDC sync" configuration view (Change Data Capture → output stream).
//
// Opened from the Overview "CDC syncs" capability card ("+ New"). Rendered as a
// sub-view of SourceDetailView; the 3rd breadcrumb segment is published by the
// parent via onSubViewChange. Visual taxonomy calca NewTableExportView (same
// sdvContainer chrome, shared wizCard/wizField* classes, sticky sub-header +
// Save) — the content is CDC-specific: a "Table to sync" picker and a "Schema"
// editor (CDC system columns __is_deleted/__timestamp/__lsn prepended, inferred
// source columns with a type picker + Decimal precision/scale) mirrored by a
// live read-only "Schema JSON" preview.
//
// UI-first: there is no CDC backend yet, so Save is a stub (the streaming engine
// — replication slot, output stream, worker — is a later iteration).

'use client';

import React, { useState, useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import styles from '@/app/(app)/[slug]/integraciones/integrations.module.css';
import { renderIconByName, renderDataTypeIcon } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import { DATASET_TYPES, getTypeLabel } from '@/lib/types/base-types';
import { resolveAdapterType } from '@/lib/types/adapter-type-registry';
import ProjectLocationPicker from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import type { LocationSelection } from '@/components/workspace/tabs/projects/ProjectLocationPicker';

interface NewCDCSyncViewProps {
  userId: string;
  serviceId: string;       // integration.id, e.g. 'postgresql'
  credentialId: string | null;
  sourceName: string;      // connection display name → sub-header subtitle
  serviceName: string;     // service display name, e.g. 'PostgreSQL'
  loadCdcFileId?: string | null; // editing a saved sync (stub — no backend yet)
  onTitleChange?: (label: string) => void;
  onSaved?: () => void;          // after a successful create → redirect to the CDC syncs tab
  onBack: () => void;
}

interface SchemaCol {
  name: string;
  type: string;            // canonical base type ('Integer', 'String', 'Decimal', 'Boolean', 'Long', …)
  precision?: number | null;
  scale?: number | null;
  system?: boolean;        // CDC system column — locked
}

interface SourceTable { schema: string; name: string; label: string; }

// The three CDC system columns Foundry prepends to every stream (locked).
const SYSTEM_COLS: SchemaCol[] = [
  { name: '__is_deleted', type: 'Boolean', system: true },
  { name: '__timestamp', type: 'Long', system: true },
  { name: '__lsn', type: 'Long', system: true },
];

const BLUE = '#2d72d2';

// numeric(10,2) → { precision: 10, scale: 2 }
function parsePrecisionScale(rawType: string): { precision: number | null; scale: number | null } {
  const m = /\(\s*(\d+)\s*(?:,\s*(\d+)\s*)?\)/.exec(rawType || '');
  if (!m) return { precision: null, scale: null };
  return { precision: Number(m[1]), scale: m[2] != null ? Number(m[2]) : null };
}

// The Foundry stream schema JSON shape (system rows are compact; real columns
// carry the full field descriptor). `type` is the upper-cased base type.
function buildSchemaJson(cols: SchemaCol[]): unknown[] {
  return cols.map((c) =>
    c.system
      ? { name: c.name, type: c.type.toUpperCase(), customMetadata: {} }
      : {
          type: c.type.toUpperCase(),
          name: c.name,
          nullable: null,
          userDefinedTypeClass: null,
          customMetadata: {},
          arraySubtype: null,
          precision: c.precision ?? null,
          scale: c.scale ?? null,
          mapKeyType: null,
          mapValueType: null,
          subSchemas: null,
        },
  );
}

// ── Type picker pill (icon + label + chevron), opens a floating base-type list.
//    Portalled to <body> so it escapes the scrollable schema editor. ──
function TypeSelect({ value, onChange }: { value: string; onChange: (t: string) => void }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const r = btnRef.current?.getBoundingClientRect();
    if (r) setPos({ top: Math.min(r.bottom + 4, window.innerHeight - 320), left: r.left });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => { if (!btnRef.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  return (
    <>
      <button
        ref={btnRef} type="button" onClick={() => setOpen((o) => !o)}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 5, height: 24, padding: '0 7px', flexShrink: 0, border: '1px solid var(--ws-border)', borderRadius: 4, background: 'var(--ws-bg-subtle)', cursor: 'pointer' }}
      >
        {renderDataTypeIcon(value, 13)}
        <span style={{ fontSize: 12.5, fontWeight: 500, color: BLUE }}>{getTypeLabel(value)}</span>
        {renderIconByName('chevron-down', 12, '#5c7080')}
      </button>
      {open && pos && typeof document !== 'undefined' && createPortal(
        <div style={{ position: 'fixed', top: pos.top, left: pos.left, zIndex: 2000, width: 210, maxHeight: 300, overflowY: 'auto', background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)', borderRadius: 6, boxShadow: '0 8px 28px rgba(0,0,0,0.16)', padding: 4 }} role="listbox">
          {DATASET_TYPES.map((t) => (
            <button
              key={t.value} type="button" role="option" aria-selected={t.value === value}
              onClick={() => { onChange(t.value); setOpen(false); }}
              style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '6px 8px', border: 'none', borderRadius: 4, cursor: 'pointer', textAlign: 'left', fontSize: 12.5, color: 'var(--ws-text)', background: t.value === value ? 'rgba(45,114,210,0.08)' : 'transparent' }}
            >
              {renderIconByName(t.icon, 13, t.color)}
              <span>{t.label ?? t.value}</span>
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}

// ── Source-table picker (bordered box + chevron), opens a floating table list. ──
function TableSelect({ tables, value, onChange, loading }: { tables: SourceTable[]; value: SourceTable | null; onChange: (t: SourceTable) => void; loading: boolean }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const dropRef = useRef<HTMLDivElement>(null);

  const reposition = useCallback(() => {
    const r = btnRef.current?.getBoundingClientRect();
    if (r) setPos({ top: r.bottom + 4, left: r.left, width: r.width });
  }, []);

  useLayoutEffect(() => { if (open) reposition(); }, [open, reposition]);

  useEffect(() => {
    if (!open) return;
    // Exclude the (portalled) list from the outside-click so picking an option
    // reliably registers; keep it anchored to the trigger on scroll/resize.
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      if (btnRef.current?.contains(t) || dropRef.current?.contains(t)) return;
      setOpen(false);
    };
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', reposition);
    document.addEventListener('mousedown', onDoc);
    return () => { window.removeEventListener('scroll', reposition, true); window.removeEventListener('resize', reposition); document.removeEventListener('mousedown', onDoc); };
  }, [open, reposition]);

  return (
    <>
      <button
        ref={btnRef} type="button" onClick={() => setOpen((o) => !o)}
        style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, width: 320, maxWidth: '100%', height: 32, padding: '0 10px', border: '1px solid var(--ws-border)', borderRadius: 4, background: 'var(--ws-bg-elevated)', cursor: 'pointer', fontSize: 13, color: value ? 'var(--ws-text)' : 'var(--ws-text-tertiary)' }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {renderIconByName('th', 14, value ? '#5c7080' : 'var(--ws-text-tertiary)')}
          {value ? value.label : 'Select a table…'}
        </span>
        {renderIconByName('chevron-down', 13, '#5c7080')}
      </button>
      {open && pos && typeof document !== 'undefined' && createPortal(
        <div ref={dropRef} style={{ position: 'fixed', top: pos.top, left: pos.left, width: Math.max(pos.width, 320), zIndex: 2000, maxHeight: 320, overflowY: 'auto', background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)', borderRadius: 6, boxShadow: '0 8px 28px rgba(0,0,0,0.16)', padding: 4 }} role="listbox">
          {loading ? (
            <div style={{ padding: '10px 12px', fontSize: 12.5, color: 'var(--ws-text-tertiary)' }}>Loading tables…</div>
          ) : tables.length === 0 ? (
            <div style={{ padding: '10px 12px', fontSize: 12.5, color: 'var(--ws-text-tertiary)' }}>No tables found</div>
          ) : (
            tables.map((t) => (
              <button
                key={t.label} type="button" role="option" aria-selected={value?.label === t.label}
                onClick={() => { onChange(t); setOpen(false); }}
                style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '7px 8px', border: 'none', borderRadius: 4, cursor: 'pointer', textAlign: 'left', fontSize: 12.5, color: 'var(--ws-text)', background: value?.label === t.label ? 'rgba(45,114,210,0.08)' : 'transparent' }}
              >
                {renderIconByName('th', 13, '#5c7080')}
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.label}</span>
              </button>
            ))
          )}
        </div>,
        document.body,
      )}
    </>
  );
}

// ── Primary-key multi-select (chips + floating column list). The table's real
//    (non-system) columns are selectable; the source PK is seeded but editable. ──
function PrimaryKeySelect({ options, value, onChange }: { options: string[]; value: string[]; onChange: (next: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const dropRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const r = boxRef.current?.getBoundingClientRect();
    if (r) setPos({ top: r.bottom + 4, left: r.left, width: r.width });
  }, [open, value.length]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      // It's a MULTI-select: clicking an option keeps the dropdown open so the
      // user can add several columns in one pass — only a click outside both the
      // box and the dropdown closes it.
      if (boxRef.current?.contains(t) || dropRef.current?.contains(t)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  // Keep the menu glued to the input while the schema body scrolls (capture
  // catches the inner scroll container, not just the window).
  useEffect(() => {
    if (!open) return;
    const reposition = () => {
      const r = boxRef.current?.getBoundingClientRect();
      if (r) setPos({ top: r.bottom + 4, left: r.left, width: r.width });
    };
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', reposition);
    return () => { window.removeEventListener('scroll', reposition, true); window.removeEventListener('resize', reposition); };
  }, [open]);

  const toggle = (col: string) => onChange(value.includes(col) ? value.filter((v) => v !== col) : [...value, col]);

  return (
    <>
      <div
        ref={boxRef} onClick={() => setOpen(true)}
        style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, minHeight: 38, padding: '5px 8px', border: `1px solid ${open ? BLUE : 'var(--ws-border)'}`, borderRadius: 4, background: 'var(--ws-bg-elevated)', cursor: 'text', boxShadow: open ? '0 0 0 2px rgba(45,114,210,0.15)' : 'none' }}
      >
        {value.map((pk) => (
          <span key={pk} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 6px 3px 9px', borderRadius: 3, background: '#5c7080', color: '#fff', fontSize: 12.5, fontWeight: 500 }}>
            {pk}
            <button type="button" aria-label={`Remove ${pk}`} onClick={(e) => { e.stopPropagation(); onChange(value.filter((v) => v !== pk)); }} style={{ display: 'inline-flex', alignItems: 'center', border: 'none', background: 'transparent', color: '#fff', cursor: 'pointer', padding: 0, opacity: 0.85 }}>
              {renderIconByName('cross', 11, 'currentColor')}
            </button>
          </span>
        ))}
        <span style={{ flex: 1, minWidth: 40 }} />
      </div>
      {open && pos && typeof document !== 'undefined' && createPortal(
        <div ref={dropRef} style={{ position: 'fixed', top: pos.top, left: pos.left, width: Math.max(pos.width, 240), zIndex: 2000, maxHeight: 300, overflowY: 'auto', background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)', borderRadius: 6, boxShadow: '0 8px 28px rgba(0,0,0,0.16)', padding: 4 }} role="listbox">
          {options.length === 0 ? (
            <div style={{ padding: '10px 12px', fontSize: 12.5, color: 'var(--ws-text-tertiary)' }}>No columns — pick a table first</div>
          ) : (
            options.map((col) => {
              const sel = value.includes(col);
              return (
                <button
                  key={col} type="button" role="option" aria-selected={sel}
                  onClick={() => toggle(col)}
                  style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '8px 10px', border: 'none', borderRadius: 4, cursor: 'pointer', textAlign: 'left', fontSize: 13, color: 'var(--ws-text)', background: sel ? 'rgba(45,114,210,0.08)' : 'transparent' }}
                >
                  <span style={{ width: 14, flexShrink: 0, display: 'inline-flex' }}>{sel ? renderIconByName('tick', 12, BLUE) : null}</span>
                  <span>{col}</span>
                </button>
              );
            })
          )}
        </div>,
        document.body,
      )}
    </>
  );
}

// Outline play (▷) / fast-forward (▷▷) glyph for the throughput options.
function ThroughputGlyph({ double }: { double?: boolean }) {
  return (
    <svg width="28" height="20" viewBox="0 0 28 20" fill="none" stroke="#a7b6c2" strokeWidth="1.6" strokeLinejoin="round" style={{ flexShrink: 0 }}>
      <path d="M3 3 L13 10 L3 17 Z" />
      {double && <path d="M13 3 L23 10 L13 17 Z" />}
    </svg>
  );
}

function Radio({ on }: { on: boolean }) {
  return (
    <span style={{ flexShrink: 0, marginTop: 3, width: 16, height: 16, borderRadius: '50%', border: `2px solid ${on ? BLUE : '#a7b6c2'}`, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: 'var(--ws-bg-elevated)' }}>
      {on && <span style={{ width: 7, height: 7, borderRadius: '50%', background: BLUE }} />}
    </span>
  );
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function NewCDCSyncView({ userId, serviceId, credentialId, sourceName, serviceName, loadCdcFileId, onTitleChange, onSaved, onBack }: NewCDCSyncViewProps) {
  const [tables, setTables] = useState<SourceTable[]>([]);
  const [loadingTables, setLoadingTables] = useState(false);
  const [selectedTable, setSelectedTable] = useState<SourceTable | null>(null);
  const [schemaOpen, setSchemaOpen] = useState(true);
  const [columns, setColumns] = useState<SchemaCol[]>([]);
  const [primaryKeys, setPrimaryKeys] = useState<string[]>([]);
  const [loadingCols, setLoadingCols] = useState(false);
  const [saving, setSaving] = useState(false);
  // Throughput: Normal = 1 partition (~5 MB/s, ordered, recommended); Very high =
  // 2–32 partitions (~5 MB/s each, unordered). Both UI-only until the CDC engine.
  const [throughput, setThroughput] = useState<'normal' | 'very_high'>('normal');
  const [partitions, setPartitions] = useState(2);
  const [outputName, setOutputName] = useState('');
  const [outputLocation, setOutputLocation] = useState<LocationSelection | null>(null);
  const [locationPickerOpen, setLocationPickerOpen] = useState(false);

  const tableLabel = selectedTable?.label || '';

  // Source tables for the picker.
  useEffect(() => {
    if (!credentialId) return;
    let cancelled = false;
    setLoadingTables(true);
    fetch(`/api/integrations/${serviceId}/tables?userId=${encodeURIComponent(userId)}&credentialId=${encodeURIComponent(credentialId)}`)
      .then((r) => (r.ok ? r.json() : { tables: [] }))
      .then((d) => {
        if (cancelled) return;
        const raw: any[] = Array.isArray(d?.tables) ? d.tables : [];
        setTables(raw.map((t) => {
          const schema = t.schema || t.schema_name || '';
          const name = t.name || t.table || '';
          return { schema, name, label: schema ? `"${schema}"."${name}"` : `"${name}"` };
        }).filter((t) => t.name));
      })
      .catch(() => { /* keep empty */ })
      .finally(() => { if (!cancelled) setLoadingTables(false); });
    return () => { cancelled = true; };
  }, [serviceId, credentialId, userId]);

  // On pick: infer the schema (system cols + source cols mapped to base types).
  const handlePickTable = useCallback(async (t: SourceTable) => {
    setSelectedTable(t);
    setOutputName(t.label);
    onTitleChange?.(t.label);
    if (!credentialId) return;
    setLoadingCols(true);
    try {
      const url = `/api/integrations/${serviceId}/preview?userId=${encodeURIComponent(userId)}&credentialId=${encodeURIComponent(credentialId)}&table=${encodeURIComponent(t.name)}&schema=${encodeURIComponent(t.schema)}&limit=1&offset=0`;
      const r = await fetch(url);
      const d = await r.json();
      const raw: any[] = d?.columns || [];
      const cols: SchemaCol[] = raw.map((c: any) => {
        const rawType = String(c.type || 'string');
        const base = resolveAdapterType(serviceId, rawType);
        const ps = base === 'Decimal' ? parsePrecisionScale(rawType) : { precision: null, scale: null };
        return { name: c.name, type: base, precision: ps.precision, scale: ps.scale };
      });
      setColumns([...SYSTEM_COLS.map((s) => ({ ...s })), ...cols]);
      // Seed the primary keys from the source table's PK — editable afterwards.
      setPrimaryKeys(raw.filter((c: any) => !!(c.isPrimaryKey || c.primaryKey || c.is_primary_key || c.pk)).map((c: any) => c.name).filter(Boolean));
    } catch {
      setColumns([...SYSTEM_COLS.map((s) => ({ ...s }))]);
      setPrimaryKeys([]);
    } finally {
      setLoadingCols(false);
    }
  }, [serviceId, credentialId, userId, onTitleChange]);

  // Auto-select the first table once the list loads (one-shot — the ref guards
  // against re-picking on re-renders); the user can change it freely afterward.
  const autoPickedRef = useRef(false);
  useEffect(() => {
    if (!autoPickedRef.current && !selectedTable && tables.length > 0) {
      autoPickedRef.current = true;
      handlePickTable(tables[0]);
    }
  }, [tables, selectedTable, handlePickTable]);

  const updateCol = useCallback((i: number, patch: Partial<SchemaCol>) => {
    setColumns((prev) => prev.map((c, idx) => (idx === i ? { ...c, ...patch } : c)));
  }, []);
  const removeCol = useCallback((i: number) => setColumns((prev) => prev.filter((_, idx) => idx !== i)), []);
  const addCol = useCallback(() => setColumns((prev) => [...prev, { name: '', type: 'String' }]), []);

  // Validation badges (cosmetic, honest): a column with no name is "invalid".
  const editable = columns.filter((c) => !c.system);
  const invalid = editable.filter((c) => !c.name.trim()).length;

  const canSave = !!selectedTable && columns.length > 0 && invalid === 0;

  const handleSave = useCallback(async () => {
    if (!canSave || saving) return;
    setSaving(true);
    // Persists the rich config to cdc_syncs; the streaming engine (replication
    // slot → output stream → worker) materialises the output dataset later.
    try {
      const res = await fetch('/api/cdc-syncs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          credentialId,
          service: serviceId,
          tableSchema: selectedTable?.schema,
          tableName: selectedTable?.name,
          syncResourceId: selectedTable ? [selectedTable.schema, selectedTable.name].filter(Boolean).join('.') : undefined,
          schemaColumns: columns,
          primaryKeys: primaryKeys.filter((pk) => columns.some((c) => !c.system && c.name === pk)),
          throughput,
          partitions,
          outputDatasetName: outputName.trim(),
          outputProjectId: outputLocation?.projectId ?? null,
          outputFolderId: outputLocation?.folderId ?? null,
          outputFolderPath: outputLocation?.folderPath ?? null,
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || `Save failed (${res.status})`);
      }
      toast.success('CDC sync created.');
      onSaved?.();
    } catch (e: any) {
      toast.error(e?.message || 'Could not create the CDC sync.');
    } finally {
      setSaving(false);
    }
  }, [canSave, saving, credentialId, serviceId, selectedTable, columns, primaryKeys, throughput, partitions, outputName, outputLocation, onSaved]);

  const schemaJson = buildSchemaJson(columns);
  // Only real (non-system) columns can be primary keys; dropping/renaming a
  // column drops it from the selection automatically (validPks is derived).
  const pkOptions = columns.filter((c) => !c.system && c.name.trim()).map((c) => c.name);
  const validPks = primaryKeys.filter((pk) => pkOptions.includes(pk));

  return (
    <div className={styles.sdvContainer}>
      {/* ── SUB-HEADER (slim, sticky) — calca NewTableExportView ── */}
      <div style={{ position: 'sticky', top: 0, zIndex: 10, display: 'flex', alignItems: 'center', gap: 11, padding: '7px 24px', borderBottom: '1px solid var(--ws-border)', background: 'var(--ws-bg-elevated)', flexShrink: 0 }}>
        <button onClick={onBack} aria-label="Back" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 26, height: 26, border: 'none', background: 'transparent', borderRadius: 3, cursor: 'pointer', color: 'var(--ws-text-secondary)' }}>
          {renderIconByName('arrow-left', 16, 'currentColor')}
        </button>
        <div style={{ width: 28, height: 28, borderRadius: 6, background: 'rgba(45,114,210,0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          {renderIconByName('comparison', 16, BLUE)}
        </div>
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--ws-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {tableLabel || 'New CDC sync'}
          </span>
          <span style={{ fontSize: 12, color: 'var(--ws-text-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            Sync table from {sourceName}
          </span>
        </div>
        <button className={styles.wizContinueBtn} onClick={handleSave} disabled={!canSave || saving} title={!canSave ? 'Select a table and name every column to save' : undefined} style={{ padding: '7px 16px', ...((!canSave || saving) ? { opacity: 0.5, cursor: 'not-allowed' } : {}) }}>
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>

      {/* ── BODY (single scroll owner) ── */}
      <div className={styles.sdvContent}>
        <div style={{ maxWidth: 880, width: '100%', margin: '0 auto', padding: '28px 40px' }}>

          {/* CARD: Table to sync */}
          <div className={styles.wizCard} style={{ marginBottom: 16 }}>
            <h4 className={styles.wizCardHeading}>Table to sync</h4>
            <div style={{ marginTop: 8 }}>
              <TableSelect tables={tables} value={selectedTable} onChange={handlePickTable} loading={loadingTables} />
            </div>
            <span className={styles.wizFieldHint}>Select a table to be sent to the output stream</span>
          </div>

          {/* CARD: Schema (collapsible) */}
          <div className={styles.wizCard}>
            <button
              onClick={() => setSchemaOpen((o) => !o)}
              style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', border: 'none', background: 'transparent', cursor: 'pointer', padding: 0, textAlign: 'left' }}
            >
              <h4 className={styles.wizCardHeading} style={{ margin: 0, flex: 1 }}>Schema</h4>
              {renderIconByName(schemaOpen ? 'chevron-up' : 'chevron-down', 16, 'var(--ws-text-secondary)')}
            </button>

            {schemaOpen && (
              <div style={{ marginTop: 14 }}>
                <div className={styles.sdvInfoBanner}>
                  <span>The initial inferred schema is a best attempt solution at mapping column types from the source system to Foundry column types. Please validate them before proceeding. You will be unable to change the schema once the stream has been created.</span>
                </div>

                {!selectedTable ? (
                  <div style={{ padding: '24px 0', fontSize: 13, color: 'var(--ws-text-tertiary)', textAlign: 'center' }}>
                    Select a table above to infer its schema.
                  </div>
                ) : loadingCols ? (
                  <div style={{ padding: '24px 0', fontSize: 13, color: 'var(--ws-text-tertiary)' }}>Inferring schema…</div>
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20, marginTop: 16 }}>

                    {/* LEFT: column editor */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
                      {columns.map((c, i) => (
                        <div key={`${c.name}-${i}`} style={{ display: 'flex', alignItems: 'center', gap: 7, opacity: c.system ? 0.65 : 1 }}>
                          <span style={{ width: 12, flexShrink: 0, color: 'var(--ws-text-tertiary)', cursor: c.system ? 'default' : 'grab', visibility: c.system ? 'hidden' : 'visible' }}>
                            {renderIconByName('drag-handle-vertical', 13, 'currentColor')}
                          </span>
                          {c.system
                            ? <span style={{ width: 24, height: 24, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{renderDataTypeIcon(c.type, 14)}</span>
                            : <TypeSelect value={c.type} onChange={(t) => updateCol(i, { type: t })} />}
                          <input
                            className={styles.wizFieldInput}
                            style={{ flex: 1, minWidth: 0, height: 28, padding: '0 9px', ...(c.system ? { background: 'var(--ws-bg-subtle)' } : {}) }}
                            value={c.name}
                            readOnly={c.system}
                            placeholder="column_name"
                            onChange={(e) => updateCol(i, { name: e.target.value })}
                          />
                          {!c.system && c.type === 'Decimal' && (
                            <>
                              <input className={styles.wizFieldInput} style={{ width: 62, height: 28, padding: '0 6px' }} type="number" placeholder="Prec." value={c.precision ?? ''} onChange={(e) => updateCol(i, { precision: e.target.value === '' ? null : Number(e.target.value) })} />
                              <input className={styles.wizFieldInput} style={{ width: 54, height: 28, padding: '0 6px' }} type="number" placeholder="Scale" value={c.scale ?? ''} onChange={(e) => updateCol(i, { scale: e.target.value === '' ? null : Number(e.target.value) })} />
                            </>
                          )}
                          {!c.system && (
                            <button onClick={() => removeCol(i)} aria-label="Remove column" style={{ width: 24, height: 24, display: 'flex', alignItems: 'center', justifyContent: 'center', border: 'none', background: 'transparent', cursor: 'pointer', flexShrink: 0, color: 'var(--ws-text-tertiary)' }}>
                              {renderIconByName('cross', 13, 'currentColor')}
                            </button>
                          )}
                        </div>
                      ))}
                      <button onClick={addCol} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 4, border: 'none', background: 'transparent', cursor: 'pointer', color: BLUE, fontSize: 13, fontWeight: 500, padding: '4px 0', alignSelf: 'flex-start' }}>
                        {renderIconByName('add', 14, 'currentColor')} Add a column…
                      </button>
                    </div>

                    {/* RIGHT: live Schema JSON (read-only) */}
                    <div style={{ minWidth: 0 }}>
                      <label className={styles.wizFieldLabel}>Schema JSON</label>
                      <pre style={{ margin: '6px 0 0', padding: 12, fontSize: 11.5, lineHeight: 1.55, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', border: '1px solid var(--ws-border)', borderRadius: 4, background: 'var(--ws-bg-subtle)', color: 'var(--ws-text)', overflow: 'auto', maxHeight: 480, whiteSpace: 'pre' }}>
                        {JSON.stringify(schemaJson, null, 2)}
                      </pre>
                    </div>

                  </div>
                )}
              </div>
            )}
          </div>

          {/* CARD: Primary keys */}
          <div className={styles.wizCard}>
            <h4 className={styles.wizCardHeading}>Primary keys</h4>
            <PrimaryKeySelect options={pkOptions} value={validPks} onChange={setPrimaryKeys} />
            <span className={styles.wizFieldHint} style={{ display: 'block', marginTop: 6 }}>Select primary keys from the selected table</span>
          </div>

          {/* CARD: Throughput */}
          <div className={styles.wizCard}>
            <h4 className={styles.wizCardHeading}>Throughput</h4>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>

              {/* Normal — 1 partition, ordered, recommended */}
              <div onClick={() => setThroughput('normal')} style={{ border: `1px solid ${throughput === 'normal' ? BLUE : 'var(--ws-border)'}`, borderRadius: 6, background: throughput === 'normal' ? 'rgba(45,114,210,0.05)' : 'var(--ws-bg-elevated)', cursor: 'pointer', overflow: 'hidden' }}>
                <div style={{ padding: '18px 22px 22px' }}>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
                    <Radio on={throughput === 'normal'} />
                    <ThroughputGlyph />
                    <span style={{ fontSize: 17, fontWeight: 700, color: 'var(--ws-text)' }}>Normal</span>
                    <ul style={{ marginLeft: 'auto', paddingLeft: 18, fontSize: 12.5, color: 'var(--ws-text-secondary)', lineHeight: 1.7 }}>
                      <li>Row order guaranteed on arrival</li>
                      <li>Lowest compute cost</li>
                      <li>Suitable for up to 5MB/s of throughput</li>
                    </ul>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'center', marginTop: 18 }}>
                    <span style={{ display: 'inline-block', padding: '4px 12px', borderRadius: 4, fontSize: 12.5, fontWeight: 500, background: throughput === 'normal' ? 'rgba(45,114,210,0.12)' : 'var(--ws-bg-subtle)', color: throughput === 'normal' ? BLUE : 'var(--ws-text-secondary)' }}>1 partition ~ 5 MB/s</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'center', marginTop: 22 }}>
                    <div style={{ width: 240, height: 5, borderRadius: 3, background: throughput === 'normal' ? 'rgba(45,114,210,0.25)' : '#e1e5ea', position: 'relative' }}>
                      <span style={{ position: 'absolute', top: -6, left: 'calc(42% - 8px)', width: 16, height: 16, borderRadius: '50%', background: throughput === 'normal' ? BLUE : '#a7b6c2', boxShadow: '0 1px 3px rgba(0,0,0,0.2)' }} />
                    </div>
                  </div>
                </div>
                <div style={{ padding: 9, textAlign: 'center', fontSize: 13, fontWeight: 500, color: BLUE, background: 'rgba(45,114,210,0.08)', borderTop: `1px solid ${throughput === 'normal' ? 'rgba(45,114,210,0.2)' : 'var(--ws-border)'}` }}>Recommended</div>
              </div>

              {/* Very high — 2–32 partitions, unordered */}
              <div onClick={() => setThroughput('very_high')} style={{ border: `1px solid ${throughput === 'very_high' ? BLUE : 'var(--ws-border)'}`, borderRadius: 6, background: throughput === 'very_high' ? 'rgba(45,114,210,0.05)' : 'var(--ws-bg-elevated)', cursor: 'pointer', padding: '18px 22px 22px' }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
                  <Radio on={throughput === 'very_high'} />
                  <ThroughputGlyph double />
                  <span style={{ fontSize: 17, fontWeight: 700, color: 'var(--ws-text)' }}>Very high</span>
                  <ul style={{ marginLeft: 'auto', paddingLeft: 18, fontSize: 12.5, color: 'var(--ws-text-secondary)', lineHeight: 1.7 }}>
                    <li>Order not guaranteed</li>
                    <li>Higher compute cost</li>
                    <li>Best for data over 5MB/s of throughput</li>
                  </ul>
                </div>
                <div style={{ display: 'flex', justifyContent: 'center', marginTop: 18 }}>
                  <span style={{ display: 'inline-block', padding: '4px 12px', borderRadius: 4, fontSize: 12.5, fontWeight: 500, background: throughput === 'very_high' ? 'rgba(45,114,210,0.12)' : 'var(--ws-bg-subtle)', color: throughput === 'very_high' ? BLUE : 'var(--ws-text-secondary)' }}>{partitions} partitions ~ {partitions * 5} MB/s</span>
                </div>
                {/* per-partition track visualization (capped for layout) */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'center', margin: '20px 0 24px' }}>
                  {Array.from({ length: Math.min(partitions, 6) }).map((_, i) => (
                    <div key={i} style={{ width: 240, height: 4, borderRadius: 2, background: throughput === 'very_high' ? 'rgba(45,114,210,0.22)' : '#e1e5ea', position: 'relative' }}>
                      <span style={{ position: 'absolute', top: -5, left: `${18 + (i * 23) % 60}%`, width: 13, height: 13, borderRadius: '50%', background: throughput === 'very_high' ? BLUE : '#a7b6c2' }} />
                    </div>
                  ))}
                </div>
                {/* partition-count slider (2 → 32); each partition ≈ 5 MB/s */}
                <div style={{ position: 'relative', paddingBottom: 26 }}>
                  <input
                    type="range" min={2} max={32} step={1} value={partitions}
                    onChange={(e) => { setThroughput('very_high'); setPartitions(Number(e.target.value)); }}
                    style={{ width: '100%', accentColor: BLUE, cursor: 'pointer' }}
                  />
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--ws-text-tertiary)', marginTop: 2 }}>
                    {[2, 7, 12, 17, 22, 27, 32].map((t) => <span key={t}>{t}</span>)}
                  </div>
                  <span style={{ position: 'absolute', bottom: 0, left: `${Math.min(((partitions - 2) / 30) * 100, 72)}%`, background: '#404854', color: '#fff', fontSize: 11, padding: '2px 8px', borderRadius: 3, whiteSpace: 'nowrap' }}>{partitions} partitions ~ {partitions * 5} MB/s</span>
                </div>
              </div>

            </div>
          </div>

          {/* CARD: Output dataset name and location */}
          <div className={styles.wizCard}>
            <h4 className={styles.wizCardHeading}>Output dataset name and location</h4>
            {/* Output dataset name */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label className={styles.wizFieldLabel}>Output dataset name</label>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, flex: 1, minWidth: 0, border: '1px solid var(--ws-border)', borderRadius: 3, padding: '9px 12px', background: 'var(--ws-bg-elevated)' }}>
                  {renderDatasetIcon(15)}
                  <input
                    value={outputName}
                    onChange={(e) => setOutputName(e.target.value)}
                    placeholder={selectedTable ? '"schema"."table"' : 'Select a table first'}
                    style={{ flex: 1, minWidth: 0, border: 'none', outline: 'none', background: 'transparent', color: 'var(--ws-text)', fontSize: 13, fontFamily: 'inherit' }}
                  />
                </span>
                <span style={{ flexShrink: 0, padding: '4px 10px', borderRadius: 3, fontSize: 12, fontWeight: 500, color: '#0f9960', background: 'rgba(15,153,96,0.1)', border: '1px solid rgba(15,153,96,0.25)' }}>New</span>
              </div>
            </div>

            {/* Location — calca el picker de NewTableExportView */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 16 }}>
              <label className={styles.wizFieldLabel}>Location</label>
              {outputLocation ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', border: '1px solid var(--ws-border)', borderRadius: 3, background: 'var(--ws-bg-elevated)' }}>
                  <span style={{ display: 'inline-flex', flexShrink: 0 }}>{renderIconByName('folder-open', 18, '#E8A838')}</span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: 13, color: 'var(--ws-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{outputLocation.folderPath.split('/').filter(Boolean).pop() || outputLocation.projectName}</div>
                    <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{outputLocation.folderPath}</div>
                  </div>
                  <button onClick={() => setLocationPickerOpen(true)} style={{ flexShrink: 0, border: '1px solid var(--ws-border)', borderRadius: 3, background: 'transparent', cursor: 'pointer', color: 'var(--ws-text-secondary)', fontSize: 12.5, fontWeight: 500, padding: '5px 12px', fontFamily: 'inherit' }}>Change</button>
                </div>
              ) : (
                <button onClick={() => setLocationPickerOpen(true)} style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-start', gap: 8, width: '100%', padding: '10px 12px', border: '1px solid var(--ws-border)', borderRadius: 3, background: 'var(--ws-bg-elevated)', cursor: 'pointer', color: 'var(--ws-text)', fontSize: 13, fontWeight: 500, fontFamily: 'inherit' }}>
                  <span style={{ display: 'inline-flex', flexShrink: 0 }}>{renderIconByName('folder-open', 15, '#E8A838')}</span>
                  Select location
                </button>
              )}
              <span style={{ fontSize: 12, lineHeight: 1.45, color: 'var(--ws-text-tertiary)' }}>Choose where this output dataset is saved in Project &amp; Files.</span>
            </div>
          </div>

        </div>
      </div>
      {locationPickerOpen && typeof document !== 'undefined' && createPortal(
        <ProjectLocationPicker
          userId={userId}
          title="Select where to save the output dataset"
          onSelect={(loc) => { setOutputLocation(loc); setLocationPickerOpen(false); }}
          onClose={() => setLocationPickerOpen(false)}
        />,
        document.body,
      )}
    </div>
  );
}
