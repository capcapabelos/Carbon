'use client';

import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useWorkspaceRuns } from '@/lib/ml/runs/use-workspace-runs';
import type { RunSummaryWire } from '@/lib/ml/runs/types-detail';
import e from './experimentsDetails.module.css';

// ─────────────────────────────────────────────────────────────────────
// DetailsMain — main pane of the Details top-tab.
//
//   • Resource usage metrics card
//       · Transforms panel — bar chart of training-run counts per day.
//         Each training run = one "transform" execution.
//       · Live deployments panel — empty state (no usage tracking yet).
//   • Job spec accordion — collapsible at the bottom.
// ─────────────────────────────────────────────────────────────────────

type Range = '24h' | '7d' | '30d' | '90d';

const RANGE_LABELS: Record<Range, string> = {
  '24h': 'Last 24 hours',
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
  '90d': 'Last 90 days',
};

const RANGE_DAYS: Record<Range, number> = {
  '24h': 1, '7d': 7, '30d': 30, '90d': 90,
};

export default function DetailsMain({ modelNameOrId }: { modelNameOrId?: string }) {
  return (
    <div className={e.detMain}>
      <ResourceUsageMetricsCard modelNameOrId={modelNameOrId} />
      <JobSpecAccordion />
    </div>
  );
}

