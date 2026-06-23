// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/newobject/PropertiesStep.tsx — v3
// ═══════════════════════════════════════════════════════════════════
// v3: Gracefully handles "no data rows" by showing manual property
//     editor. Also handles dataset-not-found with fallback UI.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useEffect, useCallback, useState } from 'react';
import styles from '../modelmanager.module.css';
import type { PropertyDef } from './CreateObjectWizard';
import { renderDataTypeIcon } from '../objecttype/IconColorPicker';
import { PkBadge, TitleBadge, RoleTooltip, formatTypeLabel } from '../objecttype/PropertyRoleBadges';

// ============================================================================
// TYPES
// ============================================================================

interface PropertiesStepProps {
  value: PropertyDef[];
  onChange: (val: PropertyDef[]) => void;
  datasetId: string;
  showTip: boolean;
  onDismissTip: () => void;
}

// ============================================================================
// FRIENDLY TYPE MAPPING
// ============================================================================

const FRIENDLY_TYPES: Record<string, { label: string; icon: string }> = {
  text: { label: 'Text', icon: 'Aa' },
  varchar: { label: 'Text', icon: 'Aa' },
  char: { label: 'Text', icon: 'Aa' },
  string: { label: 'Text', icon: 'Aa' },
  uuid: { label: 'Unique ID', icon: '#' },
  integer: { label: 'Number', icon: '123' },
  int: { label: 'Number', icon: '123' },
  bigint: { label: 'Number', icon: '123' },
  smallint: { label: 'Number', icon: '123' },
  float: { label: 'Decimal', icon: '1.2' },
  double: { label: 'Decimal', icon: '1.2' },
  decimal: { label: 'Decimal', icon: '1.2' },
  numeric: { label: 'Decimal', icon: '1.2' },
  number: { label: 'Number', icon: '123' },
  money: { label: 'Currency', icon: '€' },
  boolean: { label: 'Yes/No', icon: '◉' },
  bool: { label: 'Yes/No', icon: '◉' },
  date: { label: 'Date', icon: '📅' },
  timestamp: { label: 'Date & time', icon: '📅' },
  timestamptz: { label: 'Date & time', icon: '📅' },
  datetime: { label: 'Date & time', icon: '📅' },
  time: { label: 'Time', icon: '⏰' },
  email: { label: 'Email', icon: '@' },
  url: { label: 'URL', icon: '🔗' },
  json: { label: 'Data', icon: '{}' },
  jsonb: { label: 'Data', icon: '{}' },
  array: { label: 'List', icon: '[]' },
  object: { label: 'Object', icon: '{}' },
  unknown: { label: 'Text', icon: 'Aa' },
};

function getFriendlyType(rawType: string): { label: string; icon: string } {
  const lower = rawType.toLowerCase().replace(/\(.*\)/, '').trim();
  return FRIENDLY_TYPES[lower] || FRIENDLY_TYPES.unknown;
}

function humanizeName(colName: string): string {
  return colName
    .replace(/[_\-]/g, ' ')
    .replace(/\bid\b/gi, 'ID')
    .replace(/\b\w/g, c => c.toUpperCase())
    .replace(/^Id$/, 'ID')
    .trim();
}

// ============================================================================
// AUTO-DETECTION HEURISTICS
// ============================================================================

