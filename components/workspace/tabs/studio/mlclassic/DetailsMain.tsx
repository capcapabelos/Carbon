'use client';

import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useWorkspaceRuns } from '@/lib/ml/runs/use-workspace-runs';
import type { RunSummaryWire } from '@/lib/ml/runs/types-detail';
import type { ExternalConfig, ModelAlias, ModelVersion } from '@/lib/ml/registry';
import {
  useDeploymentContext,
  type DeploymentSource,
} from '@/lib/ml/runs/use-deployment-context';
import { useModelAliases } from './useModelAliases';
import e from './experimentsDetails.module.css';

// ─────────────────────────────────────────────────────────────────────
// DetailsMain — main pane of the Details top-tab.
//
// Two variants gated on the discriminated `source`:
//
//   • NativeDetailsView (source.kind === 'native')
//       · Resource usage metrics  → Transforms chart + Live deployments
//       · Job spec accordion      → AutoGluon fit config
//
//   • ExternalDetailsView (source.kind === 'external')
//       · Resource usage metrics  → Endpoint activity (pending audit log)
//                                   + Live deployments
//       · Endpoint configuration accordion → URL + auth + headers
//
// Shared chrome lives in ResourceCard (header + range picker + collapse).
// Pure derivation of display data lives in endpointDisplayFromVersion()
// for unit-testability.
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


// ──────────────────────────────────────────────────────────────────
// Top-level dispatcher
// ──────────────────────────────────────────────────────────────────


interface DetailsMainProps {
  source: DeploymentSource;
  modelNameOrId: string;
}


export default function DetailsMain({ source, modelNameOrId }: DetailsMainProps) {
  // Single decision point. The two variants don't share any internal
  // branching beyond the chrome wrapper — what changes is what each
  // metric panel actually counts and what the bottom accordion holds.
  if (source.kind === 'native') {
    return <NativeDetailsView modelNameOrId={modelNameOrId} />;
  }
  return <ExternalDetailsView source={source} modelNameOrId={modelNameOrId} />;
}


// ──────────────────────────────────────────────────────────────────
// Native variant
// ──────────────────────────────────────────────────────────────────


function NativeDetailsView({ modelNameOrId }: { modelNameOrId: string }) {
  const [range, setRange] = useState<Range>('7d');

  // Resolve project_files.id → canonical ml_registered_models.id so the
  // workspace-runs feed actually returns this model's runs.
  const canonicalModelId = useCanonicalModelId(modelNameOrId) ?? modelNameOrId;
  const { runs } = useWorkspaceRuns({ limit: 200, modelId: canonicalModelId });

  return (
    <div className={e.detMain}>
      <ResourceCard range={range} onRangeChange={setRange}>
        <TransformsPanel runs={runs} rangeDays={RANGE_DAYS[range]} />
        <LiveDeploymentsPanel
          modelNameOrId={canonicalModelId}
          rangeDays={RANGE_DAYS[range]}
        />
      </ResourceCard>
      <JobSpecAccordion />
    </div>
  );
}


// ──────────────────────────────────────────────────────────────────
// External variant
// ──────────────────────────────────────────────────────────────────


function ExternalDetailsView({
  source, modelNameOrId,
}: {
  source: Extract<DeploymentSource, { kind: 'external' }>;
  modelNameOrId: string;
}) {
  const [range, setRange] = useState<Range>('7d');
  // Same context the Live deployment panel reads — React Query dedupes
  // by query key so we share the underlying fetches without writing
  // a duplicate loader here.
  const { context } = useDeploymentContext({ source, modelNameOrId });
  const canonicalModelId = context?.modelId ?? null;
  const latestVersion = context?.latestVersion ?? null;

  return (
    <div className={e.detMain}>
      <ResourceCard range={range} onRangeChange={setRange}>
        <EndpointActivityPanel />
        <LiveDeploymentsPanel
          modelNameOrId={canonicalModelId}
          rangeDays={RANGE_DAYS[range]}
        />
      </ResourceCard>
      <EndpointConfigAccordion latestVersion={latestVersion} />
    </div>
  );
}


