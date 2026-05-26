'use client';

// components/workspace/tabs/studio/mlclassic/overview/RunResultsPanel.tsx
//
// Foundry-parity Overview content: six cards that materialise once a
// training run has produced a result. Each card derives its data
// from RunDetailResponse via pure helpers in
// `lib/ml/ui/overview-derivations`; this file is JSX + layout only.
//
// Display contract
// ----------------
//   1. Using this model    — Batch inference + Live inference CTAs
//   2. Model API           — Inputs / Outputs schema (snapshot-driven)
//   3. Created from        — Model Studio reference + input datasets
//   4. Version notes       — best_model + headline metric + duration
//   5. Files               — model.bin, metrics.json, leaderboard.json, …
//   6. Inference config    — adapter module / class / image / version
//
// Phase 4.6 will overlay a live phase indicator (claim → download →
// fit → eval → done) on the panel header. For now we render the
// frozen post-terminal state; the parent decides whether to mount
// us at all (only when run.status is non-empty and selected).

import React from 'react';
import { useRunDetail } from '@/lib/ml/runs/use-run-detail';
import {
  findMetricSpec,
  formatMetric,
} from '@/lib/ml/ui/purpose-catalogs';
import {
  deriveBestModel,
  deriveCreatedFrom,
  deriveEngineIdentity,
  deriveHeadlineMetric,
  deriveInferenceConfig,
  deriveModelApi,
  deriveModelFiles,
  formatFileSize,
  type FileEntry,
  type ModelApi,
} from '@/lib/ml/ui/overview-derivations';
import type { RunDetailResponse } from '@/lib/ml/runs/types-detail';
import PhaseTimeline from './PhaseTimeline';
import s from '../mlModelWizard.module.css';

// ─────────────────────────────────────────────────────────────────
// Inline layout primitives — kept here to avoid bloating the CSS
// module for Phase 4.3. Phase 4.5 polish will move these to s.* if
// the layouts stay stable across the rebuild.
// ─────────────────────────────────────────────────────────────────

const stylePanel: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 16,
  marginTop: 20,
};

const stylePairGrid: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '1fr 1fr',
  gap: 12,
};

const styleCardBody: React.CSSProperties = {
  padding: '16px 20px',
};

const styleSchemaList: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
};

const styleSchemaRow: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '1fr auto auto',
  gap: 12,
  alignItems: 'center',
  padding: '6px 0',
  borderBottom: '1px solid rgba(127, 127, 127, 0.08)',
  fontSize: 13,
};

const styleTag: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  fontSize: 11,
  fontWeight: 500,
  padding: '2px 8px',
  borderRadius: 4,
  background: 'rgba(127, 127, 127, 0.10)',
  color: '#5c7080',
  letterSpacing: 0.2,
};

const styleRequired: React.CSSProperties = {
  ...styleTag,
  background: 'rgba(45, 114, 210, 0.10)',
  color: '#2d72d2',
};

const styleHeadlineMetric: React.CSSProperties = {
  display: 'flex',
  alignItems: 'baseline',
  gap: 8,
  flexWrap: 'wrap',
};

// ─────────────────────────────────────────────────────────────────
// Reusable card shell — same look as overviewRunsSection
// ─────────────────────────────────────────────────────────────────

function Card({
  title, action, children, hint,
}: {
  title: string;
  action?: React.ReactNode;
  hint?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className={s.overviewRunsSection}>
      <div className={s.overviewRunsHeader}>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <h3 className={s.overviewRunsTitle}>{title}</h3>
          {hint && (
            <span style={{ fontSize: 12, color: '#8a9ba8', marginTop: 2 }}>{hint}</span>
          )}
        </div>
        {action}
      </div>
      <div style={styleCardBody}>{children}</div>
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────
// 1. Using this model — 2 CTAs (Batch + Live inference)
// ─────────────────────────────────────────────────────────────────

function UsingThisModelCard() {
  return (
    <Card title="Using this model">
      <div style={stylePairGrid}>
        <UsageCta
          icon={
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#5c7080" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 7h18M3 12h18M3 17h18" />
            </svg>
          }
          title="Batch inference"
          description="Run inference on the entire dataset. Select input data and output destination to process all rows in a single operation."
        />
        <UsageCta
          icon={
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#5c7080" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 12h4l3-9 4 18 3-9h4" />
            </svg>
          }
          title="Live inference"
          description="Deploy as an HTTP endpoint for real-time predictions in production applications."
        />
      </div>
    </Card>
  );
}

function UsageCta({
  icon, title, description,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
}) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: 12,
        padding: '16px 18px',
        border: '1px solid rgba(127, 127, 127, 0.18)',
        borderRadius: 6,
        cursor: 'default',
      }}
    >
      <div style={{ flexShrink: 0, marginTop: 2 }}>{icon}</div>
      <div>
        <div style={{ fontWeight: 600, fontSize: 13.5, color: '#1c2127', marginBottom: 4 }}>{title}</div>
        <div style={{ fontSize: 12, color: '#5c7080', lineHeight: 1.5 }}>{description}</div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// 2. Model API — Inputs / Outputs schema cards
