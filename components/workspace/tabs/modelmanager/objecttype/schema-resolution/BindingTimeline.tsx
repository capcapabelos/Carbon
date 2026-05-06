// components/workspace/tabs/modelmanager/objecttype/schema-resolution/BindingTimeline.tsx
//
// Phase C — vertical forensic timeline for a single property's
// binding lifecycle. Renders the events fetched from
// /api/object-type-properties/[id]/history with one row per event,
// chronologically ascending, anchored by a left rail.
//
// Each row's icon + accent color encodes the event kind:
//   created      → grey neutral
//   schema_version (added)         → blue
//   schema_version (retyped-compat)→ blue muted
//   schema_version (retyped-cross) → amber
//   schema_version (dropped)       → red
//   deprecated   → amber
//   rebound      → green
//   acknowledged → blue
//
// Schema-version rows can launch a CompareWithSource modal so the
// user can diff the property's snapshot against what the dataset
// actually carried at that version.

'use client';

import React, { useMemo } from 'react';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import { formatRelativeTime } from './usePropertyHealth';
import type {
  BindingHistoryEvent,
  BindingHistoryResponse,
  SchemaVersionPayload,
  ReboundPayload,
  DeprecatedPayload,
  AcknowledgedPayload,
  CreatedPayload,
} from './useBindingHistory';

const TONES = {
  neutral: { fg: '#57606a', bg: 'rgba(139,148,158,0.16)', border: 'rgba(139,148,158,0.28)' },
  blue:    { fg: '#2d72d2', bg: 'rgba(45,114,210,0.1)',  border: 'rgba(45,114,210,0.22)' },
  amber:   { fg: '#d9822b', bg: 'rgba(217,130,43,0.1)', border: 'rgba(217,130,43,0.24)' },
  red:     { fg: '#cf222e', bg: 'rgba(207,34,46,0.08)', border: 'rgba(207,34,46,0.2)'  },
  green:   { fg: '#1a7f37', bg: 'rgba(26,127,55,0.1)',  border: 'rgba(26,127,55,0.22)' },
} as const;

export interface BindingTimelineProps {
  history: BindingHistoryResponse;
  /** Fired when the user clicks the "Compare" affordance on a
   *  schema-version row. Parent opens CompareWithSource modal. */
  onCompare?: (versionId: string, datasetId: string) => void;
  /** Compact variant: tighter padding, smaller icons. Default false. */
  dense?: boolean;
  /** Show only the most recent N events. Useful as a sidebar tab
   *  preview. When omitted, renders the full ribbon. */
  limit?: number;
  emptyHint?: React.ReactNode;
}

