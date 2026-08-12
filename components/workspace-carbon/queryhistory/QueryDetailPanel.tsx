// components/workspace-carbon/queryhistory/QueryDetailPanel.tsx
// Panel lateral de detalle de una query — se abre al hacer click en una fila
// de QueryHistoryView. Combina el panel de detalle de Databricks (duracion
// wall-clock, IO, files & partitions, spilling) con nuestro propio dominio
// (motor, pestaña del SQL Editor en vez de notebook/cell). Las metricas de
// detalle (bytes/filas/tareas) no vienen de ningun backend todavia — se
// DERIVAN de forma determinista a partir de la propia fila (ver
// shared.ts#rngFor), asi que reabrir el panel de la misma query siempre
// muestra los mismos numeros sin necesidad de persistir nada.
'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, IconButton, OverflowMenu, OverflowMenuItem } from '@carbon/react';
import {
  Close, Copy, Checkmark, ChevronDown, ChevronUp, DataBase, Document,
} from '@carbon/icons-react';
import {
  type QueryHistoryEntry,
  STATUS_META,
  ENGINE_LABEL,
  formatAbsolute,
  formatDuration,
  formatDurationLong,
  formatBytes,
  numberFormatter,
  rngFor,
  fakeQueryId,
} from './shared';
import styles from './querydetailpanel.module.css';

interface QueryDetailPanelProps {
  entry: QueryHistoryEntry | null;
  onClose: () => void;
}

function deriveMetrics(e: QueryHistoryEntry) {
  const rand = rngFor(e.id);
  const finished = e.status !== 'running';

  const rowsReturned = e.rows ?? 0;
  const rowsRead = finished ? Math.round(rowsReturned + rowsReturned * rand() * 0.6 + (rowsReturned === 0 ? rand() * 200 : 0)) : 0;
  const avgRowBytes = 140 + rand() * 260;
  const bytesRead = Math.round(rowsRead * avgRowBytes);
  const bytesReadFromCachePct = finished ? Math.round(rand() * 35) : 0;
  const bytesPruned = Math.round(bytesRead * rand() * 0.4);
  const filesRead = finished ? 1 + Math.floor(rand() * 6) : 0;
  const filesPruned = Math.floor(rand() * 3);
  const partitionsRead = Math.floor(rand() * 4);

  const isWrite = e.statementType === 'insert' || e.statementType === 'update' || e.statementType === 'delete' || /\bMERGE\b/i.test(e.query);
  const rowsWritten = isWrite && e.status === 'success' ? Math.max(1, Math.round(rowsReturned || rand() * 300)) : 0;
  const bytesWritten = rowsWritten > 0 ? Math.round(rowsWritten * avgRowBytes) : 0;
  const bytesSpilled = finished && rand() < 0.12 ? Math.round(rand() * 3_000_000) : 0;

  const tasksTotalTimeMs = finished ? Math.round(e.durationMs * (1.4 + rand() * 2.2)) : 0;
  const tasksTimeInEnginePct = finished ? 35 + Math.round(rand() * 55) : 0;
  const resultFetchMs = finished ? Math.round(e.durationMs * (0.04 + rand() * 0.12)) : 0;
  const planningMs = finished ? Math.max(2, Math.round(e.durationMs * (0.03 + rand() * 0.05))) : 0;
  const executionMs = finished ? Math.max(0, e.durationMs - planningMs - resultFetchMs) : 0;

  return {
    queryId: fakeQueryId(e.id),
    rowsReturned, rowsRead, bytesRead, bytesReadFromCachePct, bytesPruned,
    filesRead, filesPruned, partitionsRead, rowsWritten, bytesWritten, bytesSpilled,
    tasksTotalTimeMs, tasksTimeInEnginePct, resultFetchMs, planningMs, executionMs,
  };
}

function Section({ title, children, last }: { title: string; children: ReactNode; last?: boolean }) {
  return (
    <div className={`${styles.section} ${last ? styles.sectionLast : ''}`}>
      <span className={styles.sectionTitle}>{title}</span>
      <dl className={styles.kvList}>{children}</dl>
    </div>
  );
}

function KV({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className={styles.kvRow}>
      <dt className={styles.kvLabel}>{label}</dt>
      <dd className={styles.kvValue}>{value}</dd>
    </div>
  );
}

