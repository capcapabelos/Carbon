// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/datasets/ColumnEditPanel.tsx
// ═══════════════════════════════════════════════════════════════════
// Side panel for editing a dataset COLUMN's metadata (name, type,
// description). Mirrors RowEditPanel's visual style — same module
// CSS, same slide-in animation, same header/body/footer rhythm —
// so the two surfaces feel like a pair.
//
// Editable only when `dataset.sync_active === false` (the
// connector-managed datasets carry the refresh badge in the UI and
// are read-only by contract). The trigger in DataGrid hides the
// edit affordance when readOnly so this component never even
// mounts on synced datasets; the API layer also rejects synced
// edits as a defense-in-depth check.
//
// Persistence path:
//   PATCH /api/datasets/{id}/columns
//     → updates datasets.schema in place
//     → recordSchemaVersion({ origin: 'edit' }) emits a new version
//     → reconciler runs fire-and-forget (Phases A–E cascade)
//
// The Phase 5 cascade is what makes this safe to ship: a
// cross-compat type change or a rename propagates to every consumer
// (object_type properties, link_types) via schema_dependencies and
// surfaces in their own resolution panels.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useCallback, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { renderDataTypeIcon } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { DATASET_TYPES, normalizeDbType, getCompatGroup } from '@/lib/types/base-types';
import p from './rowEditPanel.module.css';

// Mirrors DatasetTab's local SchemaColumn shape so prop assignment
// stays structurally compatible (no index-signature mismatch).
// Description isn't on the persisted shape today; we treat it as an
// optional extra that the API merges into the columns jsonb.
interface SchemaColumn {
  name: string;
  type: string;
  nullable?: boolean;
  description?: string | null;
}

interface Props {
  column: SchemaColumn;
  /** Sibling columns of the same dataset — used to flag rename
   *  collisions client-side so the user catches them before
   *  hitting Save and getting the 409 from the API. */
  allColumns: SchemaColumn[];
  /** Display name for the header. */
  datasetName: string;
  datasetId: string;
  onSaved: () => void;
  onClose: () => void;
}

