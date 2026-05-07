// components/workspace/tabs/modelmanager/linktypes/schema-resolution/LinkFkRebindPicker.tsx
//
// Phase E — focused column picker for link_type FK rebinds.
// Lighter than the property RebindPicker because:
//   · Single dataset (the source OT's primary backing dataset).
//   · No "smart suggestions" tier — the FK column is just a name
//     string; there's no canonical type the candidate must match
//     within. We DO surface a hint when the picked column's type
//     doesn't look like a join key (UUID/Long/String).
//   · No conflict detection — multiple link_types can share an FK
//     column; that's perfectly valid (one dataset row spawns many
//     incoming links).

'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { renderDataTypeIcon } from '../../objecttype/IconColorPicker';
import { renderDatasetIcon } from '@/lib/icons/dataset';

const PRIMARY = '#2d72d2';
const AMBER = '#d9822b';
const NEUTRAL = '#8b949e';

interface DatasetColumn {
  name: string;
  type: string;
  nullable?: boolean;
  sampleValues?: unknown[];
}

interface Props {
  linkName: string;
  datasetId: string;
  datasetName: string | null;
  currentForeignKeyColumn: string | null;
  onConfirm: (newColumnName: string) => void;
  onCancel: () => void;
  applying?: boolean;
  error?: string | null;
}

const FK_FRIENDLY_TYPES = new Set([
  'UUID',
  'String',
  'Text',
  'Long',
  'Integer',
  'Short',
]);

