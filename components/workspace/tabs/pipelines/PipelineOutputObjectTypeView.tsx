'use client';

// components/workspace/tabs/pipelines/PipelineOutputObjectTypeView.tsx
// ═══════════════════════════════════════════════════════════════════
// Detail view for the "New object type" output endpoint. Opens when
// the user spawns an object_type output from a dataset / artifact's
// hover island, or when they re-open an existing one from the canvas.
//
// Visual structure (Foundry-aligned):
//
//   ┌─────────────────────────────────────────────────────────────┐
//   │ ◇ New object type                                  [Close]  │
//   ├─────────────────────────────────────────────────────────────┤
//   │ Metadata                                                    │
//   │   Name/icon │ Plural name │ Object type ID │ Edits toggle   │
//   ├─────────────────────────────────────────────────────────────┤
//   │ Properties                          [Search properties…]    │
//   │   ┌─────────────────────────────────────────────────────┐   │
//   │   │ <col>  →  <type>  <Property label>           ✓ ⋮ ×  │   │
//   │   │ ...                                                  │   │
//   │   └─────────────────────────────────────────────────────┘   │
//   │   [+ Add property]  [Implement interface]                   │
//   └─────────────────────────────────────────────────────────────┘
//
// Persistence: nothing wired yet — the view is local state. The
// shape lives in canvas spec.nodes' output node `data` so the user's
// in-progress mapping survives refresh. Hooking up to an actual
// ontology deploy is a follow-up; this view defines the editing UX.
// ═══════════════════════════════════════════════════════════════════

import React, { useEffect, useMemo, useState } from 'react';
import { X, Search, Plus, MoreHorizontal, ArrowRight, Check, AlertTriangle, AlertCircle, Key, Bookmark } from 'lucide-react';
import { Box } from 'lucide-react';
import TypeBadge from '@/components/workspace/shared/TypeBadge';

interface SchemaColumn {
  name: string;
  type: string;
  nullable: boolean;
}

interface Props {
  /** The output node's id on the canvas. Used as a stable key for
   *  the view (re-mount on different nodes resets internal state). */
  outputNodeId: string;
  /** Upstream dataset feeding this object type. Drives the columns
   *  shown in the Properties section. */
  sourceDatasetId: string;
  /** Default name for the header chip. Empty string falls back to
   *  the placeholder "New object type". */
  initialName?: string;
  onClose: () => void;
}

type PropertyStatus = 'valid' | 'warning' | 'error';

interface PropertyRow {
  /** Stable client-side id so list operations (drag/drop, delete)
   *  survive renames. Distinct from `propertyId` which is the
   *  user-visible slug. */
  rowKey: string;
  sourceColumn: string;
  sourceType: string;
  propertyName: string;
  propertyId: string;
  isPrimaryKey: boolean;
  isTitle: boolean;
  status: PropertyStatus;
}

/** "hangar_code" → "Hangar Code". Same heuristic Foundry's auto-rename
 *  uses — split on snake/kebab, title-case each token. */
function humanize(snake: string): string {
  return snake
    .replace(/[_-]+/g, ' ')
    .split(' ')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

/** Lower-case identifier preserving underscores so the property's
 *  `id` reads like an API field. */
function slugify(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, '');
}