export default function ColumnEditPanel({
  column,
  allColumns,
  datasetName,
  datasetId,
  onSaved,
  onClose,
}: Props) {
  // The canonical type the UI renders + persists. We initialize
  // from `normalizeDbType` so legacy aliases (e.g. 'int', 'integer')
  // resolve to canonical labels — that way the dropdown's matching
  // option always highlights, no "—" gap.
  const initialType = useMemo(
    () => normalizeDbType(column.type),
    [column.type],
  );
  const sourceGroup = useMemo(() => getCompatGroup(initialType), [initialType]);

  const initialDescription =
    typeof column.description === 'string' ? column.description : '';

  const [name, setName] = useState(column.name);
  const [type, setType] = useState(initialType);
  const [description, setDescription] = useState(initialDescription);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>('');

  const trimmedName = name.trim();
  const collision = useMemo(() => {
    if (!trimmedName) return false;
    return allColumns.some(
      (c) => c.name !== column.name && c.name === trimmedName,
    );
  }, [trimmedName, allColumns, column.name]);

  const dirty =
    trimmedName !== column.name ||
    type !== initialType ||
    description.trim() !== initialDescription.trim();

  const typeCompatible =
    sourceGroup === 'unknown' ||
    getCompatGroup(type) === sourceGroup;

  const canSave =
    dirty && !!trimmedName && !collision && !saving && typeCompatible;

  const handleSave = useCallback(async () => {
    if (!canSave) return;
    setSaving(true);
    setError('');

    const updates: Record<string, unknown> = {};
    if (trimmedName !== column.name) updates.name = trimmedName;
    if (type !== initialType) updates.type = type;
    if (description.trim() !== initialDescription.trim()) {
      updates.description = description.trim() || null;
    }

    try {
      const res = await fetch(
        `/api/datasets/${encodeURIComponent(datasetId)}/columns`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            columnName: column.name,
            updates,
          }),
        },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error ?? `Save failed (${res.status})`);
      }
      onSaved();
    } catch (err: any) {
      setError(err?.message ?? 'Save failed');
    } finally {
      setSaving(false);
    }
  }, [
    canSave,
    trimmedName,
    column.name,
    type,
    initialType,
    description,
    initialDescription,
    datasetId,
    onSaved,
  ]);

  return (
    <div className={p.panel}>
      <div className={p.header}>
        <span className={p.title}>
          Update property{' '}
          <span style={{ fontFamily: "'Source Code Pro','SF Mono',Menlo,monospace", fontWeight: 700 }}>
            {column.name}
          </span>{' '}
          from{' '}
          <span style={{ fontWeight: 500 }}>{datasetName}</span>
        </span>
        <button onClick={onClose} className={p.closeBtn} aria-label="Close">
          <X size={14} />
        </button>
      </div>

      <div className={p.body}>
        {/* Name */}
        <div className={p.field}>
          <label className={p.label}>
            <span>name</span>
          </label>
          <input
            className={p.input}
            value={name}
            onChange={(e) => setName(e.target.value)}
            spellCheck={false}
            autoFocus
          />
          {collision && (
            <span style={{ fontSize: 11, color: '#cf222e', marginTop: 2 }}>
              Another column already uses that name.
            </span>
          )}
        </div>

        {/* Type */}
        <div className={p.field}>
          <label className={p.label}>
            {renderDataTypeIcon(type, 13)}
            <span>type</span>
          </label>
          <select
            className={p.input}
            value={type}
            onChange={(e) => setType(e.target.value)}
            style={{
              fontFamily: "'Source Code Pro','SF Mono',Menlo,Consolas,monospace",
              cursor: 'pointer',
            }}
          >
            {(() => {
              const groups: { group: string; items: typeof DATASET_TYPES }[] = [];
              for (const bt of DATASET_TYPES) {
                const last = groups[groups.length - 1];
                if (last && last.group === bt.group) last.items.push(bt);
                else groups.push({ group: bt.group, items: [bt] });
              }
              return groups.map((g) => (
                <optgroup key={g.group} label={g.group}>
                  {g.items.map((t) => {
                    const compatible =
                      sourceGroup === 'unknown' ||
                      t.compatGroup === sourceGroup;
                    return (
                      <option
                        key={t.value}
                        value={t.value}
                        disabled={!compatible}
                      >
                        {t.label ?? t.value} — {t.description}
                      </option>
                    );
                  })}
                </optgroup>
              ));
            })()}
          </select>
          {sourceGroup !== 'unknown' && (
            <span
              style={{
                fontSize: 11,
                color: 'var(--text-color-secondary, #57606a)',
                marginTop: 2,
                lineHeight: 1.45,
              }}
            >
              Only types compatible with{' '}
              <strong style={{ fontWeight: 600 }}>{initialType}</strong> can be
              selected. Cross-group changes (e.g. text → date) would break
              downstream object types and link types.
            </span>
          )}
          {type !== initialType && typeCompatible && (
            <span
              style={{
                fontSize: 11,
                color: 'var(--text-color-secondary, #57606a)',
                marginTop: 2,
                lineHeight: 1.45,
              }}
            >
              Type change emits a new schema version. Downstream consumers
              (object types, link types) re-evaluate against the new shape.
            </span>
          )}
        </div>

        {/* Description */}
        <div className={p.field}>
          <label className={p.label}>
            <span>description</span>
          </label>
          <textarea
            className={p.textarea}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            spellCheck={true}
            placeholder="Optional. Surfaces in the schema-history timeline and downstream tooling."
          />
        </div>
      </div>

      {error && <div className={p.error}>{error}</div>}

      <div className={p.footer}>
        <button className={p.cancelBtn} onClick={onClose} disabled={saving}>
          Cancel
        </button>
        <button
          className={p.saveBtn}
          onClick={handleSave}
          disabled={!canSave}
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </div>
  );
}