function autoDetectRoles(columns: { name: string; type: string; isPrimaryKey?: boolean }[]): {
  primaryKey: string | null;
  title: string | null;
} {
  // Default to the dataset's REAL primary key (datasets.schema[].isPrimaryKey,
  // the SSOT). The object type maps to it by default; the user can change it
  // afterwards without ever affecting the dataset's own PK. The name heuristics
  // below are only a fallback for schemaless/legacy datasets with no PK flag.
  let primaryKey: string | null = columns.find(c => c.isPrimaryKey === true)?.name ?? null;
  let title: string | null = null;

  const titlePatterns = ['name', 'title', 'display_name', 'label', 'email', 'subject', 'heading', 'first_name'];

  for (const col of columns) {
    const lower = col.name.toLowerCase();

    if (!primaryKey) {
      if (lower === 'id' || lower === 'uuid' || lower === 'page_id' || lower === '_id') {
        primaryKey = col.name;
      } else if (col.type === 'uuid' && columns.indexOf(col) === 0) {
        primaryKey = col.name;
      }
    }

    if (!title) {
      if (titlePatterns.some(p => lower === p || lower.endsWith(`_${p}`))) {
        title = col.name;
      }
    }
  }

  if (!primaryKey && columns.length > 0) primaryKey = columns[0].name;

  return { primaryKey, title };
}

// ============================================================================
// AVAILABLE TYPES FOR MANUAL ADD
// ============================================================================

const MANUAL_TYPES = ['Text', 'Number', 'Decimal', 'Yes/No', 'Date', 'Date & time', 'Email', 'URL', 'Data'];

// ============================================================================
// COMPONENT
// ============================================================================