function newRowKey(): string {
  return `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export default function PipelineOutputObjectTypeView({
  outputNodeId, sourceDatasetId, initialName, onClose,
}: Props) {
  const [name, setName] = useState(initialName?.trim() || 'New object type');
  const [pluralName, setPluralName] = useState(() => {
    const base = (initialName?.trim() || 'New object type');
    return base.endsWith('s') ? base : `${base}s`;
  });
  // Generate a stable id on mount — re-mounting (different node)
  // gets its own id naturally. Real persistence will reuse the
  // server's UUID; until then `crypto.randomUUID` is good enough.
  const [objectTypeId] = useState(() =>
    (typeof crypto !== 'undefined' && 'randomUUID' in crypto)
      ? crypto.randomUUID()
      : `ot_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`,
  );
  const [allowEdits, setAllowEdits] = useState(false);
  const [search, setSearch] = useState('');
  const [properties, setProperties] = useState<PropertyRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Hydrate properties from the upstream dataset's schema. Each
  // column becomes a property row with a default human-readable
  // name. The first column matching `id` (or the first column when
  // no `id` exists) is marked as primary key; the next string-typed
  // column is marked as the title property.
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const r = await fetch(`/api/datasets?datasetId=${encodeURIComponent(sourceDatasetId)}`, { cache: 'no-store' });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const j = await r.json();
        const schema = (j?.dataset?.schema ?? []) as SchemaColumn[];
        if (cancelled) return;
        const rows: PropertyRow[] = schema.map((c) => ({
          rowKey: `p_${c.name}_${Date.now().toString(36)}`,
          sourceColumn: c.name,
          sourceType: c.type,
          propertyName: humanize(c.name),
          propertyId: slugify(c.name),
          isPrimaryKey: false,
          isTitle: false,
          status: 'valid' as const,
        }));
        const pkIdx = Math.max(0, rows.findIndex((r) => r.propertyId === 'id'));
        if (rows[pkIdx]) rows[pkIdx].isPrimaryKey = true;
        const titleIdx = rows.findIndex((r, i) => i !== pkIdx && /name|title|label/i.test(r.propertyId));
        if (titleIdx >= 0) rows[titleIdx].isTitle = true;
        else if (rows[1]) rows[1].isTitle = true;
        setProperties(rows);
      } catch (e: any) {
        if (!cancelled) setError(e?.message ?? 'Failed to load source schema');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [sourceDatasetId]);

  const filteredProperties = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return properties;
    return properties.filter(
      (p) =>
        p.propertyName.toLowerCase().includes(q) ||
        p.propertyId.toLowerCase().includes(q) ||
        p.sourceColumn.toLowerCase().includes(q),
    );
  }, [properties, search]);

  const primaryKey = properties.find((p) => p.isPrimaryKey);
  const titleProp = properties.find((p) => p.isTitle);

  const updateProperty = (rowKey: string, patch: Partial<PropertyRow>) => {
    setProperties((prev) => prev.map((p) => (p.rowKey === rowKey ? { ...p, ...patch } : p)));
  };

  const removeProperty = (rowKey: string) => {
    setProperties((prev) => prev.filter((p) => p.rowKey !== rowKey));
  };

  const addProperty = () => {
    setProperties((prev) => [
      ...prev,
      {
        rowKey: newRowKey(),
        sourceColumn: '',
        sourceType: 'text',
        propertyName: '',
        propertyId: '',
        isPrimaryKey: false,
        isTitle: false,
        status: 'valid',
      },
    ]);
  };

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        background: 'var(--ws-bg)',
        zIndex: 25,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}
      data-output-builder
    >
      {/* ── Header ──────────────────────────────────────────── */}
      <header style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '10px 16px',
        borderBottom: '1px solid var(--ws-border-strong)',
        background: 'var(--ws-bg-elevated)',
        flexShrink: 0,
      }}>
        <span style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          padding: '4px 10px',
          background: 'var(--ws-bg-subtle)',
          border: '1px solid var(--ws-border-strong)',
          borderRadius: 4,
        }}>
          <Box size={14} color="#2563eb" />
          <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--ws-text)' }}>
            {name || 'New object type'}
          </span>
        </span>
        <span style={{ flex: 1 }} />
        <button
          type="button"
          onClick={onClose}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            padding: '5px 10px',
            background: 'transparent',
            border: '1px solid var(--ws-border-strong)',
            borderRadius: 4,
            cursor: 'pointer',
            color: 'var(--ws-text)',
            fontFamily: 'inherit',
            fontSize: 12.5,
          }}
        >
          <X size={13} />
          <span>Close</span>
        </button>
      </header>

      {/* ── Metadata grid ───────────────────────────────────── */}
      <section style={{
        padding: '18px 22px',
        borderBottom: '1px solid var(--ws-border-subtle)',
        flexShrink: 0,
      }}>
        <h3 style={{
          margin: 0,
          marginBottom: 12,
          fontSize: 14,
          fontWeight: 600,
          color: 'var(--ws-text)',
        }}>
          Metadata
        </h3>
        <div style={{
          display: 'grid',
          gridTemplateColumns: '1fr 1fr 1.5fr 1fr',
          gap: 16,
          alignItems: 'flex-end',
        }}>
          <FieldGroup label="Name and icon">
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <span style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 28,
                height: 28,
                background: 'var(--ws-bg-elevated)',
                border: '1px solid var(--ws-border-strong)',
                borderRadius: 4,
                color: '#2563eb',
                flexShrink: 0,
              }}>
                <Box size={14} />
              </span>
              <TextField value={name} onChange={setName} placeholder="Name" />
            </div>
          </FieldGroup>
          <FieldGroup label="Plural name">
            <TextField value={pluralName} onChange={setPluralName} placeholder="Plural name" />
          </FieldGroup>
          <FieldGroup label="Object type ID">
            <TextField value={objectTypeId} onChange={() => {}} readOnly />
          </FieldGroup>
          <FieldGroup label="Edits">
            <label style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              cursor: 'pointer',
              padding: '4px 0',
            }}>
              <Toggle checked={allowEdits} onChange={setAllowEdits} />
              <span style={{ fontSize: 12.5, color: 'var(--ws-text-secondary)' }}>
                Allow edits to objects of this type
              </span>
            </label>
          </FieldGroup>
        </div>
      </section>

      {/* ── Properties ──────────────────────────────────────── */}
      <section style={{
        flex: 1,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        padding: '14px 22px 0',
      }}>
        <header style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          marginBottom: 10,
        }}>
          <h3 style={{
            margin: 0,
            fontSize: 14,
            fontWeight: 600,
            color: 'var(--ws-text)',
          }}>
            Properties
          </h3>
          <PrimarySelector
            icon={<Key size={11} color="#d4a017" />}
            label={primaryKey?.propertyName || primaryKey?.propertyId || 'Id'}
          />
          <PrimarySelector
            icon={<Bookmark size={11} color="#3b82f6" />}
            label={titleProp?.propertyName || titleProp?.propertyId || 'Id'}
          />
          <span style={{ flex: 1 }} />
          <div style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
            <Search
              size={12}
              style={{ position: 'absolute', left: 8, top: '50%', transform: 'translateY(-50%)', color: 'var(--ws-text-quaternary)', pointerEvents: 'none' }}
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search properties…"
              style={{
                padding: '5px 8px 5px 26px',
                fontSize: 12,
                border: '1px solid var(--ws-border-strong)',
                borderRadius: 4,
                background: 'var(--ws-bg-elevated)',
                color: 'var(--ws-text)',
                fontFamily: 'inherit',
                width: 220,
              }}
            />
          </div>
        </header>

        <div style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          paddingRight: 2,
        }}>
          {loading ? (
            <div style={{ padding: 16, color: 'var(--ws-text-tertiary)', fontSize: 12.5 }}>
              Loading dataset schema…
            </div>
          ) : error ? (
            <div style={{ padding: 16, color: '#b91c1c', fontSize: 12.5 }}>{error}</div>
          ) : filteredProperties.length === 0 ? (
            <div style={{ padding: 16, color: 'var(--ws-text-tertiary)', fontSize: 12.5 }}>
              {properties.length === 0
                ? 'No columns in the source dataset yet.'
                : `No properties match "${search}".`}
            </div>
          ) : (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
              {filteredProperties.map((p) => (
                <PropertyRowView
                  key={p.rowKey}
                  row={p}
                  onChange={(patch) => updateProperty(p.rowKey, patch)}
                  onRemove={() => removeProperty(p.rowKey)}
                />
              ))}
            </ul>
          )}
        </div>

        <footer style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '12px 0',
          borderTop: '1px solid var(--ws-border-subtle)',
          marginTop: 8,
          flexShrink: 0,
        }}>
          <FooterButton onClick={addProperty}>
            <Plus size={12} />
            <span>Add property</span>
          </FooterButton>
          <FooterButton disabled>
            <span>Implement interface</span>
          </FooterButton>
        </footer>
      </section>
    </div>
  );
}

// ─────────────────────────────────────────────── Sub-components

function FieldGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span style={{
        fontSize: 10.5,
        fontWeight: 600,
        color: 'var(--ws-text-tertiary)',
        textTransform: 'uppercase',
        letterSpacing: '0.04em',
      }}>
        {label}
      </span>
      {children}
    </div>
  );
}

function TextField({
  value, onChange, placeholder, readOnly,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  readOnly?: boolean;
}) {
  return (
    <input
      type="text"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      readOnly={readOnly}
      style={{
        width: '100%',
        padding: '5px 8px',
        fontSize: 12.5,
        border: '1px solid var(--ws-border-strong)',
        borderRadius: 4,
        background: readOnly ? 'var(--ws-bg-subtle)' : 'var(--ws-bg-elevated)',
        color: readOnly ? 'var(--ws-text-secondary)' : 'var(--ws-text)',
        fontFamily: readOnly ? "'Source Code Pro', monospace" : 'inherit',
      }}
    />
  );
}

function Toggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      role="switch"
      aria-checked={checked}
      style={{
        position: 'relative',
        width: 30,
        height: 18,
        borderRadius: 999,
        border: 'none',
        background: checked ? '#3b82f6' : 'var(--ws-bg-hover)',
        cursor: 'pointer',
        padding: 0,
        transition: 'background 0.15s',
        flexShrink: 0,
      }}
    >
      <span style={{
        position: 'absolute',
        top: 2,
        left: checked ? 14 : 2,
        width: 14,
        height: 14,
        borderRadius: 999,
        background: '#fff',
        transition: 'left 0.15s',
        boxShadow: '0 1px 2px rgba(0,0,0,0.15)',
      }} />
    </button>
  );
}

function PrimarySelector({ icon, label }: { icon: React.ReactNode; label: string }) {
  return (
    <button
      type="button"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        padding: '4px 10px',
        background: 'var(--ws-bg-elevated)',
        border: '1px solid var(--ws-border-strong)',
        borderRadius: 4,
        cursor: 'pointer',
        fontFamily: 'inherit',
        fontSize: 12,
        color: 'var(--ws-text)',
      }}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

function FooterButton({
  children, onClick, disabled,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 5,
        padding: '5px 10px',
        background: 'var(--ws-bg-elevated)',
        border: '1px solid var(--ws-border-strong)',
        borderRadius: 4,
        cursor: disabled ? 'default' : 'pointer',
        opacity: disabled ? 0.5 : 1,
        fontFamily: 'inherit',
        fontSize: 12,
        color: 'var(--ws-text)',
      }}
    >
      {children}
    </button>
  );
}

function StatusGlyph({ status }: { status: PropertyStatus }) {
  if (status === 'error') {
    return <AlertCircle size={14} color="#dc2626" />;
  }
  if (status === 'warning') {
    return <AlertTriangle size={14} color="#d4a017" />;
  }
  return <Check size={14} color="#16a34a" />;
}

function PropertyRowView({
  row, onChange, onRemove,
}: {
  row: PropertyRow;
  onChange: (patch: Partial<PropertyRow>) => void;
  onRemove: () => void;
}) {
  return (
    <li style={{
      display: 'grid',
      gridTemplateColumns: '260px 28px 1fr auto',
      alignItems: 'center',
      gap: 8,
      padding: '4px 0',
    }}>
      {/* Source column dropdown — read-only display for MVP; the
          full dropdown logic (re-pick which column drives this
          property) lives in a follow-up. */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: '5px 8px',
        background: 'var(--ws-bg-elevated)',
        border: '1px solid var(--ws-border-strong)',
        borderRadius: 4,
        fontSize: 12.5,
        color: 'var(--ws-text)',
        overflow: 'hidden',
      }}>
        <TypeBadge type={row.sourceType} />
        <span style={{
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          fontFamily: "'Source Code Pro', monospace",
          fontSize: 12,
        }}>
          {row.sourceColumn || '(no column)'}
        </span>
      </div>

      <span style={{ display: 'inline-flex', justifyContent: 'center', color: 'var(--ws-text-quaternary)' }}>
        <ArrowRight size={14} />
      </span>

      <div style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: '5px 8px',
        background: 'var(--ws-bg-elevated)',
        border: '1px solid var(--ws-border-strong)',
        borderRadius: 4,
      }}>
        <TypeBadge type={row.sourceType} />
        <input
          type="text"
          value={row.propertyName}
          onChange={(e) => onChange({ propertyName: e.target.value, propertyId: slugify(e.target.value) })}
          placeholder="Property label"
          style={{
            flex: 1,
            border: 'none',
            outline: 'none',
            background: 'transparent',
            color: 'var(--ws-text)',
            fontFamily: 'inherit',
            fontSize: 12.5,
            minWidth: 0,
          }}
        />
        {row.isPrimaryKey && <Key size={12} color="#d4a017" />}
        {row.isTitle && <Bookmark size={12} color="#3b82f6" />}
      </div>

      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        <StatusGlyph status={row.status} />
        <button
          type="button"
          aria-label="Property options"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: 22,
            height: 22,
            border: 'none',
            background: 'transparent',
            borderRadius: 3,
            color: 'var(--ws-text-tertiary)',
            cursor: 'pointer',
          }}
        >
          <MoreHorizontal size={14} />
        </button>
        <button
          type="button"
          aria-label="Remove property"
          onClick={onRemove}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: 22,
            height: 22,
            border: 'none',
            background: 'transparent',
            borderRadius: 3,
            color: 'var(--ws-text-tertiary)',
            cursor: 'pointer',
          }}
        >
          <X size={14} />
        </button>
      </div>
    </li>
  );
}
