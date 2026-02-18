// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/newobject/PropertiesStep.tsx — v2
// ═══════════════════════════════════════════════════════════════════
// Step 3: Map dataset columns to object properties.
// v2: Fetches real column schema from /api/model/schema?datasetId=xxx
//     instead of using MOCK data.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useEffect, useCallback, useState } from 'react';
import styles from '../modelmanager.module.css';
import type { PropertyDef } from './CreateObjectWizard';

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

function autoDetectRoles(columns: { name: string; type: string }[]): {
  primaryKey: string | null;
  title: string | null;
} {
  let primaryKey: string | null = null;
  let title: string | null = null;

  const pkPatterns = ['id', 'uuid', '_id', 'pk', 'key'];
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

  // Fallback: first column as PK
  if (!primaryKey && columns.length > 0) primaryKey = columns[0].name;

  return { primaryKey, title };
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function PropertiesStep({
  value, onChange, datasetId, showTip, onDismissTip,
}: PropertiesStepProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [initialized, setInitialized] = useState(false);

  // ── Fetch real schema from API when entering this step ──
  useEffect(() => {
    if (initialized || value.length > 0 || !datasetId) return;

    let cancelled = false;

    async function fetchSchema() {
      setLoading(true);
      setError(null);

      try {
        const res = await fetch(`/api/model/schema?datasetId=${encodeURIComponent(datasetId)}`);
        const data = await res.json();

        if (!res.ok) throw new Error(data.error || 'Failed to fetch schema');
        if (cancelled) return;

        const columns: { name: string; type: string }[] = data.columns || [];

        if (columns.length === 0) {
          setError('No columns found in this dataset. It may be empty.');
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
          setError(err.message || 'Failed to load dataset columns');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    fetchSchema();
    return () => { cancelled = true; };
  }, [datasetId, value.length, initialized, onChange]);

  // Toggle a property
  const toggleProp = useCallback((idx: number) => {
    const next = [...value];
    next[idx] = { ...next[idx], enabled: !next[idx].enabled };
    onChange(next);
  }, [value, onChange]);

  // Update display name
  const updateName = useCallback((idx: number, name: string) => {
    const next = [...value];
    next[idx] = { ...next[idx], displayName: name };
    onChange(next);
  }, [value, onChange]);

  // Change primary key
  const setPrimaryKey = useCallback((colName: string) => {
    const next = value.map(p => ({
      ...p,
      role: p.columnName === colName ? 'primary' as const
        : p.role === 'primary' ? null
        : p.role,
    }));
    onChange(next);
  }, [value, onChange]);

  // Change title
  const setTitleProp = useCallback((colName: string) => {
    const next = value.map(p => ({
      ...p,
      role: p.columnName === colName ? 'title' as const
        : p.role === 'title' ? null
        : p.role,
    }));
    onChange(next);
  }, [value, onChange]);

  const primaryKeyProp = value.find(p => p.role === 'primary');
  const titleProp = value.find(p => p.role === 'title');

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

  // ── Error state ──
  if (error) {
    return (
      <>
        <div className={styles.wizStepLabel}>STEP 3</div>
        <h2 className={styles.wizStepTitle}>Properties</h2>
        <div className={styles.detectError}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#c23030" strokeWidth="2" strokeLinecap="round">
            <circle cx="12" cy="12" r="10" /><line x1="15" y1="9" x2="9" y2="15" /><line x1="9" y1="9" x2="15" y2="15" />
          </svg>
          <div>
            <strong>Could not load columns</strong>
            <p>{error}</p>
          </div>
          <button className={styles.detectErrorRetry} onClick={() => { setInitialized(false); setError(null); }}>
            Retry
          </button>
        </div>
      </>
    );
  }

  return (
    <>
      <div className={styles.wizStepLabel}>STEP 3</div>
      <h2 className={styles.wizStepTitle}>Properties</h2>
      <p className={styles.wizStepDesc}>
        These are the columns from your dataset. Select which ones to include as object properties.
      </p>

      {showTip && (
        <div className={styles.aiTip}>
          <svg className={styles.aiTipIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="12" cy="12" r="10" /><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" /><line x1="12" y1="17" x2="12.01" y2="17" />
          </svg>
          <div className={styles.aiTipContent}>
            <div className={styles.aiTipTitle}>Columns auto-detected</div>
            <div className={styles.aiTipText}>
              We automatically identified the <strong>primary key</strong> (unique identifier)
              and <strong>title</strong> (display name). You can change them if needed.
            </div>
          </div>
          <button className={styles.aiTipDismiss} onClick={onDismissTip}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
      )}

      {/* Properties table */}
      <div className={styles.propsTable}>
        <div className={styles.propsHead}>
          <span></span>
          <span>Property</span>
          <span>Type</span>
          <span>Role</span>
        </div>
        {value.map((prop, idx) => {
          const friendlyType = getFriendlyType(prop.rawType);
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
                  title={`Original column: ${prop.columnName}`}
                  spellCheck={false}
                />
              </div>
              <div>
                <span className={styles.propsTypeBadge}>
                  <span style={{ fontSize: 10, opacity: 0.7 }}>{friendlyType.icon}</span>
                  {prop.type}
                </span>
              </div>
              <div>
                {prop.role === 'primary' && (
                  <span className={`${styles.propsRoleBadge} ${styles.propsRolePrimary}`}>
                    PK
                  </span>
                )}
                {prop.role === 'title' && (
                  <span className={`${styles.propsRoleBadge} ${styles.propsRoleTitle}`}>
                    TITLE
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Key selection */}
      <div className={styles.propsSection}>
        <div className={styles.propsKeySelect}>
          <div className={styles.propsKeyField}>
            <label className={styles.propsKeyFieldLabel}>
              Primary key
              <span title="The unique identifier for each record (e.g. ID)" style={{ cursor: 'help', opacity: 0.5, marginLeft: 4 }}>ⓘ</span>
            </label>
            <select
              className={styles.propsSelect}
              value={primaryKeyProp?.columnName || ''}
              onChange={e => setPrimaryKey(e.target.value)}
            >
              <option value="">Select field…</option>
              {value.filter(p => p.enabled).map(p => (
                <option key={p.columnName} value={p.columnName}>
                  {p.displayName}
                </option>
              ))}
            </select>
          </div>
          <div className={styles.propsKeyField}>
            <label className={styles.propsKeyFieldLabel}>
              Title property
              <span title="The display name when viewing an object (e.g. Name, Email)" style={{ cursor: 'help', opacity: 0.5, marginLeft: 4 }}>ⓘ</span>
            </label>
            <select
              className={styles.propsSelect}
              value={titleProp?.columnName || ''}
              onChange={e => setTitleProp(e.target.value)}
            >
              <option value="">Select field…</option>
              {value.filter(p => p.enabled).map(p => (
                <option key={p.columnName} value={p.columnName}>
                  {p.displayName}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>
    </>
  );
}