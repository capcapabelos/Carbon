// components/sources/explore/actions/DatasetImpactPanel.tsx
//
// Phase 3f — the Impact tab on the dataset detail view.
//
// Reads GET /api/datasets/{id}/schema-impact and renders a per-
// consumer breakdown:
//   · Summary chips:      breaking / compatible / unaffected counts.
//   · Consumer rows:      kind, id, level badge, broken/changed
//                         columns when applicable.
//
// The endpoint defaults to "from each consumer's last_acknowledged
// version → current head", which is the natural "what's pending"
// view. v1 of this panel doesn't expose explicit acknowledgment yet
// — that's a follow-up; here we surface visibility, not action.

'use client';

import React, { useEffect, useMemo, useState } from 'react';
import styles from './actions.module.css';

interface ImpactColumnChange {
  name: string;
  from: string;
  to: string;
  sameCompatGroup: boolean;
}

interface ConsumerImpact {
  level: 'unaffected' | 'compatible' | 'breaking';
  brokenColumns: string[];
  changedColumns: ImpactColumnChange[];
  addedColumns: string[];
}

interface DependencyRow {
  id: string;
  consumerKind: string;
  consumerId: string;
  datasetId: string;
  pinnedVersionId: string | null;
  lastAcknowledgedVersionId: string | null;
  columnRefs: string[];
  followMode: string;
  metadata: Record<string, unknown>;
}

interface DatasetImpactReport {
  datasetId: string;
  fromVersionId: string | null;
  toVersionId: string | null;
  isHeadComparison: boolean;
  consumers: Array<{ dependency: DependencyRow; impact: ConsumerImpact }>;
  summary: { unaffected: number; compatible: number; breaking: number };
}

const KIND_LABELS: Record<string, string> = {
  object_type: 'Object type',
  dashboard_widget: 'Dashboard widget',
  graph_catalog: 'Graph catalog',
  ml_training_run: 'ML training run',
  action_type_binding: 'Action type binding',
  notebook_pin: 'Notebook pin',
};

const LEVEL_STYLES: Record<ConsumerImpact['level'], React.CSSProperties> = {
  breaking: {
    background: 'rgba(217, 56, 56, 0.12)',
    color: '#c23030',
    borderColor: 'rgba(217, 56, 56, 0.3)',
  },
  compatible: {
    background: 'rgba(217, 130, 43, 0.12)',
    color: '#bf7326',
    borderColor: 'rgba(217, 130, 43, 0.3)',
  },
  unaffected: {
    background: 'rgba(13, 128, 80, 0.12)',
    color: '#0d8050',
    borderColor: 'rgba(13, 128, 80, 0.3)',
  },
};

interface Props {
  datasetId: string;
}

export default function DatasetImpactPanel({ datasetId }: Props) {
  const [report, setReport] = useState<DatasetImpactReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!datasetId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(`/api/datasets/${encodeURIComponent(datasetId)}/schema-impact`, {
      cache: 'no-store',
    })
      .then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return (await r.json()) as DatasetImpactReport;
      })
      .then((data) => {
        if (!cancelled) setReport(data);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message ?? 'request failed');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [datasetId]);

  const sortedConsumers = useMemo(() => {
    if (!report) return [];
    // Surface breaking first, then compatible, then unaffected.
    const order: Record<ConsumerImpact['level'], number> = {
      breaking: 0,
      compatible: 1,
      unaffected: 2,
    };
    return [...report.consumers].sort(
      (a, b) => order[a.impact.level] - order[b.impact.level],
    );
  }, [report]);

  if (loading) {
    return (
      <div style={padContainer}>
        <span style={{ color: 'var(--ws-text-secondary)' }}>Loading impact…</span>
      </div>
    );
  }

  if (error) {
    return (
      <div style={padContainer}>
        <span style={{ color: '#c23030' }}>Failed to load impact: {error}</span>
      </div>
    );
  }

  if (!report) return null;

  const totalConsumers =
    report.summary.breaking + report.summary.compatible + report.summary.unaffected;

  return (
    <div style={padContainer}>
      {/* Summary */}
      <div style={{ display: 'flex', gap: 12, marginBottom: 18, flexWrap: 'wrap' }}>
        <SummaryChip label="Consumers" value={totalConsumers} />
        <SummaryChip
          label="Breaking"
          value={report.summary.breaking}
          tone="breaking"
        />
        <SummaryChip
          label="Compatible"
          value={report.summary.compatible}
          tone="compatible"
        />
        <SummaryChip
          label="Unaffected"
          value={report.summary.unaffected}
          tone="unaffected"
        />
      </div>

      {totalConsumers === 0 ? (
        <p style={{ color: 'var(--ws-text-secondary)', fontSize: 13 }}>
          No consumers depend on this dataset yet. As object types, dashboards,
          graphs and ML runs reference its columns, they will appear here with
          their impact when the schema changes.
        </p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {sortedConsumers.map((c) => (
            <ConsumerRow key={c.dependency.id} entry={c} />
          ))}
        </div>
      )}
    </div>
  );
}