export default function BindingTimeline({
  history,
  onCompare,
  dense,
  limit,
  emptyHint,
}: BindingTimelineProps) {
  const events = useMemo(() => {
    if (!limit || limit >= history.events.length) return history.events;
    // Show the most recent N — slice from the tail since events are
    // ascending.
    return history.events.slice(-limit);
  }, [history.events, limit]);

  if (events.length === 0) {
    return (
      <div
        style={{
          padding: dense ? '14px 12px' : '20px 16px',
          fontSize: 12,
          lineHeight: 1.5,
          color: 'var(--ws-text-tertiary, #8b949e)',
          textAlign: 'center',
        }}
      >
        {emptyHint ?? (
          <>
            No timeline events yet. Future schema changes, deprecations, and
            re-binds will land here.
          </>
        )}
      </div>
    );
  }

  return (
    <div
      role="list"
      style={{
        position: 'relative',
        padding: dense ? '8px 0' : '12px 0',
      }}
    >
      {/* Left rail */}
      <div
        aria-hidden
        style={{
          position: 'absolute',
          top: dense ? 16 : 22,
          bottom: dense ? 16 : 22,
          left: dense ? 14 : 18,
          width: 2,
          background: 'var(--ws-border, rgba(0,0,0,0.08))',
          borderRadius: 1,
        }}
      />

      {events.map((evt) => (
        <TimelineRow
          key={evt.id}
          event={evt}
          dense={!!dense}
          onCompare={onCompare}
        />
      ))}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────

function TimelineRow({
  event,
  dense,
  onCompare,
}: {
  event: BindingHistoryEvent;
  dense: boolean;
  onCompare?: (versionId: string, datasetId: string) => void;
}) {
  const meta = describe(event);
  const dot = dense ? 18 : 24;
  const inset = dense ? 14 : 18;

  return (
    <div
      role="listitem"
      style={{
        position: 'relative',
        paddingLeft: dense ? 38 : 48,
        paddingRight: 12,
        paddingTop: dense ? 6 : 8,
        paddingBottom: dense ? 6 : 8,
      }}
    >
      {/* Dot */}
      <div
        aria-hidden
        style={{
          position: 'absolute',
          left: inset - dot / 2 + 1,
          top: dense ? 7 : 10,
          width: dot,
          height: dot,
          borderRadius: '50%',
          background: meta.tone.bg,
          border: `2px solid ${meta.tone.border}`,
          color: meta.tone.fg,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: dense ? 9 : 10,
          fontWeight: 700,
        }}
      >
        {meta.icon}
      </div>

      <div
        style={{
          background: 'var(--ws-bg-elevated, #fff)',
          border: `1px solid ${meta.tone.border}`,
          borderRadius: 6,
          padding: dense ? '8px 10px' : '10px 12px',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            gap: 8,
            alignItems: 'baseline',
            marginBottom: meta.body || meta.compareTarget ? 4 : 0,
          }}
        >
          <div style={{ minWidth: 0, display: 'flex', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' }}>
            <span
              style={{
                fontSize: 11,
                fontWeight: 700,
                letterSpacing: '0.04em',
                textTransform: 'uppercase',
                color: meta.tone.fg,
              }}
            >
              {meta.title}
            </span>
            {meta.subtitle && (
              <span
                style={{
                  fontSize: 11.5,
                  color: 'var(--ws-text, #24292f)',
                  fontWeight: 500,
                }}
              >
                {meta.subtitle}
              </span>
            )}
          </div>
          <span
            title={new Date(event.at).toLocaleString()}
            style={{
              flexShrink: 0,
              fontSize: 10.5,
              color: 'var(--ws-text-tertiary, #8b949e)',
              whiteSpace: 'nowrap',
            }}
          >
            {formatRelativeTime(event.at)}
          </span>
        </div>

        {meta.body && (
          <div
            style={{
              fontSize: 12,
              lineHeight: 1.45,
              color: 'var(--ws-text-secondary, #57606a)',
            }}
          >
            {meta.body}
          </div>
        )}

        {meta.compareTarget && onCompare && (
          <button
            type="button"
            onClick={() =>
              onCompare(meta.compareTarget!.versionId, meta.compareTarget!.datasetId)
            }
            style={{
              marginTop: 6,
              padding: '4px 8px',
              fontSize: 11,
              fontWeight: 600,
              fontFamily: 'inherit',
              border: '1px solid var(--ws-border, rgba(0,0,0,0.1))',
              background: 'var(--ws-bg-subtle, #fafbfc)',
              color: 'var(--ws-text, #24292f)',
              borderRadius: 4,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
            }}
          >
            Compare with source
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </button>
        )}

        {event.byUserId && (
          <div
            style={{
              marginTop: 4,
              fontSize: 10.5,
              color: 'var(--ws-text-tertiary, #8b949e)',
            }}
          >
            by {event.byUserId}
          </div>
        )}
      </div>
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────
// Per-kind description: title + subtitle + body + compareTarget
// ──────────────────────────────────────────────────────────────────

interface RowMeta {
  tone: typeof TONES[keyof typeof TONES];
  icon: React.ReactNode;
  title: string;
  subtitle?: React.ReactNode;
  body?: React.ReactNode;
  compareTarget?: { versionId: string; datasetId: string };
}

function describe(event: BindingHistoryEvent): RowMeta {
  switch (event.kind) {
    case 'created': {
      const p = event.payload as CreatedPayload;
      return {
        tone: TONES.neutral,
        icon: <Dot />,
        title: 'Property created',
        subtitle: (
          <span style={{ fontFamily: monoFont }}>{p.columnName}</span>
        ),
        body: (
          <span>
            Bound to <Mono>{p.columnName}</Mono> as{' '}
            <em style={{ color: 'var(--ws-text, #24292f)' }}>{p.dataType}</em>.
          </span>
        ),
      };
    }
    case 'schema_version': {
      const p = event.payload as SchemaVersionPayload;
      const headTag = p.isHead ? ' (head)' : '';
      const datasetLabel = p.datasetName ?? 'dataset';
      switch (p.change) {
        case 'added':
          return {
            tone: TONES.blue,
            icon: <Plus />,
            title: `v${p.versionNumber}${headTag}`,
            subtitle: (
              <>
                <span style={{ color: 'var(--ws-text-secondary, #57606a)' }}>
                  ({p.origin})
                </span>{' '}
                <DatasetTag name={datasetLabel} />
              </>
            ),
            body: (
              <span>
                Column appeared as <Mono>{p.columnType}</Mono>.
              </span>
            ),
            compareTarget: { versionId: p.versionId, datasetId: p.datasetId },
          };
        case 'dropped':
          return {
            tone: TONES.red,
            icon: <Minus />,
            title: `v${p.versionNumber}${headTag}`,
            subtitle: (
              <>
                <span style={{ color: 'var(--ws-text-secondary, #57606a)' }}>
                  ({p.origin})
                </span>{' '}
                <DatasetTag name={datasetLabel} />
              </>
            ),
            body: (
              <span>
                Column dropped from the dataset (was <Mono>{p.previousType ?? '—'}</Mono>).
              </span>
            ),
            compareTarget: { versionId: p.versionId, datasetId: p.datasetId },
          };
        case 'retyped-compat':
          return {
            tone: TONES.blue,
            icon: <Arrow />,
            title: `v${p.versionNumber}${headTag}`,
            subtitle: (
              <>
                <span style={{ color: 'var(--ws-text-secondary, #57606a)' }}>
                  compatible retype
                </span>{' '}
                <DatasetTag name={datasetLabel} />
              </>
            ),
            body: (
              <span>
                <Mono>{p.previousType}</Mono> → <Mono>{p.columnType}</Mono> (same compat group — silent OK).
              </span>
            ),
            compareTarget: { versionId: p.versionId, datasetId: p.datasetId },
          };
        case 'retyped-cross':
          return {
            tone: TONES.amber,
            icon: <Bang />,
            title: `v${p.versionNumber}${headTag}`,
            subtitle: (
              <>
                <span style={{ color: 'var(--ws-text-secondary, #57606a)' }}>
                  cross-type retype
                </span>{' '}
                <DatasetTag name={datasetLabel} />
              </>
            ),
            body: (
              <span>
                <Mono>{p.previousType}</Mono> → <Mono>{p.columnType}</Mono> — values may need coercion.
              </span>
            ),
            compareTarget: { versionId: p.versionId, datasetId: p.datasetId },
          };
        case 'unchanged':
        default:
          return {
            tone: TONES.neutral,
            icon: <Dot />,
            title: `v${p.versionNumber}${headTag}`,
            subtitle: (
              <>
                <span style={{ color: 'var(--ws-text-secondary, #57606a)' }}>
                  ({p.origin})
                </span>{' '}
                <DatasetTag name={datasetLabel} />
              </>
            ),
            body: <span>Schema head — no change for this column.</span>,
            compareTarget: { versionId: p.versionId, datasetId: p.datasetId },
          };
      }
    }
    case 'deprecated': {
      const p = event.payload as DeprecatedPayload;
      return {
        tone: TONES.amber,
        icon: <Bang />,
        title: 'Deprecated',
        subtitle: p.columnName ? <Mono>{p.columnName}</Mono> : undefined,
        body: (
          <>
            <div>{p.reason}</div>
            {p.kindOfBreak === 'cross-compat-retype' && p.retypedFrom && p.retypedTo && (
              <div style={{ marginTop: 3 }}>
                Type changed: <Mono>{p.retypedFrom}</Mono> → <Mono>{p.retypedTo}</Mono>
              </div>
            )}
          </>
        ),
      };
    }
    case 'rebound': {
      const p = event.payload as ReboundPayload;
      return {
        tone: TONES.green,
        icon: <Refresh />,
        title: 'Re-bound',
        subtitle: (
          <span>
            <Mono>{p.previousColumnName}</Mono> → <Mono>{p.newColumnName}</Mono>
          </span>
        ),
        body: (
          <>
            {p.typeChanged && (
              <div>
                Type: <Mono>{p.previousDataType}</Mono> → <Mono>{p.newDataType}</Mono>
              </div>
            )}
            {p.crossDataset && (
              <div style={{ marginTop: 3 }}>Switched backing dataset.</div>
            )}
            {!p.typeChanged && !p.crossDataset && (
              <div>Column swap within the same dataset and type.</div>
            )}
          </>
        ),
      };
    }
    case 'acknowledged': {
      const p = event.payload as AcknowledgedPayload;
      const reason =
        (p.breakReason as Record<string, unknown> | null | undefined) ?? null;
      const dropped =
        reason && Array.isArray((reason as any).droppedColumns)
          ? ((reason as any).droppedColumns as string[])
          : [];
      return {
        tone: TONES.blue,
        icon: <Check />,
        title: 'Acknowledged',
        subtitle: <span>Schema break accepted at this version.</span>,
        body:
          dropped.length > 0 ? (
            <span>
              Affected columns: {dropped.map((c, i) => (
                <React.Fragment key={c}>
                  {i > 0 && ', '}
                  <Mono>{c}</Mono>
                </React.Fragment>
              ))}
            </span>
          ) : undefined,
      };
    }
    default:
      return {
        tone: TONES.neutral,
        icon: <Dot />,
        title: String(event.kind ?? 'event'),
      };
  }
}

// ──────────────────────────────────────────────────────────────────
// Tiny visual helpers
// ──────────────────────────────────────────────────────────────────

const monoFont = "'SF Mono','Menlo','Consolas',monospace";

function Mono({ children }: { children: React.ReactNode }) {
  return (
    <span
      style={{
        fontFamily: monoFont,
        fontSize: 11.5,
        background: 'var(--ws-bg-subtle, #fafbfc)',
        padding: '0 4px',
        borderRadius: 3,
        color: 'var(--ws-text, #24292f)',
      }}
    >
      {children}
    </span>
  );
}

function DatasetTag({ name }: { name: string }) {
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 3,
        fontSize: 10.5,
        color: 'var(--ws-text-secondary, #57606a)',
      }}
    >
      {renderDatasetIcon(10)}
      <span>{name}</span>
    </span>
  );
}

function Dot() {
  return <span style={{ width: 6, height: 6, background: 'currentColor', borderRadius: '50%' }} />;
}
function Plus() {
  return (
    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}
function Minus() {
  return (
    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}
function Arrow() {
  return (
    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
      <line x1="5" y1="12" x2="19" y2="12" />
      <polyline points="13 6 19 12 13 18" />
    </svg>
  );
}
function Bang() {
  return (
    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
      <line x1="12" y1="6" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  );
}
function Refresh() {
  return (
    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round">
      <polyline points="23 4 23 10 17 10" />
      <polyline points="1 20 1 14 7 14" />
      <path d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15" />
    </svg>
  );
}
function Check() {
  return (
    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}