function MetricCell({ label, value }: { label: string; value: string }) {
  return (
    <div className={styles.metricCell}>
      <span className={styles.metricLabel}>{label}</span>
      <span className={styles.metricValue}>{value}</span>
    </div>
  );
}

export default function QueryDetailPanel({ entry, onClose }: QueryDetailPanelProps) {
  const open = entry != null;
  const [displayEntry, setDisplayEntry] = useState<QueryHistoryEntry | null>(entry);
  const [showFullQuery, setShowFullQuery] = useState(false);
  const [copiedField, setCopiedField] = useState<'id' | 'sql' | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (entry) {
      setDisplayEntry(entry);
      setShowFullQuery(false);
    }
  }, [entry]);

  useEffect(() => {
    if (!open) return;
    const onKey = (ev: KeyboardEvent) => { if (ev.key === 'Escape') onClose(); };
    const onMouseDown = (ev: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(ev.target as Node)) onClose();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onMouseDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, [open, onClose]);

  const metrics = useMemo(() => (displayEntry ? deriveMetrics(displayEntry) : null), [displayEntry]);

  const copy = async (field: 'id' | 'sql', text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField((v) => (v === field ? null : v)), 1500);
    } catch { /* portapapeles bloqueado */ }
  };

  if (!displayEntry || !metrics) {
    return <div ref={panelRef} className={styles.panel} aria-hidden />;
  }

  const e = displayEntry;
  const meta = STATUS_META[e.status];
  const StatusIcon = meta.Icon;
  const engineLabel = ENGINE_LABEL[e.engine];
  const queryPreview = e.query.replace(/\s+/g, ' ').trim();
  const isLong = queryPreview.length > 88;
  const firstLine = isLong ? `${queryPreview.slice(0, 88)}…` : queryPreview;
  const endTime = e.status === 'running' ? null : new Date(new Date(e.startedAt).getTime() + e.durationMs).toISOString();

  return (
    <div ref={panelRef} className={`${styles.panel} ${open ? styles.panelOpen : ''}`} role="dialog" aria-label="Query details">
      <div className={styles.scroll}>
        <div className={styles.header}>
          <span className={styles.statusRow}>
            <StatusIcon size={18} style={{ fill: meta.colorVar }} className={e.status === 'running' ? styles.spin : undefined} />
            <span className={styles.statusLabel}>{meta.label}</span>
          </span>
          <div className={styles.headerActions}>
            <OverflowMenu size="sm" aria-label="More actions" flipped>
              <OverflowMenuItem itemText="Copy query ID" onClick={() => copy('id', metrics.queryId)} />
              <OverflowMenuItem itemText="Copy SQL" onClick={() => copy('sql', e.query)} />
              <OverflowMenuItem itemText="Open in editor" />
            </OverflowMenu>
            <IconButton kind="ghost" size="sm" label="Close" onClick={onClose} align="bottom">
              <Close size={16} />
            </IconButton>
          </div>
        </div>
        <p className={styles.subtitle}>{e.user.email} · {engineLabel}</p>

        {e.status === 'error' && e.errorMessage && (
          <div className={styles.errorBanner}>{e.errorMessage}</div>
        )}

        <div className={styles.idRow}>
          <span className={styles.idLabel}>ID</span>
          <span className={styles.idValue}>{metrics.queryId}</span>
          <IconButton kind="ghost" size="sm" label={copiedField === 'id' ? 'Copied' : 'Copy ID'} onClick={() => copy('id', metrics.queryId)}>
            {copiedField === 'id' ? <Checkmark size={14} /> : <Copy size={14} />}
          </IconButton>
        </div>

        <div className={styles.queryBox}>
          <pre className={styles.queryBoxText}>{showFullQuery ? e.query : firstLine}</pre>
          {isLong && (
            <button type="button" className={styles.queryBoxToggle} onClick={() => setShowFullQuery((v) => !v)}>
              {showFullQuery ? 'Hide query text' : 'See query text'}
              {showFullQuery ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
          )}
        </div>

        <div className={styles.section}>
          <span className={styles.sectionTitle}>Query wall-clock duration</span>
          <div className={styles.durationValue}>{e.status === 'running' ? 'Running…' : formatDurationLong(e.durationMs)}</div>

          {e.status === 'running' ? (
            <div className={styles.durationTrackIndeterminate}><div className={styles.durationFillIndeterminate} /></div>
          ) : (
            <>
              <div className={styles.durationStack}>
                <span className={styles.durationSegPlanning} style={{ width: `${Math.max(2, (metrics.planningMs / e.durationMs) * 100)}%` }} />
                <span className={styles.durationSegExec} style={{ width: `${Math.max(2, (metrics.executionMs / e.durationMs) * 100)}%` }} />
                <span className={styles.durationSegFetch} style={{ width: `${Math.max(2, (metrics.resultFetchMs / e.durationMs) * 100)}%` }} />
              </div>
              <div className={styles.durationLegend}>
                <span className={styles.durationLegendItem}><i className={styles.dotPlanning} />Planning {formatDuration(metrics.planningMs)}</span>
                <span className={styles.durationLegendItem}><i className={styles.dotExec} />Execution {formatDuration(metrics.executionMs)}</span>
                <span className={styles.durationLegendItem}><i className={styles.dotFetch} />Fetch {formatDuration(metrics.resultFetchMs)}</span>
              </div>
            </>
          )}

          <dl className={styles.kvList}>
            <KV label="Start time" value={formatAbsolute(e.startedAt)} />
            <KV label="End time" value={endTime ? formatAbsolute(endTime) : '–'} />
            <KV label="Result fetching by client" value={e.status === 'running' ? '–' : formatDuration(metrics.resultFetchMs)} />
          </dl>
        </div>

        <div className={styles.metricsGrid}>
          <MetricCell label="Bytes read" value={formatBytes(metrics.bytesRead)} />
          <MetricCell label="Bytes written" value={formatBytes(metrics.bytesWritten)} />
          <MetricCell label="Rows read" value={numberFormatter.format(metrics.rowsRead)} />
          <MetricCell label="Rows written" value={numberFormatter.format(metrics.rowsWritten)} />
          <MetricCell label="Files read" value={numberFormatter.format(metrics.filesRead)} />
          <MetricCell label="Partitions read" value={numberFormatter.format(metrics.partitionsRead)} />
        </div>

        <Button kind="tertiary" size="sm" className={styles.longestOpsBtn}>See longest operations for this query</Button>

        <Section title="Query source">
          <div className={styles.sourceRow}>
            <DataBase size={16} className={styles.sourceIcon} />
            <span>Warehouse · {engineLabel}</span>
          </div>
          <div className={styles.sourceRow}>
            <Document size={16} className={styles.sourceIcon} />
            <span className={styles.sourceQuery} title={queryPreview}>SQL Editor · {firstLine}</span>
          </div>
        </Section>

        <Section title="Aggregated task time">
          <KV label="Tasks total time" value={e.status === 'running' ? '–' : formatDuration(metrics.tasksTotalTimeMs)} />
          <KV label={`Tasks time in ${engineLabel}`} value={e.status === 'running' ? '–' : `${metrics.tasksTimeInEnginePct} %`} />
        </Section>

        <Section title="IO">
          <KV label="Rows returned" value={numberFormatter.format(metrics.rowsReturned)} />
          <KV label="Rows read" value={numberFormatter.format(metrics.rowsRead)} />
          <KV label="Bytes read" value={formatBytes(metrics.bytesRead)} />
          <KV label="Bytes pruned" value={formatBytes(metrics.bytesPruned)} />
          <KV label="Bytes read from cache" value={`${metrics.bytesReadFromCachePct} %`} />
          <KV label="Bytes written" value={formatBytes(metrics.bytesWritten)} />
          <KV label="Rows written" value={numberFormatter.format(metrics.rowsWritten)} />
        </Section>

        <Section title="Files & partitions">
          <KV label="Files read" value={numberFormatter.format(metrics.filesRead)} />
          <KV label="Files pruned" value={numberFormatter.format(metrics.filesPruned)} />
          <KV label="Partitions read" value={numberFormatter.format(metrics.partitionsRead)} />
        </Section>

        <Section title="Spilling" last>
          <KV label="Bytes spilled to disk" value={formatBytes(metrics.bytesSpilled)} />
        </Section>
      </div>

      <div className={styles.footer}>
        <Button kind="primary" size="md" className={styles.footerBtn}>See query profile</Button>
      </div>
    </div>
  );
}