const padContainer: React.CSSProperties = {
  flex: 1,
  overflow: 'auto',
  padding: '24px 32px',
};

function SummaryChip({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone?: ConsumerImpact['level'];
}) {
  const style: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 8,
    padding: '6px 12px',
    border: '1px solid var(--ws-border-light)',
    borderRadius: 6,
    background: 'var(--ws-bg-secondary, #f7f7f8)',
    fontSize: 12,
    fontFamily: 'var(--ws-font-sans)',
  };
  if (tone) {
    Object.assign(style, LEVEL_STYLES[tone], { border: '1px solid' });
  }
  return (
    <span style={style}>
      <strong style={{ fontSize: 14 }}>{value}</strong>
      <span>{label}</span>
    </span>
  );
}

function ConsumerRow({
  entry,
}: {
  entry: { dependency: DependencyRow; impact: ConsumerImpact };
}) {
  const { dependency, impact } = entry;
  const kindLabel = KIND_LABELS[dependency.consumerKind] ?? dependency.consumerKind;

  return (
    <div
      style={{
        border: '1px solid var(--ws-border-light)',
        borderRadius: 6,
        padding: '12px 14px',
        background: 'var(--ws-bg-primary, #fff)',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          marginBottom: 6,
        }}
      >
        <LevelBadge level={impact.level} />
        <span style={{ fontWeight: 500, fontSize: 13 }}>{kindLabel}</span>
        <span
          style={{
            fontSize: 11,
            color: 'var(--ws-text-secondary)',
            fontFamily: 'var(--ws-font-mono, monospace)',
          }}
        >
          {dependency.consumerId.slice(0, 12)}
          {dependency.consumerId.length > 12 ? '…' : ''}
        </span>
        <span
          style={{
            marginLeft: 'auto',
            fontSize: 11,
            color: 'var(--ws-text-secondary)',
          }}
        >
          {dependency.followMode.replace('_', ' ')}
        </span>
      </div>
      <div style={{ fontSize: 12, color: 'var(--ws-text-secondary)' }}>
        Reads {dependency.columnRefs.length} column
        {dependency.columnRefs.length === 1 ? '' : 's'}:
        <code style={{ marginLeft: 6, fontSize: 11 }}>
          {dependency.columnRefs.slice(0, 6).join(', ')}
          {dependency.columnRefs.length > 6 ? `, +${dependency.columnRefs.length - 6} more` : ''}
        </code>
      </div>

      {impact.brokenColumns.length > 0 && (
        <div style={{ marginTop: 8, fontSize: 12 }}>
          <strong style={{ color: '#c23030' }}>Dropped:</strong>{' '}
          <code>{impact.brokenColumns.join(', ')}</code>
        </div>
      )}

      {impact.changedColumns.length > 0 && (
        <div style={{ marginTop: 6, fontSize: 12 }}>
          <strong
            style={{
              color: impact.changedColumns.some((c) => !c.sameCompatGroup)
                ? '#c23030'
                : '#bf7326',
            }}
          >
            Type changes:
          </strong>{' '}
          {impact.changedColumns.map((c, i) => (
            <code key={i} style={{ marginRight: 8 }}>
              {c.name}: {c.from} → {c.to}
              {!c.sameCompatGroup ? ' ⚠' : ''}
            </code>
          ))}
        </div>
      )}
    </div>
  );
}

function LevelBadge({ level }: { level: ConsumerImpact['level'] }) {
  const style: React.CSSProperties = {
    display: 'inline-block',
    padding: '2px 8px',
    borderRadius: 4,
    fontSize: 10,
    fontWeight: 600,
    letterSpacing: 0.4,
    textTransform: 'uppercase',
    border: '1px solid',
    ...LEVEL_STYLES[level],
  };
  return <span style={style}>{level}</span>;
}