// ─────────────────────────────────────────────────────────────────

function ModelApiCard({ detail }: { detail: RunDetailResponse }) {
  const api = deriveModelApi(detail);
  if (!api) {
    return (
      <Card title="Model API">
        <div style={{ color: '#8a9ba8', fontSize: 13 }}>
          Schema not available yet. Snapshot materialization is pending.
        </div>
      </Card>
    );
  }
  return (
    <Card title="Model API">
      <div style={stylePairGrid}>
        <SchemaColumn label={`Inputs (${api.inputs.length})`} columns={api.inputs} kindHint="Dataset" />
        <SchemaColumn label={`Outputs (${api.outputs.length})`} columns={api.outputs} kindHint="Dataset" />
      </div>
    </Card>
  );
}

function SchemaColumn({
  label, columns, kindHint,
}: {
  label: string;
  columns: ModelApi['inputs'];
  kindHint: string;
}) {
  return (
    <div>
      <div style={{ fontWeight: 600, fontSize: 13, color: '#1c2127', marginBottom: 8 }}>
        {label} <span style={{ color: '#8a9ba8', fontWeight: 400, marginLeft: 6 }}>{kindHint}</span>
      </div>
      <div style={styleSchemaList}>
        {columns.length === 0 ? (
          <div style={{ color: '#8a9ba8', fontSize: 12, fontStyle: 'italic' }}>(no columns)</div>
        ) : columns.map((c) => (
          <div key={c.name} style={styleSchemaRow}>
            <span style={{ color: '#1c2127' }}>{c.name}</span>
            <span style={styleTag}>{c.type}</span>
            <span style={styleRequired}>{c.nullable ? 'Optional' : 'Required'}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// 3. Created from — Model Studio reference + input datasets
// ─────────────────────────────────────────────────────────────────

function CreatedFromCard({ detail }: { detail: RunDetailResponse }) {
  const info = deriveCreatedFrom(detail);
  return (
    <Card title="Created from">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#8B5CF6" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" />
          </svg>
          <span style={{ fontSize: 13, color: '#1c2127', fontWeight: 500 }}>
            {info.source.label}
          </span>
        </div>
        <div>
          <div style={{ fontSize: 12, color: '#5c7080', marginBottom: 6 }}>
            Input datasets ({info.inputDatasets.length})
          </div>
          {info.inputDatasets.length === 0 ? (
            <div style={{ fontSize: 12, color: '#8a9ba8', fontStyle: 'italic' }}>
              No datasets attached
            </div>
          ) : info.inputDatasets.map((d) => (
            <div key={d.datasetId} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="#5c7080" strokeWidth="1.4">
                <path d="M2 4h12v3H2zM2 9h12v3H2z" />
              </svg>
              <span style={{ color: '#1c2127', fontFamily: 'ui-monospace, monospace', fontSize: 12 }}>
                {d.datasetId} · v{d.snapshotVersion}
              </span>
            </div>
          ))}
        </div>
      </div>
    </Card>
  );
}

// ─────────────────────────────────────────────────────────────────
// 4. Version notes — best_model + headline metric + duration
// ─────────────────────────────────────────────────────────────────

function VersionNotesCard({ detail }: { detail: RunDetailResponse }) {
  const purpose = detail.run.purpose;
  const bestModel = deriveBestModel(detail);
  const headline = purpose ? deriveHeadlineMetric(detail, purpose) : null;
  const durationMs = detail.run.duration_ms;
  const status = detail.run.status;

  return (
    <Card title="Version notes" hint={status === 'succeeded' ? null : `Status: ${status}`}>
      <div style={styleHeadlineMetric}>
        <NoteSegment label="Best model" value={bestModel ?? '—'} mono />
        {headline && (
          <>
            <Divider />
            <NoteSegment
              label={`${headline.spec.label} (${headline.scope})`}
              value={formatMetric(headline.spec, headline.value)}
              mono
            />
          </>
        )}
        {durationMs != null && (
          <>
            <Divider />
            <NoteSegment
              label="Duration"
              value={formatMetric({ format: 'time_ms' }, durationMs)}
              mono
            />
          </>
        )}
      </div>
      {bestModel == null && status === 'succeeded' && (
        <div style={{ marginTop: 12, fontSize: 12, color: '#8a9ba8' }}>
          Open the Experiments tab to inspect the full leaderboard.
        </div>
      )}
    </Card>
  );
}

function NoteSegment({
  label, value, mono,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <span>
      <span style={{ color: '#5c7080', fontSize: 12, marginRight: 6 }}>{label}:</span>
      <span style={{ color: '#1c2127', fontWeight: 500, fontSize: 13, fontFamily: mono ? 'ui-monospace, monospace' : undefined }}>
        {value}
      </span>
    </span>
  );
}

function Divider() {
  return <span style={{ color: '#cbd1d6' }}>|</span>;
}

// ─────────────────────────────────────────────────────────────────
// 5. Files — table of named artifacts
// ─────────────────────────────────────────────────────────────────

function ModelFilesCard({ detail }: { detail: RunDetailResponse }) {
  const files = deriveModelFiles(detail);
  return (
    <Card title="Files">
      {files.length === 0 ? (
        <div style={{ color: '#8a9ba8', fontSize: 13 }}>
          No artifacts uploaded yet. They'll appear here once the training run completes.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', padding: '8px 0', fontSize: 11, fontWeight: 600, letterSpacing: 0.4, color: '#8a9ba8', borderBottom: '1px solid rgba(127, 127, 127, 0.12)' }}>
            <span>FILE PATH</span>
            <span>SIZE</span>
          </div>
          {files.map((f) => <FileRow key={f.uri} file={f} />)}
        </div>
      )}
    </Card>
  );
}

function FileRow({ file }: { file: FileEntry }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', padding: '10px 0', fontSize: 13, borderBottom: '1px solid rgba(127, 127, 127, 0.06)', alignItems: 'center' }}>
      <span style={{ color: '#1c2127', fontFamily: 'ui-monospace, monospace', fontSize: 12.5 }}>
        {file.name}
      </span>
      <span style={{ color: '#5c7080' }}>{formatFileSize(file.sizeBytes)}</span>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// 6. Inference configuration
// ─────────────────────────────────────────────────────────────────

function InferenceConfigCard({ detail }: { detail: RunDetailResponse }) {
  const cfg = deriveInferenceConfig(detail);
  const engine = deriveEngineIdentity(detail);
  return (
    <Card title="Inference configuration">
      <div className={s.overviewKvList}>
        <KvRow label="Adapter module" value={cfg.adapterModule} mono />
        <KvRow label="Adapter class" value={cfg.adapterClass} mono />
        <KvRow label="Container image" value={cfg.containerImage} mono />
        <KvRow label="Adapter version" value={cfg.adapterVersion} mono />
        <KvRow label="Engine" value={engine.engine} mono />
        <KvRow label="Contract version" value={`v${engine.configVersion}`} mono />
      </div>
    </Card>
  );
}

function KvRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className={s.overviewKvRow}>
      <span className={s.overviewKvLabel}>{label}</span>
      <span
        className={s.overviewKvValue}
        style={mono ? { fontFamily: 'ui-monospace, monospace', fontSize: 12.5 } : undefined}
      >
        {value}
      </span>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// Loading + error fallbacks
// ─────────────────────────────────────────────────────────────────

function RunResultsPlaceholder() {
  return (
    <div style={stylePanel}>
      <section className={s.overviewRunsSection}>
        <div className={s.overviewRunsHeader}>
          <h3 className={s.overviewRunsTitle}>Loading run details…</h3>
        </div>
        <div style={{ ...styleCardBody, color: '#8a9ba8', fontSize: 13 }}>
          Fetching metrics, artifacts, and schema for the selected run.
        </div>
      </section>
    </div>
  );
}

function RunResultsError({ message }: { message?: string }) {
  return (
    <div style={stylePanel}>
      <section className={s.overviewRunsSection}>
        <div className={s.overviewRunsHeader}>
          <h3 className={s.overviewRunsTitle}>Run details unavailable</h3>
        </div>
        <div style={{ ...styleCardBody, color: '#d33', fontSize: 13 }}>
          {message ?? 'Could not load the run from the server.'}
        </div>
      </section>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// Public component
// ─────────────────────────────────────────────────────────────────

interface RunResultsPanelProps {
  /** The server-side `ml_training_runs.id`. Empty → render nothing. */
  runId: string;
}

export default function RunResultsPanel({ runId }: RunResultsPanelProps) {
  const { data, isLoading, isError, error } = useRunDetail(runId);

  if (!runId) return null;
  if (isLoading && !data) return <RunResultsPlaceholder />;
  if (isError) return <RunResultsError message={error?.message} />;
  if (!data) return null;

  // The PhaseTimeline mounts an SSE EventSource against
  // /api/ml/runs/:id/events while the run is non-terminal, then
  // unmounts itself on success. Passing `knownTerminal` from the
  // polling-driven detail hook prevents us from opening a stream
  // we'd immediately close.
  const knownTerminal =
    data.run.status === 'succeeded'
    || data.run.status === 'failed'
    || data.run.status === 'cancelled';

  return (
    <div style={stylePanel}>
      <PhaseTimeline runId={runId} knownTerminal={knownTerminal} />
      <UsingThisModelCard />
      <ModelApiCard detail={data} />
      <CreatedFromCard detail={data} />
      <VersionNotesCard detail={data} />
      <ModelFilesCard detail={data} />
      <InferenceConfigCard detail={data} />
    </div>
  );
}
