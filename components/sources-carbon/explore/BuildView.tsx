// components/sources-carbon/explore/BuildView.tsx
// Carbon version of components/sources/explore/BuildView.tsx — same contract
// and business logic (build summary, per-job progress, error log + Claude
// explain). Rebuilt with Carbon:
//   · Cards               → Tile
//   · Status pills         → Tag
//   · Per-job progress bar  → ProgressBar (was a hand-styled fill div)
//   · Raw error log         → CodeSnippet (type="multi", copy button for free)
//   · Explain-loading shimmer → SkeletonText (was custom "claudeSkelBar" divs)
//   · Open dataset / help / regenerate → IconButton / ghost Button
// The Claude-branded "Explain with Claude" accent keeps its Anthropic orange
// (#D97757) — that's a brand color, not a Carbon token, same treatment the
// rest of the app gives it elsewhere.

'use client';

import { useState } from 'react';
import {
  Tile, Tag, Button, IconButton, ProgressBar, CodeSnippet, SkeletonText,
} from '@carbon/react';
import { ArrowRight, Renew, Help, ErrorFilled, DataTable as DataTableIcon } from '@carbon/icons-react';
import type { SyncItem } from '@/components/sources-carbon/explore/EditSyncsTab';
import styles from './buildView.module.css';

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

const STATUS_TAG_TYPE: Record<string, 'cool-gray' | 'blue' | 'green' | 'red' | 'gray'> = {
  queued: 'cool-gray',
  waiting: 'blue',
  running: 'blue',
  succeeded: 'green',
  failed: 'red',
  cancelled: 'gray',
};

const STATUS_DOT_COLOR: Record<string, string> = {
  queued: 'var(--cds-text-placeholder)',
  waiting: 'var(--cds-support-info)',
  running: 'var(--cds-support-info)',
  succeeded: 'var(--cds-support-success)',
  failed: 'var(--cds-support-error)',
  cancelled: 'var(--cds-text-placeholder)',
};

// Human titles for the structured error codes; anything else → the caller's headline.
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

// Claude logo (public/logos/claude.svg), inlined so it inherits the text color.
function ClaudeMark({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z" />
    </svg>
  );
}

const LEGEND: { label: string; status: string }[] = [
  { label: 'Queued', status: 'queued' },
  { label: 'Waiting', status: 'waiting' },
  { label: 'Running', status: 'running' },
  { label: 'Succeeded', status: 'succeeded' },
  { label: 'Failed', status: 'failed' },
  { label: 'Cancelled', status: 'cancelled' },
];

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// Progress-bar value per status — succeeded fills, running/failed partial, the rest empty.
function progressValue(status: string): number {
  if (status === 'succeeded') return 100;
  if (status === 'running') return 60;
  if (status === 'failed') return 45;
  return 0;
}

function progressBarStatus(status: string): 'active' | 'finished' | 'error' {
  if (status === 'succeeded') return 'finished';
  if (status === 'failed') return 'error';
  return 'active';
}