export default function PropertiesStep({
  value, onChange, datasetId, showTip, onDismissTip,
}: PropertiesStepProps) {
  const [loading, setLoading] = useState(false);
  const [schemaUnavailable, setSchemaUnavailable] = useState(false);
  const [initialized, setInitialized] = useState(false);

  // ── Manual add state ──
  const [newColName, setNewColName] = useState('');
  const [newColType, setNewColType] = useState('Text');

  // ── Fetch real schema from API ──
  useEffect(() => {
    if (initialized || value.length > 0 || !datasetId) return;

    let cancelled = false;

    async function fetchSchema() {
      setLoading(true);

      try {
        const res = await fetch(`/api/model/schema?datasetId=${encodeURIComponent(datasetId)}`);
        const data = await res.json();

        if (cancelled) return;

        if (!res.ok) {
          // Dataset not found or no rows — switch to manual mode
          console.warn('[PropertiesStep] Schema not available:', data.error);
          setSchemaUnavailable(true);
          // Create default ID + Name properties for the user
          onChange([
            { columnName: 'id', displayName: 'ID', type: 'Text', rawType: 'text', enabled: true, role: 'primary' },
            { columnName: 'name', displayName: 'Name', type: 'Text', rawType: 'text', enabled: true, role: 'title' },
          ]);
          setInitialized(true);
          return;
        }

        const columns: { name: string; type: string; isPrimaryKey?: boolean }[] = data.columns || [];

        if (columns.length === 0) {
          setSchemaUnavailable(true);
          onChange([
            { columnName: 'id', displayName: 'ID', type: 'Text', rawType: 'text', enabled: true, role: 'primary' },
            { columnName: 'name', displayName: 'Name', type: 'Text', rawType: 'text', enabled: true, role: 'title' },
          ]);
          setInitialized(true);
          return;
        }

        const roles = autoDetectRoles(columns);

        const props: PropertyDef[] = columns.map(col => ({
          columnName: col.name,
          displayName: humanizeName(col.name),
          type: getFriendlyType(col.type).label,
          rawType: col.type,
          enabled: true,
          role: col.name === roles.primaryKey ? 'primary' as const
            : col.name === roles.title ? 'title' as const
            : null,
        }));

        onChange(props);
        setInitialized(true);
      } catch (err: any) {
        if (!cancelled) {
          console.error('[PropertiesStep] Schema fetch error:', err);
          setSchemaUnavailable(true);
          onChange([
            { columnName: 'id', displayName: 'ID', type: 'Text', rawType: 'text', enabled: true, role: 'primary' },
            { columnName: 'name', displayName: 'Name', type: 'Text', rawType: 'text', enabled: true, role: 'title' },
          ]);
          setInitialized(true);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    fetchSchema();
    return () => { cancelled = true; };
  }, [datasetId, value.length, initialized, onChange]);

  // ── Handlers ──
  const toggleProp = useCallback((idx: number) => {
    const next = [...value];
    next[idx] = { ...next[idx], enabled: !next[idx].enabled };
    onChange(next);
  }, [value, onChange]);

  const updateName = useCallback((idx: number, name: string) => {
    const next = [...value];
    next[idx] = { ...next[idx], displayName: name };
    onChange(next);
  }, [value, onChange]);

  const setPrimaryKey = useCallback((colName: string) => {
    const next = value.map(p => {
      if (p.columnName === colName) {
        // If already title, become both; otherwise just primary
        return { ...p, role: (p.role === 'title' || p.role === 'both') ? 'both' as const : 'primary' as const };
      }
      // Clear primary from previous holder
      if (p.role === 'primary') return { ...p, role: null };
      if (p.role === 'both') return { ...p, role: 'title' as const };
      return p;
    });
    onChange(next);
  }, [value, onChange]);

  const setTitleProp = useCallback((colName: string) => {
    const next = value.map(p => {
      if (p.columnName === colName) {
        // If already primary, become both; otherwise just title
        return { ...p, role: (p.role === 'primary' || p.role === 'both') ? 'both' as const : 'title' as const };
      }
      // Clear title from previous holder
      if (p.role === 'title') return { ...p, role: null };
      if (p.role === 'both') return { ...p, role: 'primary' as const };
      return p;
    });
    onChange(next);
  }, [value, onChange]);

  const addManualProperty = useCallback(() => {
    if (!newColName.trim()) return;
    const colName = newColName.trim().toLowerCase().replace(/\s+/g, '_');
    // Check for duplicate
    if (value.some(p => p.columnName === colName)) return;

    onChange([...value, {
      columnName: colName,
      displayName: humanizeName(colName),
      type: newColType,
      rawType: newColType.toLowerCase(),
      enabled: true,
      role: null,
    }]);
    setNewColName('');
  }, [newColName, newColType, value, onChange]);

  const removeProperty = useCallback((idx: number) => {
    onChange(value.filter((_, i) => i !== idx));
  }, [value, onChange]);

  const primaryKeyProp = value.find(p => p.role === 'primary' || p.role === 'both');
  const titleProp = value.find(p => p.role === 'title' || p.role === 'both');

  // ── Loading state ──
  if (loading) {
    return (
      <>
        <div className={styles.wizStepLabel}>STEP 3</div>
        <h2 className={styles.wizStepTitle}>Properties</h2>
        <div style={{ padding: '40px 0', textAlign: 'center', color: 'var(--ws-text-secondary)' }}>
          <div className={styles.detectingSpinner} style={{ margin: '0 auto 12px' }} />
          Loading dataset columns…
        </div>
      </>
    );
  }

  return (
    <>
      <div className={styles.wizStepLabel}>STEP 3</div>
      <h2 className={styles.wizStepTitle}>Properties</h2>
      <p className={styles.wizStepDesc}>
        {schemaUnavailable
          ? 'Dataset schema not available. Define your properties manually below.'
          : 'These are the columns from your dataset. Select which ones to include as object properties.'}
      </p>


      {/* Properties table */}
      <div className={styles.propsTable}>
        <div className={styles.propsHead}>
          <span></span>
          <span>Property</span>
          <span>Type</span>
          <span>Role</span>
          {schemaUnavailable && <span></span>}
        </div>
        {value.map((prop, idx) => {
          return (
            <div key={prop.columnName} className={styles.propsRow}>
              <div className={styles.propsCheck}>
                <input
                  type="checkbox"
                  className={styles.propsCheckbox}
                  checked={prop.enabled}
                  onChange={() => toggleProp(idx)}
                />
              </div>
              <div className={styles.propsColName}>
                <input
                  className={styles.propsColNameEditable}
                  value={prop.displayName}
                  onChange={e => updateName(idx, e.target.value)}
                  title={`Column: ${prop.columnName}`}
                  spellCheck={false}
                />
              </div>
              <div>
                <span className={styles.propsTypeBadge}>
                  <RoleTooltip label={formatTypeLabel(prop.type)}>
                    <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                      {renderDataTypeIcon(prop.type, 13)}
                    </span>
                  </RoleTooltip>
                  {prop.type}
                </span>
              </div>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                {(prop.role === 'primary' || prop.role === 'both') && <PkBadge />}
                {(prop.role === 'title'   || prop.role === 'both') && <TitleBadge />}
              </div>
              {schemaUnavailable && (
                <div>
                  <button
                    onClick={() => removeProperty(idx)}
                    style={{
                      border: 'none', background: 'none', cursor: 'pointer', padding: 4,
                      color: 'var(--ws-text-quaternary)', borderRadius: 4,
                    }}
                    title="Remove property"
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                      <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Manual add row */}
      {schemaUnavailable && (
        <div style={{
          display: 'flex', gap: 8, alignItems: 'center',
          marginTop: 8, padding: '8px 0',
        }}>
          <input
            placeholder="Column name…"
            value={newColName}
            onChange={e => setNewColName(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && addManualProperty()}
            style={{
              flex: 1, padding: '6px 10px', borderRadius: 4,
              border: '1px solid var(--ws-border)', fontSize: 13,
              fontFamily: 'inherit', background: 'var(--ws-input-bg, #fff)',
              color: 'var(--ws-text)',
            }}
            spellCheck={false}
          />
          <select
            value={newColType}
            onChange={e => setNewColType(e.target.value)}
            style={{
              padding: '6px 8px', borderRadius: 4,
              border: '1px solid var(--ws-border)', fontSize: 12,
              fontFamily: 'inherit', background: 'var(--ws-input-bg, #fff)',
              color: 'var(--ws-text)',
            }}
          >
            {MANUAL_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
          </select>
          <button
            onClick={addManualProperty}
            disabled={!newColName.trim()}
            style={{
              padding: '6px 12px', borderRadius: 4, fontSize: 12, fontWeight: 600,
              border: '1px solid var(--ws-accent, #2d72d2)',
              background: 'var(--ws-accent, #2d72d2)', color: '#fff',
              cursor: newColName.trim() ? 'pointer' : 'not-allowed',
              opacity: newColName.trim() ? 1 : 0.5,
              fontFamily: 'inherit',
            }}
          >
            Add
          </button>
        </div>
      )}

      {/* Key selection */}
      <div className={styles.propsSection}>
        <div className={styles.propsKeySelect}>
          <div className={styles.propsKeyField}>
            <label className={styles.propsKeyFieldLabel}>
              Primary key
              <span title="Unique identifier for each record" style={{ cursor: 'help', opacity: 0.5, marginLeft: 4 }}>ⓘ</span>
            </label>
            <select
              className={styles.propsSelect}
              value={primaryKeyProp?.columnName || ''}
              onChange={e => setPrimaryKey(e.target.value)}
            >
              <option value="">Select field…</option>
              {value.filter(p => p.enabled).map(p => (
                <option key={p.columnName} value={p.columnName}>{p.displayName}</option>
              ))}
            </select>
          </div>
          <div className={styles.propsKeyField}>
            <label className={styles.propsKeyFieldLabel}>
              Title property
              <span title="Display name when viewing an object" style={{ cursor: 'help', opacity: 0.5, marginLeft: 4 }}>ⓘ</span>
            </label>
            <select
              className={styles.propsSelect}
              value={titleProp?.columnName || ''}
              onChange={e => setTitleProp(e.target.value)}
            >
              <option value="">Select field…</option>
              {value.filter(p => p.enabled).map(p => (
                <option key={p.columnName} value={p.columnName}>{p.displayName}</option>
              ))}
            </select>
          </div>
        </div>
      </div>
    </>
  );
}