// ──────────────────────────────────────────────────────────────────
// Shared chrome — header + range picker + collapse, body slot
// ──────────────────────────────────────────────────────────────────


function ResourceCard({
  range, onRangeChange, children,
}: {
  range: Range;
  onRangeChange: (r: Range) => void;
  children: React.ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(false);
  return (
    <div className={e.detResourceCard}>
      <div className={e.detResourceHeader}>
        <span className={e.detResourceTitle}>Resource usage metrics</span>
        <div className={e.detResourceActions}>
          <RangePicker value={range} onChange={onRangeChange} />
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
      {!collapsed && <div className={e.detResourceBody}>{children}</div>}
    </div>
  );
}


// ──────────────────────────────────────────────────────────────────
// Shared helper: resolve canonical model id (project_files.id →
// ml_registered_models.id). Re-used across both variants.
// ──────────────────────────────────────────────────────────────────


function useCanonicalModelId(modelNameOrId: string | null): string | null {
  const q = useQuery<{
    configurations: Array<{ id: string; modelId: string }>;
  }>({
    queryKey: ['ml', 'models', modelNameOrId, 'configurations'],
    enabled: !!modelNameOrId,
    staleTime: 5_000,
    queryFn: async () => {
      const res = await fetch(
        `/api/ml/models/${encodeURIComponent(modelNameOrId!)}/configurations?limit=1`,
      );
      if (!res.ok) return { configurations: [] };
      return res.json();
    },
  });
  return q.data?.configurations?.[0]?.modelId ?? null;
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
            background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border-light)', borderRadius: 4,
            boxShadow: '0 4px 12px var(--ws-shadow)', zIndex: 2, minWidth: 160,
          }}>
            {(Object.keys(RANGE_LABELS) as Range[]).map(k => (
              <button
                key={k}
                type="button"
                onClick={() => { onChange(k); setOpen(false); }}
                style={{
                  display: 'block', width: '100%', textAlign: 'left',
                  padding: '8px 12px', border: 'none', background: value === k ? 'var(--ws-bg-subtle)' : 'var(--ws-bg-elevated)',
                  fontSize: 12.5, cursor: 'pointer', color: 'var(--ws-text)',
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
// Bar-chart panel — generic chassis shared by Transforms + Live deployments
//
// Both metrics bucket their domain rows into one bar per day across the
// selected range. The structural shape (Y axis + grid + bars + legend +
// X-axis labels + empty state) is identical; only the data source, the
// title, the bar tint, and the unit label change. Inline-style chart so
// we don't pull in a chart lib for two bar series.
// ─────────────────────────────────────────────────────────────────────

interface DayBucket {
  date: Date;
  label: string;
  count: number;
}

function bucketByDay<T>(
  items: T[],
  rangeDays: number,
  getDate: (item: T) => Date | null,
): DayBucket[] {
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

  for (const item of items) {
    const at = getDate(item);
    if (!at || at < start) continue;
    const idx = Math.floor((at.getTime() - start.getTime()) / (24 * 60 * 60 * 1000));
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


interface BarChartPanelProps {
  title: string;
  /** Pre-bucketed series. Caller controls how the source rows are
   *  filtered + dated; this component only renders. */
  buckets: DayBucket[];
  /** Bar fill — Transforms uses blue, Live deployments uses green so
   *  the two panels read as different categories at a glance. */
  barColor: string;
  /** Singular form for tooltip / legend (e.g. "transform",
   *  "deployment event"). Pluralised by adding `s` when count != 1. */
  unitLabel: string;
  /** Tooltip text shown when the bar count is zero — overrides the
   *  default empty-state description so the two panels can explain
   *  what they count differently. */
  emptyDescription: string;
}


function BarChartPanel({
  title, buckets, barColor, unitLabel, emptyDescription,
}: BarChartPanelProps) {
  const total = buckets.reduce((acc, b) => acc + b.count, 0);

  if (total === 0) {
    return (
      <div className={e.detPanel}>
        <div className={e.detPanelHeader}>
          {title}
          <InfoIcon className={e.detPanelHeaderInfo} />
        </div>
        <div className={e.detPanelEmpty}>
          <ChartEmptyIcon className={e.detPanelEmptyIcon} />
          <h4 className={e.detPanelEmptyTitle}>No usage in time range</h4>
          <p className={e.detPanelEmptyDesc}>{emptyDescription}</p>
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
        {title}
        <InfoIcon className={e.detPanelHeaderInfo} />
      </div>
      <div style={{ padding: '20px 24px 16px' }}>
        <div style={{ display: 'flex', gap: 12 }}>
          {/* Y axis */}
          <div style={{
            display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
            fontSize: 11, color: 'var(--ws-text-tertiary)', textAlign: 'right', width: 32,
            height: 220, fontVariantNumeric: 'tabular-nums',
          }}>
            {ticks.map((t, i) => <span key={i}>{t}</span>)}
          </div>

          {/* Chart area */}
          <div style={{
            flex: 1, position: 'relative', height: 220,
            borderLeft: '1px solid var(--ws-border-light)', borderBottom: '1px solid var(--ws-border-light)',
          }}>
            {/* Horizontal gridlines */}
            {ticks.map((_, i) => (
              <div
                key={i}
                style={{
                  position: 'absolute', left: 0, right: 0,
                  top: `${(i / (ticks.length - 1)) * 100}%`,
                  borderTop: '1px dashed var(--ws-bg-subtle)',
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
                    title={`${b.label}: ${b.count} ${unitLabel}${b.count === 1 ? '' : 's'}`}
                    style={{
                      flex: 1, height: `${heightPct}%`, minHeight: b.count > 0 ? 2 : 0,
                      background: barColor, borderRadius: '2px 2px 0 0',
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
            fontSize: 12, color: 'var(--ws-text-secondary)', width: 110, paddingTop: 4,
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ width: 10, height: 10, background: barColor, borderRadius: 2 }} />
              <span>{title}</span>
            </div>
            <div style={{ fontSize: 11, color: 'var(--ws-text-tertiary)', marginTop: 4 }}>
              Total: <b style={{ color: 'var(--ws-text)' }}>{total}</b>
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
                  flex: 1, fontSize: 10.5, color: 'var(--ws-text-tertiary)',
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
// Transforms panel — one bar per day, count = training runs created
// ─────────────────────────────────────────────────────────────────────

function TransformsPanel({ runs, rangeDays }: { runs: RunSummaryWire[]; rangeDays: number }) {
  const buckets = useMemo(
    () => bucketByDay(runs, rangeDays, (r) => new Date(r.created_at)),
    [runs, rangeDays],
  );
  return (
    <BarChartPanel
      title="Transforms"
      buckets={buckets}
      barColor="var(--ws-accent-primary)"
      unitLabel="transform"
      emptyDescription="Expand the time range to view training-run history for this model."
    />
  );
}

// ─────────────────────────────────────────────────────────────────────
// Live deployments panel — one bar per day, count = alias state changes
//
// Source: ml_model_aliases.updatedAt. Every deploy / enable / disable /
// health-record RPC writes that column, so the daily count is a fair
// "deployment lifecycle activity" signal without needing a separate
// audit log. Real predict-traffic counts will land when we ship the
// inference audit log (LI3); for now this surfaces deploy activity
// rather than predict throughput, which we call out in the tooltip.
// ─────────────────────────────────────────────────────────────────────

function LiveDeploymentsPanel({
  modelNameOrId, rangeDays,
}: {
  modelNameOrId: string | null;
  rangeDays: number;
}) {
  const { aliases } = useModelAliases(modelNameOrId ?? '');
  const buckets = useMemo(
    () => bucketByDay<ModelAlias>(
      aliases,
      rangeDays,
      (a) => new Date(a.updatedAt),
    ),
    [aliases, rangeDays],
  );

  return (
    <BarChartPanel
      title="Live deployments"
      buckets={buckets}
      // Green reads as "live / active" — same hue family as the
      // 'pinned' cache-status badge in LiveDeploymentPanel, so a user
      // who moves between the two surfaces reads them as the same
      // category at a glance.
      barColor="var(--ws-accent-success)"
      unitLabel="deployment event"
      emptyDescription="No deployment activity in this window. Counts deploy, enable, disable and health-probe events recorded for this model."
    />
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
// Endpoint activity panel — external Details, placeholder until LI3
//
// For external endpoints we don't have a "transforms count" because
// the customer trained the model on their own infra (no runs to
// count). The honest "inference activity" metric — requests-per-day —
// requires the inference audit log that's deferred to the LI3 phase
// of the bigger plan. Until then, this panel surfaces an honest
// "coming soon" instead of a permanently-empty chart that would
// mislead operators into thinking their endpoint has zero traffic.
// Same chassis (`detPanel`) as the bar-chart panels for visual
// consistency.
// ─────────────────────────────────────────────────────────────────────


function EndpointActivityPanel() {
  return (
    <div className={e.detPanel}>
      <div className={e.detPanelHeader}>
        Endpoint activity
        <InfoIcon className={e.detPanelHeaderInfo} />
      </div>
      <div className={e.detPanelEmpty}>
        <ChartEmptyIcon className={e.detPanelEmptyIcon} />
        <h4 className={e.detPanelEmptyTitle}>Request tracking coming soon</h4>
        <p className={e.detPanelEmptyDesc}>
          Node will surface per-day inference request counts, latency
          percentiles, and error rates here once the inference audit log
          ships. Until then, your container&apos;s own metrics (CloudWatch,
          Grafana, etc.) remain the source of truth for traffic and
          response-time observability.
        </p>
      </div>
    </div>
  );
}


// ─────────────────────────────────────────────────────────────────────
// Endpoint configuration accordion — external Details, bottom slot
//
// Replaces the native `JobSpecAccordion` for connected endpoints.
// Surfaces the durable connection metadata: the URL we proxy to, the
// auth scheme, the custom headers count + expandable list, the
// version sequence label. Empty state when no version has been
// connected yet (rare — Details only mounts when one exists).
//
// All display derivation lives in `endpointDisplayFromVersion()` so
// the component stays render-only and the routing rules are testable
// without a React tree.
// ─────────────────────────────────────────────────────────────────────


function EndpointConfigAccordion({
  latestVersion,
}: {
  latestVersion: ModelVersion | null;
}) {
  const display = useMemo(
    () => endpointDisplayFromVersion(latestVersion),
    [latestVersion],
  );

  return (
    <details className={e.detJobAcc} open>
      <summary className={e.detJobAccSummary}>
        <span className={e.detJobAccLeft}>
          Endpoint configuration
          <InfoIcon className={e.detJobAccLeftInfo} />
        </span>
        <span className={e.detJobAccRight}>
          <span className={e.detJobAccChevron}><ChevronDown /></span>
        </span>
      </summary>
      <div className={e.detJobAccBody}>
        {display == null ? (
          <span style={{ color: 'var(--ws-text-tertiary)' }}>
            No connected endpoint yet — connect one from the
            <em> External endpoints</em> tab to populate this section.
          </span>
        ) : (
          <EndpointConfigRows display={display} versionNumber={latestVersion?.version ?? null} />
        )}
      </div>
    </details>
  );
}


function EndpointConfigRows({
  display, versionNumber,
}: {
  display: EndpointDisplay;
  versionNumber: number | null;
}) {
  const [headersExpanded, setHeadersExpanded] = useState(false);
  return (
    <div style={styleConfigGrid}>
      <span style={styleConfigLabel}>URL</span>
      <span style={styleConfigValueMono} title={display.url}>{display.url}</span>

      <span style={styleConfigLabel}>Method</span>
      <span style={styleConfigValueMono}>{display.method}</span>

      <span style={styleConfigLabel}>Authentication</span>
      <span style={styleConfigValue}>
        <span style={styleAuthChip}>{display.authLabel}</span>
      </span>

      <span style={styleConfigLabel}>Custom headers</span>
      <span style={styleConfigValue}>
        {display.customHeaders.length === 0 ? (
          <span style={{ color: 'var(--ws-text-tertiary)' }}>None declared</span>
        ) : (
          <>
            <button
              type="button"
              onClick={() => setHeadersExpanded((v) => !v)}
              style={styleHeadersToggle}
            >
              {display.customHeaders.length}{' '}
              {display.customHeaders.length === 1 ? 'header' : 'headers'}
              {headersExpanded ? ' (hide)' : ' (show)'}
            </button>
            {headersExpanded && (
              <ul style={styleHeadersList}>
                {display.customHeaders.map(([k, v]) => (
                  <li key={k} style={styleHeadersListItem}>
                    <span style={styleConfigValueMono}>{k}:</span>{' '}
                    <span style={styleConfigValueMono}>{v}</span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </span>

      {versionNumber != null && (
        <>
          <span style={styleConfigLabel}>Version</span>
          <span style={styleConfigValueMono}>v{versionNumber}</span>
        </>
      )}
    </div>
  );
}


// ─────────────────────────────────────────────────────────────────────
// Pure helper: project an external version's metadata into a
// display-friendly shape. Exported so the routing rules
// (auth type → human label, header dict → sorted entries, missing
// fields → null) are unit-testable without rendering anything.
// ─────────────────────────────────────────────────────────────────────


export interface EndpointDisplay {
  url: string;
  method: string;
  authLabel: 'None' | 'Bearer' | 'Basic' | 'Custom';
  customHeaders: Array<[string, string]>;
}


export function endpointDisplayFromVersion(
  version: ModelVersion | null,
): EndpointDisplay | null {
  if (!version || version.sourceType !== 'external') return null;
  const cfg = version.externalConfig;
  if (!cfg || typeof cfg.url !== 'string' || cfg.url.length === 0) return null;
  return {
    url: cfg.url,
    method: cfg.method ?? 'POST',
    authLabel: authLabelFromConfig(cfg),
    customHeaders: customHeadersFromConfig(cfg),
  };
}


function authLabelFromConfig(cfg: ExternalConfig): EndpointDisplay['authLabel'] {
  if (cfg.authType === 'bearer') return 'Bearer';
  if (cfg.authType === 'basic') return 'Basic';
  return 'None';
}


function customHeadersFromConfig(cfg: ExternalConfig): Array<[string, string]> {
  if (!cfg.headers || typeof cfg.headers !== 'object') return [];
  // Sort alphabetically by header name — deterministic UI ordering
  // independent of insertion order in the source JSON.
  return Object.entries(cfg.headers).sort(([a], [b]) => a.localeCompare(b));
}


// ─────────────────────────────────────────────────────────────────────
// Endpoint config — inline styles (panel-local, no shared CSS class)
// ─────────────────────────────────────────────────────────────────────


const styleConfigGrid: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'minmax(140px, 200px) 1fr',
  rowGap: 12,
  columnGap: 16,
  alignItems: 'baseline',
  fontSize: 13,
};

const styleConfigLabel: React.CSSProperties = {
  color: 'var(--ws-text-secondary)',
  fontWeight: 500,
  fontSize: 12.5,
};

const styleConfigValue: React.CSSProperties = {
  color: 'var(--ws-text)',
};

const styleConfigValueMono: React.CSSProperties = {
  color: 'var(--ws-text)',
  fontFamily: 'ui-monospace, Menlo, Consolas, monospace',
  fontSize: 12,
  wordBreak: 'break-all',
};

const styleAuthChip: React.CSSProperties = {
  display: 'inline-block',
  padding: '2px 8px',
  borderRadius: 10,
  background: 'var(--ws-bg-subtle)',
  color: 'var(--ws-text)',
  fontSize: 11.5,
  fontWeight: 500,
};

const styleHeadersToggle: React.CSSProperties = {
  background: 'transparent',
  border: 'none',
  padding: 0,
  color: 'var(--ws-accent-primary)',
  fontSize: 12.5,
  fontFamily: 'inherit',
  cursor: 'pointer',
  textDecoration: 'underline',
};

const styleHeadersList: React.CSSProperties = {
  margin: '8px 0 0',
  padding: 0,
  listStyle: 'none',
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
};

const styleHeadersListItem: React.CSSProperties = {
  lineHeight: 1.5,
};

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