function CardHead({ title, badge, right }: { title: string; badge?: number; right?: React.ReactNode }) {
  return (
    <div className={styles.cardHead}>
      <span className={styles.cardHeadTitle}>
        {title}
        {badge != null && <span className={styles.cardHeadBadge}>{badge}</span>}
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
      <Tile className={styles.emptyState}>
        <span className={styles.emptyStateIcon}><DataTableIcon size={40} /></span>
        <h3 className={styles.emptyStateTitle}>No hay builds</h3>
        <p className={styles.emptyStateDesc}>Crea un sync y ejecútalo para ver el progreso aquí.</p>
      </Tile>
    );
  }

  const failed = build.status === 'failed' && !!build.error?.message;
  const succeeded = build.datasets.filter((d) => d.status === 'succeeded').length;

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

  const openExplain = () => { setExplainOpen(true); handleGenerate(); };
  const dismissExplain = () => { setExplainOpen(false); setExplanation(null); };

  return (
    <div className={styles.wrap}>

      {/* ── Build summary ── */}
      <Tile className={styles.card}>
        <CardHead
          title="Build"
          right={
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 12 }}>
              {onRebuild && <Button kind="ghost" size="sm" onClick={onRebuild}>Rebuild</Button>}
              <Tag type={STATUS_TAG_TYPE[build.status] || 'gray'} size="sm">{cap(build.status)}</Tag>
            </span>
          }
        />
        <div className={styles.summaryGrid}>
          <span className={styles.summaryLabel}>Duration</span>
          <span className={styles.summaryValue}>{build.duration || '—'}</span>

          <span className={styles.summaryLabel}>Started</span>
          <span className={styles.summaryValue}>{build.startedAt}</span>

          <span className={styles.summaryLabel}>Ended</span>
          <span className={styles.summaryValue}>{build.endedAt || '—'}</span>

          <span className={styles.summaryLabel}>Progress</span>
          <span className={styles.summaryValue}>{succeeded} of {build.datasets.length} job{build.datasets.length !== 1 ? 's' : ''} succeeded</span>

          <span className={styles.summaryLabel}>Build ID</span>
          <span className={styles.buildIdTag} title={build.id}>{build.id}</span>
        </div>
      </Tile>

      {/* ── Jobs ── */}
      <Tile className={styles.card}>
        <CardHead
          title="Jobs"
          badge={build.datasets.length}
          right={
            <div className={styles.legend}>
              {LEGEND.map((l) => (
                <span key={l.status} className={styles.legendItem}>
                  <span className={styles.legendDot} style={{ background: STATUS_DOT_COLOR[l.status] }} />
                  {l.label}
                </span>
              ))}
            </div>
          }
        />

        <div className={`${styles.jobRow} ${styles.jobRowHead}`}>
          <span>Dataset</span>
          <span>Progress</span>
          <span>Started</span>
          <span>Duration</span>
          <span>Status</span>
          <span />
        </div>

        {build.datasets.map((ds) => {
          const rowPath = warehousePath || ds.path;
          return (
            <div key={ds.id} className={styles.jobRow}>
              <div className={styles.datasetCell}>
                <span className={styles.datasetName}>{ds.name}</span>
                {rowPath && (
                  <span className={`${styles.datasetPath} ${warehousePath ? styles.datasetPathRoute : ''}`} title={rowPath}>{rowPath}</span>
                )}
              </div>

              <ProgressBar
                label={`${cap(ds.status)} progress`}
                hideLabel
                size="small"
                value={progressValue(ds.status)}
                max={100}
                status={progressBarStatus(ds.status)}
              />

              <span className={styles.summaryLabel} title={build.startedAt} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{build.startedAt}</span>

              <span className={styles.summaryLabel}>{build.duration || '—'}</span>

              <span className={styles.statusCell}>
                <span className={styles.statusDot} style={{ background: STATUS_DOT_COLOR[ds.status] }} />
                {cap(ds.status)}
              </span>

              <span className={styles.actionsCell}>
                {ds.status === 'succeeded' && onOpenDataset && (
                  <IconButton kind="ghost" size="sm" label="Open dataset" onClick={() => onOpenDataset(ds.name)}>
                    <ArrowRight size={16} />
                  </IconButton>
                )}
              </span>
            </div>
          );
        })}
      </Tile>

      {/* ── Logs — only on a failed run, at the bottom where logs belong ── */}
      {failed && (
        <Tile className={styles.card}>
          <CardHead
            title="Logs"
            right={onExplain && !explainOpen && (
              <button className={styles.claudeBtn} onClick={openExplain}>
                <span style={{ display: 'inline-flex' }}><ClaudeMark size={14} /></span>
                Explain with Claude
              </button>
            )}
          />

          <div className={styles.logsBody}>
            <div>
              <div className={styles.errorHeadRow}>
                <ErrorFilled size={16} style={{ fill: 'var(--cds-support-error)', flexShrink: 0 }} />
                <span className={styles.errorHeadline}>
                  {(build.error?.code && CODE_TITLE[build.error.code]) || errorHeadline}
                </span>
              </div>
              <CodeSnippet type="multi" hideCopyButton={false}>
                {build.error?.message || ''}
              </CodeSnippet>
            </div>

            {/* Claude explain — opens a space the size of the log, skeleton → text */}
            {onExplain && explainOpen && (
              <div className={styles.claudePanel}>
                <div className={styles.claudePanelHead}>
                  <span className={styles.claudePanelTitle}>
                    <span style={{ display: 'inline-flex', color: '#d97757' }}><ClaudeMark size={15} /></span>
                    Explain logs with Claude
                  </span>
                  <IconButton kind="ghost" size="sm" label="What can the AI assistant access?">
                    <Help size={16} />
                  </IconButton>
                </div>

                <div className={styles.claudePanelBody}>
                  {explaining ? (
                    <SkeletonText paragraph lineCount={3} width="90%" />
                  ) : (
                    <div className={styles.claudePanelText}>{explanation}</div>
                  )}
                </div>

                <div className={styles.claudePanelFooter}>
                  <button className={styles.claudeLinkBtn} onClick={dismissExplain}>Dismiss</button>
                  {!explaining && explanation && (
                    <button className={styles.claudeRegenBtn} onClick={handleGenerate}>
                      <Renew size={12} />
                      Regenerate
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </Tile>
      )}
    </div>
  );
}
