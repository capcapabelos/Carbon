// components/sources/explore/BuildView.tsx
// Builds tab — a centered plane of sober, flat cards (Data Gateway paradigm):
//   Build summary · Jobs · Logs (only on a failed run, at the bottom where logs
//   belong — never a banner popping in at the top).
// Palantir Node style.

'use client';

import React, { useState } from 'react';
import styles from '@/app/(app)/[slug]/integraciones/integrations.module.css';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import type { SyncItem } from './EditSyncsTab';

export interface BuildInfo {
  id: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  startedAt: string;
  endedAt: string | null;
  duration: string;
  datasets: SyncItem[];
  /** Set on a failed run — drives the error-log panel + AI explain. */
  error?: { message: string; code?: string };
}

interface BuildViewProps {
  build: BuildInfo | null;
  onRebuild?: () => void;
  /** Called when user clicks "Open →" on a dataset row */
  onOpenDataset?: (datasetName: string, datasetId?: string) => void;
  /** Generate an AI explanation of the run's error. Absent → no AI affordance. */
  onExplain?: (error: { message: string; code?: string }) => Promise<string>;
  /** Headline shown above the raw log on a failed run when the error has no
   *  recognised code. Defaults to the table-export wording. */
  errorHeadline?: string;
  /** Warehouse destination route (`catalog.schema`) the synced datasets land in.
   *  When set, it replaces each job row's legacy project/files folder path.
   *  Absent for non-sync builds (e.g. table exports to an external DB). */
  warehousePath?: string | null;
}

const STATUS_COLORS: Record<string, string> = {
  queued: '#a7b6c2',
  waiting: '#2d72d2',
  running: '#2d72d2',
  succeeded: '#238551',
  failed: '#cd4246',
  cancelled: '#8a9ba8',
};

// Human titles for the structured error codes; anything else → "Export failed".
const CODE_TITLE: Record<string, string> = {
  fk_referenced: 'Foreign key conflict',
  no_primary_key: 'No primary key on the destination',
  not_null_violation: 'A required column is empty',
  unique_violation: 'Duplicate value',
  value_too_long: 'Value too long for the column',
  numeric_out_of_range: 'Number out of range for the column',
  type_mismatch: 'Column type mismatch',
  column_name_mismatch: 'Destination column not found',
  missing_columns: 'Missing column mappings',
  unsupported_type: 'Unsupported column type',
  table_not_found: 'Destination table not found',
  credential_missing: 'Source credential not found',
  connection_failed: 'Could not connect to the destination',
  config_invalid: 'Invalid export configuration',
  not_append: 'Non-append transaction',
  file_format: 'Unusable source data',
  unsupported_destination: 'Unsupported destination',
};

const CLAUDE = '#D97757';
const RED = '#cd4246';

// Claude logo (public/logos/claude.svg), inlined so it inherits the text color.
function ClaudeMark({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z" />
    </svg>
  );
}

const LEGEND = ['Queued', 'Waiting', 'Running', 'Succeeded', 'Failed', 'Cancelled'];
const JOB_COLS = 'minmax(0, 1.7fr) minmax(72px, 1fr) 96px 78px 110px 48px';

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// Bar fill per status — succeeded fills, running/failed partial, the rest empty.
function barWidth(status: string): string {
  if (status === 'succeeded') return '100%';
  if (status === 'running') return '60%';
  if (status === 'failed') return '45%';
  return '0%';
}

// Status chip: tinted dot + label, sized to its content. Tint is the status
// color at ~12% over the card.
function StatusPill({ status }: { status: string }) {
  const color = STATUS_COLORS[status] || '#8a9ba8';
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 6,
      padding: '3px 11px', borderRadius: 20, background: `${color}1f`,
      color, fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap',
    }}>
      <span style={{ width: 7, height: 7, borderRadius: '50%', background: color }} />
      {cap(status)}
    </span>
  );
}

// Card header row — title (+ optional count badge) on the left, anything on the right.
function CardHead({ title, badge, right }: { title: string; badge?: number; right?: React.ReactNode }) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
      padding: '13px 20px', borderBottom: '1px solid var(--ws-border-light)', flexWrap: 'wrap',
    }}>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 14, fontWeight: 600, color: 'var(--ws-text)' }}>
        {title}
        {badge != null && (
          <span style={{ fontSize: 11, fontWeight: 700, padding: '1px 7px', borderRadius: 8, background: 'var(--ws-bg-subtle)', color: 'var(--ws-text-secondary)' }}>{badge}</span>
        )}
      </span>
      {right}
    </div>
  );
}

