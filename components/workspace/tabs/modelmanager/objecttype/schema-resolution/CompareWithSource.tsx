// components/workspace/tabs/modelmanager/objecttype/schema-resolution/CompareWithSource.tsx
//
// Phase C — side-by-side diff modal that answers "what does my
// ontology binding look like vs what the source dataset actually
// carried at this schema version?". Used as a drill-down from the
// BindingTimeline schema_version rows.
//
// Left pane: the property's CURRENT ontological state (column_name,
// data_type, source_dataset_id). Right pane: the column with the
// SAME name in the dataset's snapshot at the picked version. Field
// rows render a per-attribute equality marker so the user can see
// the exact delta.
//
// Pure-visual component — fetches the dataset version on mount and
// caches it in local state.

'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { renderDataTypeIcon } from '../IconColorPicker';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import { getCompatGroup } from '@/lib/types/base-types';
import type { BindingHistoryProperty } from './useBindingHistory';

const PRIMARY = '#2d72d2';
const AMBER = '#d9822b';
const RED = '#cf222e';
const GREEN = '#1a7f37';
const NEUTRAL = '#8b949e';

interface DatasetSnapshot {
  versionId: string;
  versionNumber: number;
  origin: string;
  createdAt: string;
  isHead: boolean;
  datasetName: string | null;
  columns: Array<{
    name: string;
    type: string;
    nullable?: boolean;
    isPrimaryKey?: boolean;
  }>;
}

export interface CompareWithSourceProps {
  property: BindingHistoryProperty;
  datasetId: string;
  versionId: string;
  /** When closed via overlay click or X. */
  onClose: () => void;
}