export default function LinkFkRebindPicker({
  linkName,
  datasetId,
  datasetName,
  currentForeignKeyColumn,
  onConfirm,
  onCancel,
  applying,
  error,
}: Props) {
  const [columns, setColumns] = useState<DatasetColumn[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    fetch(`/api/model/schema?datasetId=${encodeURIComponent(datasetId)}`)
      .then(async (res) => {
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body?.error ?? `HTTP ${res.status}`);
        }
        const json = await res.json();
        return Array.isArray(json.columns)
          ? (json.columns as DatasetColumn[])
          : [];
      })
      .then((cols) => {
        if (!cancelled) setColumns(cols);
      })
      .catch((err) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : 'fetch failed');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [datasetId]);

  const filtered = useMemo(() => {
    if (!columns) return [];
    const q = search.trim().toLowerCase();
    if (!q) return columns;
    return columns.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.type.toLowerCase().includes(q),
    );
  }, [columns, search]);

  const selectedCol =
    selected && columns
      ? columns.find((c) => c.name === selected) ?? null
      : null;

  const looksLikeJoinKey =
    !!selectedCol && FK_FRIENDLY_TYPES.has(selectedCol.type);
  const isSelf =
    !!selectedCol &&
    !!currentForeignKeyColumn &&
    selectedCol.name === currentForeignKeyColumn;

  const canConfirm = !!selected && !isSelf && !applying;

  return (
    <div
      role="dialog"
      aria-label="Re-bind foreign key column"
      onClick={onCancel}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9998,
        background: 'rgba(15,18,24,0.4)',
        backdropFilter: 'blur(2px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 540,
          maxWidth: '94vw',
          maxHeight: '82vh',
          background: 'var(--ws-bg-elevated, #fff)',
          borderRadius: 10,
          border: '1px solid var(--ws-border, rgba(0,0,0,0.08))',
          boxShadow: '0 12px 36px rgba(0,0,0,0.18)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <header
          style={{
            padding: '14px 18px',
            borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
            display: 'flex',
            alignItems: 'flex-start',
            gap: 10,
          }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ws-text, #24292f)' }}>
              Re-bind FK for "{linkName}"
            </div>
            <div
              style={{
                fontSize: 12,
                color: 'var(--ws-text-secondary, #57606a)',
                marginTop: 3,
                lineHeight: 1.5,
              }}
            >
              Source dataset:{' '}
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                {renderDatasetIcon(11)}
                <strong style={{ color: 'var(--ws-text, #24292f)' }}>
                  {datasetName ?? 'dataset'}
                </strong>
              </span>
              . Pick a column to use as the foreign key.
              {currentForeignKeyColumn && (
                <>
                  {' '}Currently:{' '}
                  <span style={{ fontFamily: "'SF Mono','Menlo','Consolas',monospace", color: 'var(--ws-text, #24292f)' }}>
                    {currentForeignKeyColumn}
                  </span>
                  .
                </>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel"
            style={{
              flexShrink: 0,
              padding: 4,
              border: 'none',
              background: 'transparent',
              cursor: 'pointer',
              color: 'var(--ws-text-tertiary, #8b949e)',
              borderRadius: 4,
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </header>

        {/* Search */}
        <div
          style={{
            padding: '10px 14px',
            borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
            background: 'var(--ws-bg-subtle, #fafbfc)',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={NEUTRAL} strokeWidth="2" strokeLinecap="round">
            <circle cx="11" cy="11" r="8" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <input
            autoFocus
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search columns…"
            style={{
              flex: 1,
              border: 'none',
              background: 'transparent',
              fontSize: 13,
              fontFamily: 'inherit',
              color: 'var(--ws-text, #24292f)',
              outline: 'none',
            }}
          />
        </div>

        {/* List */}
        <div style={{ flex: 1, overflowY: 'auto', minHeight: 0 }}>
          {loading && !columns ? (
            <div style={{ padding: '24px 14px', fontSize: 12, color: NEUTRAL, textAlign: 'center' }}>
              Loading columns…
            </div>
          ) : loadError ? (
            <div style={{ padding: '14px 16px', fontSize: 12, color: '#cf222e' }}>
              {loadError}
            </div>
          ) : filtered.length === 0 ? (
            <div style={{ padding: '24px 14px', fontSize: 12, color: NEUTRAL, textAlign: 'center' }}>
              No matching columns.
            </div>
          ) : (
            filtered.map((col) => {
              const isSelected = selected === col.name;
              const isCurrent =
                col.name === currentForeignKeyColumn;
              const friendly = FK_FRIENDLY_TYPES.has(col.type);
              return (
                <div
                  key={col.name}
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => setSelected(col.name)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '8px 14px',
                    cursor: 'pointer',
                    background: isSelected
                      ? 'rgba(45,114,210,0.08)'
                      : 'transparent',
                    borderLeft: isSelected
                      ? `2px solid ${PRIMARY}`
                      : '2px solid transparent',
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
                    {renderDataTypeIcon(col.type, 13)}
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        fontFamily: "'SF Mono','Menlo','Consolas',monospace",
                        fontSize: 12.5,
                        color: 'var(--ws-text, #24292f)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {col.name}
                    </div>
                    <div
                      style={{
                        fontSize: 10.5,
                        color: 'var(--ws-text-secondary, #57606a)',
                        marginTop: 1,
                      }}
                    >
                      {col.type}
                      {col.nullable === false && ' · NOT NULL'}
                    </div>
                  </div>
                  {isCurrent && (
                    <span
                      style={{
                        flexShrink: 0,
                        fontSize: 9.5,
                        fontWeight: 700,
                        letterSpacing: '0.04em',
                        textTransform: 'uppercase',
                        padding: '2px 6px',
                        borderRadius: 3,
                        background: 'rgba(139,148,158,0.16)',
                        color: '#57606a',
                      }}
                    >
                      Current
                    </span>
                  )}
                  {!friendly && !isCurrent && (
                    <span
                      title="Type doesn't look like a typical join key"
                      style={{
                        flexShrink: 0,
                        fontSize: 9.5,
                        fontWeight: 700,
                        letterSpacing: '0.04em',
                        textTransform: 'uppercase',
                        padding: '2px 6px',
                        borderRadius: 3,
                        background: 'rgba(217,130,43,0.12)',
                        color: AMBER,
                      }}
                    >
                      Atypical type
                    </span>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <footer
          style={{
            padding: '12px 18px',
            borderTop: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
            background: 'var(--ws-bg, #fafbfc)',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <div style={{ flex: 1, fontSize: 11.5, minWidth: 0 }}>
            {error ? (
              <span style={{ color: '#cf222e', fontWeight: 500 }}>{error}</span>
            ) : isSelf ? (
              <span style={{ color: NEUTRAL }}>
                That's the current FK — pick a different column.
              </span>
            ) : selectedCol && !looksLikeJoinKey ? (
              <span style={{ color: AMBER, fontWeight: 500 }}>
                {selectedCol.type} columns rarely work as join keys. Confirm only if you know the values match.
              </span>
            ) : selectedCol ? (
              <span style={{ color: 'var(--ws-text-secondary, #57606a)' }}>
                Will set FK to{' '}
                <span style={{ fontFamily: "'SF Mono','Menlo','Consolas',monospace", color: 'var(--ws-text, #24292f)' }}>
                  {selectedCol.name}
                </span>
                .
              </span>
            ) : (
              <span style={{ color: NEUTRAL }}>Select a column to apply.</span>
            )}
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={applying}
            style={{
              padding: '7px 14px',
              fontSize: 13,
              fontFamily: 'inherit',
              border: '1px solid var(--ws-border, rgba(0,0,0,0.12))',
              background: 'var(--ws-bg-elevated, #fff)',
              color: 'var(--ws-text, #24292f)',
              borderRadius: 6,
              cursor: applying ? 'not-allowed' : 'pointer',
              opacity: applying ? 0.6 : 1,
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => selected && onConfirm(selected)}
            disabled={!canConfirm}
            style={{
              padding: '7px 14px',
              fontSize: 13,
              fontWeight: 600,
              fontFamily: 'inherit',
              border: 'none',
              background: canConfirm ? PRIMARY : NEUTRAL,
              color: '#fff',
              borderRadius: 6,
              cursor: canConfirm ? 'pointer' : 'not-allowed',
              opacity: canConfirm ? 1 : 0.6,
            }}
          >
            {applying ? 'Applying…' : 'Re-bind'}
          </button>
        </footer>
      </div>
    </div>
  );
}