export default function BuildView({ build, onRebuild, onOpenDataset, onExplain, errorHeadline = 'Export failed', warehousePath }: BuildViewProps) {
  const [explanation, setExplanation] = useState<string | null>(null);
  const [explaining, setExplaining] = useState(false);
  const [explainOpen, setExplainOpen] = useState(false);

  if (!build) {
    return (
      <div className={styles.buildEmpty}>
        <div className={styles.buildEmptyIcon}>
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1">
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <line x1="3" y1="9" x2="21" y2="9" />
            <line x1="9" y1="3" x2="9" y2="21" />
          </svg>
        </div>
        <h3>No hay builds</h3>
        <p>Crea un sync y ejecútalo para ver el progreso aquí.</p>
      </div>
    );
  }

  const failed = build.status === 'failed' && !!build.error?.message;
  const succeeded = build.datasets.filter(d => d.status === 'succeeded').length;

  const handleGenerate = async () => {
    if (!onExplain || explaining || !build.error) return;
    setExplaining(true);
    setExplanation(null);
    try {
      const out = await onExplain(build.error);
      setExplanation(out?.trim() || 'No explanation was generated.');
    } catch {
      setExplanation('Could not generate an explanation right now.');
    } finally {
      setExplaining(false);
    }
  };

  // Open the Claude panel (animates a space the size of the log) and start generating.
  const openExplain = () => { setExplainOpen(true); handleGenerate(); };
  const dismissExplain = () => { setExplainOpen(false); setExplanation(null); };

  return (
    <div style={{ maxWidth: 880, width: '100%', margin: '0 auto', padding: '28px 24px', display: 'flex', flexDirection: 'column', gap: 16 }}>

      {/* ── Build summary ── */}
      <div className={styles.wizCard} style={{ padding: 0, marginBottom: 0 }}>
        <CardHead
          title="Build"
          right={
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 12 }}>
              {onRebuild && (
                <button onClick={onRebuild} className={styles.wizNetworkBtn} style={{ fontSize: 12, padding: '5px 12px' }}>
                  Rebuild
                </button>
              )}
              <StatusPill status={build.status} />
            </span>
          }
        />
        <div style={{
          padding: '16px 20px',
          display: 'grid', gridTemplateColumns: '120px minmax(0, 1fr)',
          rowGap: 13, columnGap: 16, fontSize: 13, alignItems: 'center',
        }}>
          <span style={{ color: 'var(--ws-text-secondary)' }}>Duration</span>
          <span style={{ color: 'var(--ws-text)' }}>{build.duration || '—'}</span>

          <span style={{ color: 'var(--ws-text-secondary)' }}>Started</span>
          <span style={{ color: 'var(--ws-text)' }}>{build.startedAt}</span>

          <span style={{ color: 'var(--ws-text-secondary)' }}>Ended</span>
          <span style={{ color: 'var(--ws-text)' }}>{build.endedAt || '—'}</span>

          <span style={{ color: 'var(--ws-text-secondary)' }}>Progress</span>
          <span style={{ color: 'var(--ws-text)' }}>{succeeded} of {build.datasets.length} job{build.datasets.length !== 1 ? 's' : ''} succeeded</span>

          <span style={{ color: 'var(--ws-text-secondary)' }}>Build ID</span>
          <span style={{ display: 'inline-flex', minWidth: 0 }}>
            <span style={{
              fontFamily: 'var(--font-mono, monospace)', fontSize: 12, color: 'var(--ws-text)',
              padding: '3px 9px', borderRadius: 3, border: '1px solid var(--ws-border)', background: 'var(--ws-bg-subtle)',
              overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%',
            }}>{build.id}</span>
          </span>
        </div>
      </div>

      {/* ── Jobs ── */}
      <div className={styles.wizCard} style={{ padding: 0, marginBottom: 0 }}>
        <CardHead
          title="Jobs"
          badge={build.datasets.length}
          right={
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
              {LEGEND.map(s => (
                <span key={s} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5, color: 'var(--ws-text-secondary)' }}>
                  <span style={{ width: 7, height: 7, borderRadius: '50%', background: STATUS_COLORS[s.toLowerCase()] }} />
                  {s}
                </span>
              ))}
            </div>
          }
        />

        {/* Table head */}
        <div style={{
          display: 'grid', gridTemplateColumns: JOB_COLS, gap: 14,
          padding: '9px 20px', fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em',
          color: 'var(--ws-text-secondary)', background: 'var(--ws-bg-subtle)', borderBottom: '1px solid var(--ws-border-light)',
        }}>
          <span>Dataset</span>
          <span>Progress</span>
          <span>Started</span>
          <span>Duration</span>
          <span>Status</span>
          <span />
        </div>

        {/* Table body */}
        {build.datasets.map((ds, i) => (
          <div key={ds.id} style={{
            display: 'grid', gridTemplateColumns: JOB_COLS, gap: 14,
            padding: '11px 20px', alignItems: 'center', fontSize: 13, color: 'var(--ws-text)',
            borderBottom: i === build.datasets.length - 1 ? 'none' : '1px solid var(--ws-border)',
          }}>
            {/* Dataset name + Warehouse location (falls back to the job's own path) */}
            {(() => {
              const rowPath = warehousePath || ds.path;
              return (
                <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
                  <span style={{ fontWeight: 500, color: '#2d72d2', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ds.name}</span>
                  {rowPath && (
                    <span style={{ fontSize: 11, color: 'var(--ws-text-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontFamily: warehousePath ? "'Source Code Pro', 'SF Mono', Menlo, Consolas, monospace" : undefined }} title={rowPath}>{rowPath}</span>
                  )}
                </div>
              );
            })()}

            {/* Progress bar */}
            <div style={{ height: 6, borderRadius: 3, background: 'var(--ws-border)', overflow: 'hidden' }}>
              <div style={{ height: '100%', borderRadius: 3, background: STATUS_COLORS[ds.status] || '#8a9ba8', width: barWidth(ds.status), transition: 'width 1s ease' }} />
            </div>

            {/* Started */}
            <span style={{ color: 'var(--ws-text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={build.startedAt}>{build.startedAt}</span>

            {/* Duration */}
            <span style={{ color: 'var(--ws-text-secondary)' }}>{build.duration || '—'}</span>

            {/* Status */}
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span className={styles.buildStatusDot} style={{ background: STATUS_COLORS[ds.status] }} />
              {cap(ds.status)}
            </span>

            {/* Actions */}
            <span style={{ display: 'inline-flex', justifyContent: 'flex-end' }}>
              {ds.status === 'succeeded' && onOpenDataset && (
                <button className={styles.buildOpenBtn} title="Open dataset" onClick={() => onOpenDataset(ds.name)}>
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M3 8h10M9 4l4 4-4 4" />
                  </svg>
                </button>
              )}
            </span>
          </div>
        ))}
      </div>

      {/* ── Logs — only on a failed run, at the bottom where logs belong ── */}
      {failed && (
        <div className={styles.wizCard} style={{ padding: 0, marginBottom: 0 }}>
          <CardHead
            title="Logs"
            right={onExplain && !explainOpen && (
              <button
                onClick={openExplain}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 6,
                  border: `1px solid ${CLAUDE}55`, borderRadius: 6, padding: '5px 12px',
                  fontSize: 12.5, fontWeight: 600, fontFamily: 'inherit',
                  color: CLAUDE, background: `${CLAUDE}0f`, cursor: 'pointer',
                }}
              >
                <span style={{ display: 'inline-flex' }}><ClaudeMark size={14} /></span>
                Explain with Claude
              </button>
            )}
          />

          <div style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 14 }}>
            {/* Error headline + raw message in a log block */}
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                <span style={{ display: 'inline-flex', flexShrink: 0 }}>{renderIconByName('error', 16, RED)}</span>
                <span style={{ fontSize: 13.5, fontWeight: 600, color: RED }}>
                  {(build.error?.code && CODE_TITLE[build.error.code]) || errorHeadline}
                </span>
              </div>
              <div style={{
                fontFamily: 'var(--font-mono, monospace)', fontSize: 12.5, lineHeight: 1.6,
                color: 'var(--ws-text)', whiteSpace: 'pre-wrap', wordBreak: 'break-word',
                background: 'var(--ws-bg-subtle)', border: '1px solid var(--ws-border-light)', borderRadius: 6,
                padding: '12px 14px',
              }}>
                {build.error?.message}
              </div>
            </div>

            {/* Claude explain — opens a space the size of the log, skeleton → text */}
            {onExplain && explainOpen && (
              <div className={styles.claudeReveal} style={{ border: `1px solid ${CLAUDE}33`, borderRadius: 8, overflow: 'hidden' }}>
                <div style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10,
                  padding: '10px 14px', background: `${CLAUDE}0f`, borderBottom: `1px solid ${CLAUDE}1f`,
                }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600, color: 'var(--ws-text)' }}>
                    <span style={{ display: 'inline-flex', color: CLAUDE }}><ClaudeMark size={15} /></span>
                    Explain logs with Claude
                  </span>
                  <button
                    title="What can the AI assistant access?"
                    style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: 'none', background: 'none', padding: 2, cursor: 'pointer', color: 'var(--ws-text-tertiary)' }}
                  >
                    {renderIconByName('help', 15, 'currentColor')}
                  </button>
                </div>

                <div style={{ padding: '14px' }}>
                  {explaining ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      <div className={styles.claudeSkelBar} style={{ width: '58%' }} />
                      <div className={styles.claudeSkelBar} style={{ width: '96%' }} />
                      <div className={styles.claudeSkelBar} style={{ width: '74%' }} />
                    </div>
                  ) : (
                    <div style={{ fontSize: 13, color: 'var(--ws-text)', lineHeight: 1.6, whiteSpace: 'pre-wrap', maxHeight: 260, overflowY: 'auto' }}>
                      {explanation}
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '9px 14px', borderTop: '1px solid var(--ws-border-light)' }}>
                  <button
                    onClick={dismissExplain}
                    style={{ border: 'none', background: 'none', padding: 0, fontFamily: 'inherit', fontSize: 12.5, fontWeight: 500, color: '#2d72d2', cursor: 'pointer' }}
                  >
                    Dismiss
                  </button>
                  {!explaining && explanation && (
                    <button
                      onClick={handleGenerate}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 5, border: 'none', background: 'none', padding: 0, fontFamily: 'inherit', fontSize: 12.5, fontWeight: 600, color: CLAUDE, cursor: 'pointer' }}
                    >
                      <span style={{ display: 'inline-flex' }}>{renderIconByName('refresh', 12, 'currentColor')}</span>
                      Regenerate
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