export default function CompareWithSource({
  property,
  datasetId,
  versionId,
  onClose,
}: CompareWithSourceProps) {
  const [snapshot, setSnapshot] = useState<DatasetSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    fetch(
      `/api/datasets/${encodeURIComponent(datasetId)}/schema-versions/${encodeURIComponent(versionId)}`,
    )
      .then(async (res) => {
        if (!res.ok) {
          // No HEAD-fallback — the per-version endpoint shipped in
          // Phase C, so a non-OK here is a real failure (deleted
          // version, deleted dataset, RLS denial). Showing HEAD
          // instead would silently misrepresent the snapshot the
          // user asked to compare against.
          const body = await res.json().catch(() => ({}));
          throw new Error(body?.error ?? `HTTP ${res.status}`);
        }
        const json = await res.json();
        return {
          versionId: String(json.version?.id ?? versionId),
          versionNumber: Number(json.version?.versionNumber ?? 0),
          origin: String(json.version?.origin ?? 'unknown'),
          createdAt: String(json.version?.createdAt ?? new Date().toISOString()),
          isHead: !!json.version?.isHead,
          datasetName: json.dataset?.name ?? null,
          columns: Array.isArray(json.version?.columns)
            ? json.version.columns.map((c: any) => ({
                name: String(c.name),
                type: String(c.type ?? 'String'),
                nullable: !!c.nullable,
                isPrimaryKey: !!c.isPrimaryKey,
              }))
            : [],
        } satisfies DatasetSnapshot;
      })
      .then((data) => {
        if (!cancelled) setSnapshot(data);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'fetch failed');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [datasetId, versionId]);

  const sourceCol = useMemo(() => {
    if (!snapshot) return null;
    const target = property.columnName.toLowerCase();
    return (
      snapshot.columns.find((c) => c.name.toLowerCase() === target) ?? null
    );
  }, [snapshot, property.columnName]);

  return createPortal(
    <div
      role="dialog"
      aria-label="Compare property with dataset source"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        background: 'rgba(15, 18, 24, 0.4)',
        backdropFilter: 'blur(2px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 720,
          maxWidth: '94vw',
          maxHeight: '88vh',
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
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: 10,
            padding: '14px 18px',
            borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
          }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ws-text, #24292f)' }}>
              Compare property with source
            </div>
            <div style={{ fontSize: 12, color: 'var(--ws-text-secondary, #57606a)', marginTop: 3, lineHeight: 1.5 }}>
              {snapshot
                ? `Dataset version ${snapshot.versionNumber > 0 ? `v${snapshot.versionNumber}` : ''}${snapshot.isHead ? ' (head)' : ''} · ${snapshot.origin}`
                : loading
                ? 'Loading dataset version…'
                : error
                ? `Failed to load: ${error}`
                : ''}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            style={{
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
        </div>

        {/* Body — two pane diff */}
        <div
          style={{
            flex: 1,
            minHeight: 0,
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            overflowY: 'auto',
          }}
        >
          {/* Left: property */}
          <Pane
            label="Ontology"
            sublabel={property.objectTypeName ?? 'object type'}
            tone="primary"
            iconLeft={
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke={PRIMARY} strokeWidth="2.4" strokeLinecap="round">
                <path d="M21 16V8a2 2 0 00-1-1.73l-7-4a2 2 0 00-2 0l-7 4A2 2 0 003 8v8a2 2 0 001 1.73l7 4a2 2 0 002 0l7-4A2 2 0 0021 16z" />
              </svg>
            }
          >
            <FieldRow label="Property name" value={property.displayName} />
            <FieldRow label="Column" value={property.columnName} mono />
            <FieldRow
              label="Type"
              value={
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  {renderDataTypeIcon(property.dataType, 12)}
                  {property.dataType}
                </span>
              }
            />
            <FieldRow
              label="Source dataset"
              value={property.sourceDatasetId ?? '—'}
              mono
            />
            <FieldRow
              label="Status"
              value={
                property.deprecatedAt ? (
                  <span style={{ color: AMBER, fontWeight: 600 }}>Deprecated</span>
                ) : (
                  <span style={{ color: GREEN, fontWeight: 600 }}>Healthy</span>
                )
              }
            />
            {property.deprecationReason && (
              <FieldRow label="Reason" value={property.deprecationReason} />
            )}
          </Pane>

          {/* Right: dataset version snapshot */}
          <Pane
            label="Dataset"
            sublabel={snapshot?.datasetName ?? 'dataset'}
            tone={sourceCol ? 'success' : 'amber'}
            iconLeft={renderDatasetIcon(13)}
            border="left"
          >
            {loading && !snapshot ? (
              <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)', padding: 8 }}>
                Loading…
              </div>
            ) : !snapshot ? (
              <div style={{ fontSize: 12, color: RED, padding: 8 }}>
                {error ?? 'Snapshot unavailable.'}
              </div>
            ) : sourceCol ? (
              <>
                <FieldRow
                  label="Column"
                  value={sourceCol.name}
                  mono
                  match={
                    sourceCol.name.toLowerCase() === property.columnName.toLowerCase()
                      ? 'same'
                      : 'changed'
                  }
                />
                <FieldRow
                  label="Type"
                  value={
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      {renderDataTypeIcon(sourceCol.type, 12)}
                      {sourceCol.type}
                    </span>
                  }
                  match={typeMatch(property.dataType, sourceCol.type)}
                />
                <FieldRow
                  label="Nullable"
                  value={sourceCol.nullable ? 'yes' : 'no'}
                />
                {sourceCol.isPrimaryKey && (
                  <FieldRow label="Role" value="Primary key in dataset" />
                )}
              </>
            ) : (
              <div
                style={{
                  fontSize: 12,
                  lineHeight: 1.5,
                  color: 'var(--ws-text, #24292f)',
                  background: 'rgba(217,130,43,0.08)',
                  border: '1px solid rgba(217,130,43,0.22)',
                  padding: '8px 10px',
                  borderRadius: 6,
                }}
              >
                Column <Mono>{property.columnName}</Mono> is not present in this
                dataset version. The property would resolve to null until rebound.
              </div>
            )}
          </Pane>
        </div>

        {/* Footer */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            padding: '10px 18px',
            borderTop: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
            background: 'var(--ws-bg-subtle, #fafbfc)',
          }}
        >
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: '6px 12px',
              fontSize: 12,
              fontWeight: 600,
              fontFamily: 'inherit',
              border: '1px solid var(--ws-border, rgba(0,0,0,0.12))',
              background: 'var(--ws-bg-elevated, #fff)',
              color: 'var(--ws-text, #24292f)',
              borderRadius: 5,
              cursor: 'pointer',
            }}
          >
            Close
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// ──────────────────────────────────────────────────────────────────