function ResourceUsageMetricsCard({ modelNameOrId }: { modelNameOrId?: string }) {
  const [collapsed, setCollapsed] = useState(false);
  const [range, setRange] = useState<Range>('7d');

  // Resolve project_files.id → canonical ml_registered_models.id so the
  // workspace-runs feed actually returns this model's runs.
  const configurationsQuery = useQuery<{
    configurations: Array<{ id: string; modelId: string }>;
  }>({
    queryKey: ['ml', 'models', modelNameOrId, 'configurations'],
    enabled: !!modelNameOrId,
    staleTime: 5_000,
    queryFn: async () => {
      const res = await fetch(`/api/ml/models/${encodeURIComponent(modelNameOrId!)}/configurations?limit=1`);
      if (!res.ok) return { configurations: [] };
      return res.json();
    },
  });
  const canonicalModelId =
    configurationsQuery.data?.configurations?.[0]?.modelId ?? modelNameOrId;

  const { runs } = useWorkspaceRuns({ limit: 200, modelId: canonicalModelId });

  return (
    <div className={e.detResourceCard}>
      <div className={e.detResourceHeader}>
        <span className={e.detResourceTitle}>Resource usage metrics</span>
        <div className={e.detResourceActions}>
          <RangePicker value={range} onChange={setRange} />
          <a
            className={e.detResourceLink}
            href="#"
            onClick={(ev) => ev.preventDefault()}
          >
            View in Resource Management <ExternalLinkIcon />
          </a>
          <button
            type="button"
            className={e.detResourceCollapseBtn}
            onClick={() => setCollapsed((v) => !v)}
            aria-label={collapsed ? 'Expand' : 'Collapse'}
          >
            {collapsed ? <ChevronDown /> : <ChevronUp />}
          </button>
        </div>
      </div>
      {!collapsed && (
        <div className={e.detResourceBody}>
          <TransformsPanel runs={runs} rangeDays={RANGE_DAYS[range]} />
          <LiveDeploymentsPanel />
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Range picker — dropdown
// ─────────────────────────────────────────────────────────────────────

function RangePicker({ value, onChange }: { value: Range; onChange: (v: Range) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ position: 'relative' }}>
      <button type="button" className={e.detDateRangePill} onClick={() => setOpen(o => !o)}>
        <CalendarIcon /> {RANGE_LABELS[value]} <ChevronDown />
      </button>
      {open && (
        <>
          <div style={{ position: 'fixed', inset: 0, zIndex: 1 }} onClick={() => setOpen(false)} />
          <div style={{
            position: 'absolute', top: '100%', right: 0, marginTop: 4,
            background: '#fff', border: '1px solid #dce0e5', borderRadius: 4,
            boxShadow: '0 4px 12px rgba(0,0,0,0.08)', zIndex: 2, minWidth: 160,
          }}>
            {(Object.keys(RANGE_LABELS) as Range[]).map(k => (
              <button
                key={k}
                type="button"
                onClick={() => { onChange(k); setOpen(false); }}
                style={{
                  display: 'block', width: '100%', textAlign: 'left',
                  padding: '8px 12px', border: 'none', background: value === k ? '#f0f3f5' : '#fff',
                  fontSize: 12.5, cursor: 'pointer', color: '#1c2127',
                }}
              >
                {RANGE_LABELS[k]}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Transforms panel — bar chart of runs/day
// ─────────────────────────────────────────────────────────────────────

interface DayBucket {
  date: Date;
  label: string;
  count: number;
}

function bucketRunsByDay(runs: RunSummaryWire[], rangeDays: number): DayBucket[] {
  const now = new Date();
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - rangeDays + 1);

  const buckets: DayBucket[] = [];
  for (let i = 0; i < rangeDays; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    buckets.push({
      date: d,
      label: d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' }),
      count: 0,
    });
  }

  for (const run of runs) {
    const created = new Date(run.created_at);
    if (created < start) continue;
    const idx = Math.floor((created.getTime() - start.getTime()) / (24 * 60 * 60 * 1000));
    if (idx >= 0 && idx < buckets.length) {
      buckets[idx].count += 1;
    }
  }

  return buckets;
}

function niceMax(value: number): number {
  if (value <= 0) return 4;
  if (value <= 4) return 4;
  if (value <= 10) return 10;
  const magnitude = Math.pow(10, Math.floor(Math.log10(value)));
  return Math.ceil(value / magnitude) * magnitude;
}

function TransformsPanel({ runs, rangeDays }: { runs: RunSummaryWire[]; rangeDays: number }) {
  const buckets = useMemo(() => bucketRunsByDay(runs, rangeDays), [runs, rangeDays]);
  const total = buckets.reduce((acc, b) => acc + b.count, 0);

  if (total === 0) {
    return (
      <div className={e.detPanel}>
        <div className={e.detPanelHeader}>
          Transforms
          <InfoIcon className={e.detPanelHeaderInfo} />
        </div>
        <div className={e.detPanelEmpty}>
          <ChartEmptyIcon className={e.detPanelEmptyIcon} />
          <h4 className={e.detPanelEmptyTitle}>No usage in time range</h4>
          <p className={e.detPanelEmptyDesc}>
            Expand the time range to view training-run history for this model.
          </p>
        </div>
      </div>
    );
  }

  const maxCount = Math.max(...buckets.map(b => b.count));
  const yMax = niceMax(maxCount);
  const ticks = [yMax, Math.round(yMax * 0.75), Math.round(yMax * 0.5), Math.round(yMax * 0.25), 0];

  return (
    <div className={e.detPanel}>
      <div className={e.detPanelHeader}>
        Transforms
        <InfoIcon className={e.detPanelHeaderInfo} />
      </div>
      <div style={{ padding: '20px 24px 16px' }}>
        <div style={{ display: 'flex', gap: 12 }}>
          {/* Y axis */}
          <div style={{
            display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
            fontSize: 11, color: '#8a9ba8', textAlign: 'right', width: 32,
            height: 220, fontVariantNumeric: 'tabular-nums',
          }}>
            {ticks.map((t, i) => <span key={i}>{t}</span>)}
          </div>

          {/* Chart area */}
          <div style={{
            flex: 1, position: 'relative', height: 220,
            borderLeft: '1px solid #dce0e5', borderBottom: '1px solid #dce0e5',
          }}>
            {/* Horizontal gridlines */}
            {ticks.map((_, i) => (
              <div
                key={i}
                style={{
                  position: 'absolute', left: 0, right: 0,
                  top: `${(i / (ticks.length - 1)) * 100}%`,
                  borderTop: '1px dashed #eff1f3',
                }}
              />
            ))}

            {/* Bars */}
            <div style={{
              position: 'absolute', inset: 0, display: 'flex',
              alignItems: 'flex-end', gap: 2, padding: '0 2px',
            }}>
              {buckets.map((b, i) => {
                const heightPct = yMax === 0 ? 0 : (b.count / yMax) * 100;
                return (
                  <div
                    key={i}
                    title={`${b.label}: ${b.count} transform${b.count === 1 ? '' : 's'}`}
                    style={{
                      flex: 1, height: `${heightPct}%`, minHeight: b.count > 0 ? 2 : 0,
                      background: '#4a7eff', borderRadius: '2px 2px 0 0',
                      transition: 'opacity .12s', cursor: 'help',
                    }}
                  />
                );
              })}
            </div>
          </div>

          {/* Legend */}
          <div style={{
            display: 'flex', flexDirection: 'column', gap: 6,
            fontSize: 12, color: '#5c7080', width: 90, paddingTop: 4,
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ width: 10, height: 10, background: '#4a7eff', borderRadius: 2 }} />
              <span>Transforms</span>
            </div>
            <div style={{ fontSize: 11, color: '#8a9ba8', marginTop: 4 }}>
              Total: <b style={{ color: '#1c2127' }}>{total}</b>
            </div>
          </div>
        </div>

        {/* X-axis labels */}
        <div style={{
          display: 'flex', gap: 2, padding: '6px 2px 0',
          marginLeft: 44, // align with chart (32 width + 12 gap)
        }}>
          {buckets.map((b, i) => {
            // Only show every Nth label to avoid overlap
            const step = Math.max(1, Math.ceil(buckets.length / 8));
            const show = i % step === 0 || i === buckets.length - 1;
            return (
              <div
                key={i}
                style={{
                  flex: 1, fontSize: 10.5, color: '#8a9ba8',
                  textAlign: 'center', whiteSpace: 'nowrap', overflow: 'hidden',
                }}
              >
                {show ? b.label : ''}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Live deployments panel — empty state (per user request, untouched)
// ─────────────────────────────────────────────────────────────────────

function LiveDeploymentsPanel() {
  return (
    <div className={e.detPanel}>
      <div className={e.detPanelHeader}>
        Live deployments
        <InfoIcon className={e.detPanelHeaderInfo} />
      </div>
      <div className={e.detPanelEmpty}>
        <ChartEmptyIcon className={e.detPanelEmptyIcon} />
        <h4 className={e.detPanelEmptyTitle}>No usage in time range</h4>
        <p className={e.detPanelEmptyDesc}>
          Expand the time range to view usage for this model.
        </p>
      </div>
    </div>
  );
}

function JobSpecAccordion() {
  return (
    <details className={e.detJobAcc}>
      <summary className={e.detJobAccSummary}>
        <span className={e.detJobAccLeft}>
          Job spec
          <InfoIcon className={e.detJobAccLeftInfo} />
        </span>
        <span className={e.detJobAccRight}>
          <ClipboardIcon />
          <span className={e.detJobAccChevron}><ChevronDown /></span>
        </span>
      </summary>
      <div className={e.detJobAccBody}>
        The job spec for this model will appear once a training run produces one.
      </div>
    </details>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Icons
// ─────────────────────────────────────────────────────────────────────

function CalendarIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2.5" y="3.5" width="11" height="10" rx="1" />
      <path d="M2.5 6h11M5 2v3M11 2v3" />
    </svg>
  );
}

function ChevronDown() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}

function ChevronUp() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 10l4-4 4 4" />
    </svg>
  );
}

function ExternalLinkIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 13L13 3M7 3h6v6" />
    </svg>
  );
}

function InfoIcon({ className }: { className?: string }) {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <circle cx="8" cy="8" r="6.5" />
      <line x1="8" y1="11" x2="8" y2="7.5" />
      <circle cx="8" cy="5" r="0.5" fill="currentColor" />
    </svg>
  );
}

function ClipboardIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="4" y="3" width="8" height="11" rx="1" />
      <path d="M6 3V2.5a.5.5 0 0 1 .5-.5h3a.5.5 0 0 1 .5.5V3" />
    </svg>
  );
}

function ChartEmptyIcon({ className }: { className?: string }) {
  return (
    <svg width="56" height="44" viewBox="0 0 64 50" fill="currentColor" className={className} aria-hidden="true">
      <path d="M4 38 V16 h3 v22z M11 38 V20 h3 v18z M18 38 V10 h3 v28z M25 38 V22 h3 v16z M32 38 V6 h3 v32z M39 38 V18 h3 v20z M46 38 V14 h3 v24z M53 38 V24 h3 v14z" opacity="0.85" />
      <path d="M2 42 h60 v2 H2z" opacity="0.5" />
    </svg>
  );
}