function typeMatch(propType: string, datasetType: string): 'same' | 'compat' | 'changed' {
  if (propType === datasetType) return 'same';
  if (
    getCompatGroup(propType) === getCompatGroup(datasetType) &&
    getCompatGroup(propType) !== 'unknown'
  ) {
    return 'compat';
  }
  return 'changed';
}

function Pane({
  label,
  sublabel,
  tone,
  iconLeft,
  children,
  border,
}: {
  label: string;
  sublabel: string;
  tone: 'primary' | 'success' | 'amber' | 'red';
  iconLeft: React.ReactNode;
  children: React.ReactNode;
  border?: 'left';
}) {
  const fg = tone === 'success' ? GREEN : tone === 'amber' ? AMBER : tone === 'red' ? RED : PRIMARY;
  return (
    <div
      style={{
        padding: '14px 16px',
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
        borderLeft: border === 'left' ? '1px solid var(--ws-border, rgba(0,0,0,0.06))' : undefined,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          marginBottom: 8,
        }}
      >
        <span style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
          {iconLeft}
        </span>
        <div>
          <div
            style={{
              fontSize: 10,
              fontWeight: 700,
              letterSpacing: '0.06em',
              textTransform: 'uppercase',
              color: fg,
            }}
          >
            {label}
          </div>
          <div
            style={{
              fontSize: 12,
              color: 'var(--ws-text-secondary, #57606a)',
              fontWeight: 500,
            }}
          >
            {sublabel}
          </div>
        </div>
      </div>
      {children}
    </div>
  );
}

function FieldRow({
  label,
  value,
  mono,
  match,
}: {
  label: string;
  value: React.ReactNode;
  mono?: boolean;
  match?: 'same' | 'compat' | 'changed';
}) {
  const matchTone =
    match === 'same'
      ? GREEN
      : match === 'compat'
      ? PRIMARY
      : match === 'changed'
      ? AMBER
      : NEUTRAL;
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        padding: '6px 0',
        borderBottom: '1px dashed var(--ws-border, rgba(0,0,0,0.06))',
      }}
    >
      <div
        style={{
          fontSize: 10,
          fontWeight: 600,
          letterSpacing: '0.04em',
          textTransform: 'uppercase',
          color: 'var(--ws-text-tertiary, #8b949e)',
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          marginBottom: 3,
        }}
      >
        <span>{label}</span>
        {match && (
          <span
            style={{
              fontSize: 9,
              fontWeight: 700,
              padding: '1px 5px',
              borderRadius: 3,
              background:
                match === 'same'
                  ? 'rgba(26,127,55,0.1)'
                  : match === 'compat'
                  ? 'rgba(45,114,210,0.1)'
                  : 'rgba(217,130,43,0.12)',
              color: matchTone,
            }}
          >
            {match === 'same' ? 'identical' : match === 'compat' ? 'compatible' : 'differs'}
          </span>
        )}
      </div>
      <div
        style={{
          fontSize: 12.5,
          color: 'var(--ws-text, #24292f)',
          fontFamily: mono ? "'SF Mono','Menlo','Consolas',monospace" : undefined,
          wordBreak: 'break-all',
        }}
      >
        {value}
      </div>
    </div>
  );
}

function Mono({ children }: { children: React.ReactNode }) {
  return (
    <span
      style={{
        fontFamily: "'SF Mono','Menlo','Consolas',monospace",
        background: 'var(--ws-bg-subtle, #fafbfc)',
        padding: '0 4px',
        borderRadius: 3,
      }}
    >
      {children}
    </span>
  );
}
