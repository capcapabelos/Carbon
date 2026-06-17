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
import { useQuery } from '@tanstack/react-query';
import wiz from '@/app/(app)/[slug]/integraciones/integrations.module.css';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import { renderPipelineIcon } from '@/lib/icons/pipeline';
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
import CreatePipelineDialog from './CreatePipelineDialog';
import PhaseTimeline from './PhaseTimeline';
import s from '../mlModelWizard.module.css';

// ─────────────────────────────────────────────────────────────────
// Inline layout primitives — kept here to avoid bloating the CSS
// module for Phase 4.3. Phase 4.5 polish will move these to s.* if
// the layouts stay stable across the rebuild.
// ─────────────────────────────────────────────────────────────────

// Wrapping container — sits inside `.detailMain` (flex centered with
// 48px padding). Visual contract:
//   - Horizontally centered as a 1040px column (parent's
//     justify-content + our max-width).
//   - align-self:stretch overrides parent's align-items:center so we
//     claim full vertical height instead of being vertically centered.
//   - overflow-y:auto + min-height:0 puts the scrollbar INSIDE this
//     wrapper rather than on the page — the surrounding chrome (top
//     tabs, sidebar) stays put while cards scroll.
const stylePanel: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 16,
  width: '100%',
  maxWidth: 1400,
  alignSelf: 'stretch',
  overflowY: 'auto',
  minHeight: 0,
};

const stylePairGrid: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '1fr 1fr',
  gap: 24,
};

// ── Foundry-style schema list ───────────────────────────────────
// Card chrome around the parent + child rows so the table reads as a
// single bordered group. Children are indented; the parent uses a
// chevron + Dataset type tag + Required pill.
const styleSchemaCard: React.CSSProperties = {
  border: '1px solid var(--ws-border-light)',
  borderRadius: 4,
  background: 'var(--ws-bg-elevated)',
  overflow: 'hidden',
};

const styleSchemaParentRow: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '20px 1fr auto auto',
  gap: 12,
  alignItems: 'center',
  padding: '10px 14px',
  borderBottom: '1px solid var(--ws-bg-subtle)',
  fontSize: 13,
  fontWeight: 500,
  color: 'var(--ws-text)',
};

const styleSchemaChildRow: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '20px 1fr auto auto',
  gap: 12,
  alignItems: 'center',
  padding: '8px 14px',
  borderBottom: '1px solid var(--ws-bg-subtle)',
  fontSize: 13,
  color: 'var(--ws-text)',
};

const styleSchemaTypeMuted: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  fontSize: 12.5,
  color: 'var(--ws-text-secondary)',
};

const styleSchemaBullet: React.CSSProperties = {
  width: 4,
  height: 4,
  borderRadius: '50%',
  background: 'var(--ws-text-tertiary)',
  display: 'inline-block',
};

const styleTag: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  fontSize: 11,
  fontWeight: 500,
  padding: '2px 8px',
  borderRadius: 4,
  background: 'var(--ws-border)',
  color: 'var(--ws-text-secondary)',
  letterSpacing: 0.2,
};

const styleRequired: React.CSSProperties = {
  ...styleTag,
  background: 'var(--ws-accent-primary-soft)',
  color: 'var(--ws-accent-primary)',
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
  // Visual contract: borrow the wizard's card chrome (wizCard +
  // wizCardHeaderRow + wizCardHeading) so every overview surface
  // shares the same border / padding / radius / dark-mode treatment.
  return (
    <section className={wiz.wizCard}>
      <div className={wiz.wizCardHeaderRow}>
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 }}>
          <h3 className={wiz.wizCardHeading}>{title}</h3>
          {hint && (
            <span style={{ fontSize: 12, color: 'var(--ws-text-tertiary)', marginTop: 2 }}>{hint}</span>
          )}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────
// 1. Using this model — 2 CTAs (Batch + Live inference)
// ─────────────────────────────────────────────────────────────────

type InferenceMode = 'batch' | 'live';

const BATCH_ICON = (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-secondary)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 7h18M3 12h18M3 17h18" />
  </svg>
);
const LIVE_ICON = (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-secondary)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 12h4l3-9 4 18 3-9h4" />
  </svg>
);

export interface UsingThisModelCardProps {
  /** Training run associated with this surface. Required for native
   *  models. Null for external versions — no run produced them, but
   *  the card still renders identical chrome and bootstraps the
   *  pipeline Model node with `runId: null`. */
  runId: string | null;
  /** ml_registered_models.id. Null when orphaned / pre-v2 (native) or
   *  not yet resolved (external connection flow); the Create-pipeline
   *  CTA falls back to a blank canvas. */
  modelId: string | null;
  /** Switches the parent's top-tab state to 'live-deployment'. The
   *  Live inference "Run query" CTA triggers this — nothing else does
   *  any HTTP request from this card. */
  onNavigateToLiveDeployment?: () => void;
}


export function UsingThisModelCard({
  runId, modelId, onNavigateToLiveDeployment,
}: UsingThisModelCardProps) {
  // Foundry-parity: one of the two inference modes is always selected,
  // and the expanded section below the grid swaps content (Pipeline
  // builder / Python transforms tabs for batch; Query live deployment
  // for live). Default to batch — the canonical "next action" after a
  // run finishes.
  const [mode, setMode] = React.useState<InferenceMode>('batch');

  return (
    <Card title="Using this model">
      <div style={stylePairGrid}>
        <UsageCta
          icon={BATCH_ICON}
          title="Batch inference"
          description="Run inference on the entire dataset. Select input data and output destination to process all rows in a single operation."
          selected={mode === 'batch'}
          onSelect={() => setMode('batch')}
        />
        <UsageCta
          icon={LIVE_ICON}
          title="Live inference"
          description="Deploy as an HTTP endpoint for real-time predictions in production applications."
          selected={mode === 'live'}
          onSelect={() => setMode('live')}
        />
      </div>

      <div style={{ marginTop: 16 }}>
        {mode === 'batch'
          ? <BatchInferencePanel runId={runId} modelId={modelId} />
          : <LiveInferenceQueryPanel onRunQuery={onNavigateToLiveDeployment} />}
      </div>
    </Card>
  );
}

function UsageCta({
  icon, title, description, selected, onSelect,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: 12,
        padding: '14px 16px',
        border: selected ? '2px solid var(--ws-accent-primary)' : '1px solid var(--ws-border-light)',
        // Inset 1px when not selected so total height matches the
        // selected card (2px border). Otherwise the row would shift
        // visually on toggle.
        margin: selected ? 0 : 1,
        borderRadius: 4,
        background: 'var(--ws-bg-elevated)',
        cursor: 'pointer',
        textAlign: 'left',
        fontFamily: 'inherit',
        transition: 'border-color 0.12s ease',
      }}
    >
      <div style={{ flexShrink: 0, marginTop: 2 }}>{icon}</div>
      <div>
        <div style={{ fontWeight: 600, fontSize: 13.5, color: 'var(--ws-text)', marginBottom: 4 }}>{title}</div>
        <div style={{ fontSize: 12, color: 'var(--ws-text-secondary)', lineHeight: 1.5 }}>{description}</div>
      </div>
    </button>
  );
}

// ── Batch inference expansion ───────────────────────────────────
type BatchSubtab = 'pipeline' | 'python';

interface BatchInferencePanelProps {
  /** Training run id when this surface anchors a native model. Null
   *  for external versions — the pipeline node still bootstraps from
   *  the model identity (modelId + modelName), the runId is just an
   *  optional lineage pointer the dialog tolerates. */
  runId: string | null;
  modelId: string | null;
}


function BatchInferencePanel({ runId, modelId }: BatchInferencePanelProps) {
  const [tab, setTab] = React.useState<BatchSubtab>('pipeline');
  const [createPipelineOpen, setCreatePipelineOpen] = React.useState(false);

  // Resolve the canonical model name so the bootstrap Model node can
  // address the artifact by slug (the same slug /api/ml/predict uses).
  // Falls back to a null bootstrap when the run was orphaned — the
  // dialog still opens, just without a pre-placed node.
  const modelDetailQuery = useQuery<{ model: { id: string; name: string } }>({
    queryKey: ['ml', 'models', modelId ?? '', 'detail'],
    enabled: !!modelId && createPipelineOpen,
    staleTime: 30_000,
    queryFn: async () => {
      const res = await fetch(`/api/ml/models/${encodeURIComponent(modelId!)}`);
      if (!res.ok) throw new Error(`model fetch failed (${res.status})`);
      return res.json();
    },
  });
  const modelName = modelDetailQuery.data?.model?.name ?? null;
  const bootstrapModel = modelId && modelName
    ? { modelId, modelName, alias: null, runId }
    : null;

  return (
    <div style={{ border: '1px solid var(--ws-border-light)', borderRadius: 4, background: 'var(--ws-bg-elevated)', overflow: 'hidden' }}>
      {/* Subtab strip */}
      <div style={{ display: 'flex', gap: 0, borderBottom: '1px solid var(--ws-border-light)' }}>
        <BatchSubtabButton active={tab === 'pipeline'} onClick={() => setTab('pipeline')}>
          Pipeline builder
        </BatchSubtabButton>
        <BatchSubtabButton active={tab === 'python'} onClick={() => setTab('python')}>
          Python transforms
        </BatchSubtabButton>
      </div>

      {/* Body */}
      <div style={{
        padding: '36px 24px 32px',
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
        gap: 8, textAlign: 'center',
      }}>
        {tab === 'pipeline' ? (
          <span style={{ display: 'inline-flex', alignItems: 'center' }}>
            {renderPipelineIcon(40)}
          </span>
        ) : <PythonIcon />}
        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ws-text)', marginTop: 4 }}>
          {tab === 'pipeline' ? 'Run this model in pipeline builder' : 'Run this model in Python transforms'}
        </div>
        <div style={{ fontSize: 12.5, color: 'var(--ws-text-secondary)', maxWidth: 580, lineHeight: 1.5 }}>
          {tab === 'pipeline'
            ? <>Configure and run batch inference with drag-and-drop column mapping and resource controls. <a href="#" onClick={(e) => e.preventDefault()} style={{ color: 'var(--ws-accent-primary)', textDecoration: 'underline' }}>Learn more.</a></>
            : <>Author a Python transform that imports the model artifact and runs predictions over the input dataset. <a href="#" onClick={(e) => e.preventDefault()} style={{ color: 'var(--ws-accent-primary)', textDecoration: 'underline' }}>Learn more.</a></>
          }
        </div>
        <button
          type="button"
          onClick={() => {
            // Only the pipeline sub-tab is wired today. The Python
            // transform path stays a no-op until that surface lands.
            if (tab === 'pipeline') setCreatePipelineOpen(true);
          }}
          style={{
            marginTop: 14,
            padding: '7px 14px',
            border: '1px solid var(--ws-border-strong)',
            background: 'var(--ws-bg-elevated)',
            color: 'var(--ws-text)',
            borderRadius: 3,
            fontSize: 12.5,
            fontWeight: 500,
            cursor: 'pointer',
            display: 'inline-flex', alignItems: 'center', gap: 6,
            fontFamily: 'inherit',
          }}
        >
          {tab === 'pipeline' ? 'Create a pipeline' : 'Create a transform'}
          <ExternalIcon />
        </button>
      </div>

      {createPipelineOpen && (
        <CreatePipelineDialog
          onClose={() => setCreatePipelineOpen(false)}
          bootstrapModel={bootstrapModel}
        />
      )}
    </div>
  );
}

function BatchSubtabButton({
  active, onClick, children,
}: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        padding: '10px 16px',
        background: 'transparent',
        border: 'none',
        borderBottom: active ? '2px solid var(--ws-accent-primary)' : '2px solid transparent',
        marginBottom: -1,
        fontFamily: 'inherit',
        fontSize: 12.5,
        fontWeight: active ? 600 : 500,
        color: active ? 'var(--ws-accent-primary)' : 'var(--ws-text-secondary)',
        cursor: 'pointer',
      }}
    >
      {children}
    </button>
  );
}

// ── Live inference expansion ────────────────────────────────────

function LiveInferenceQueryPanel({
  onRunQuery,
}: {
  /** Switches the parent MLModelDetail's top-tab state to
   *  'live-deployment'. Threaded down from MLModelDetail; the CTA is
   *  inert when omitted (e.g. when the Overview is rendered outside
   *  the tab shell in storybook / tests). */
  onRunQuery?: () => void;
}) {
  return (
    <div style={{
      border: '1px solid var(--ws-border-light)',
      borderRadius: 4,
      background: 'var(--ws-bg-subtle)',
      padding: '14px 18px',
      display: 'flex',
      alignItems: 'center',
      gap: 16,
    }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--ws-text)', marginBottom: 2 }}>
          Query live deployment
        </div>
        <div style={{ fontSize: 12, color: 'var(--ws-text-secondary)', lineHeight: 1.5 }}>
          Send requests to the live deployment endpoint to generate real-time predictions.
        </div>
      </div>
      <button
        type="button"
        onClick={onRunQuery}
        disabled={!onRunQuery}
        style={{
          padding: '7px 14px',
          border: '1px solid var(--ws-border-strong)',
          background: 'var(--ws-bg-elevated)',
          color: 'var(--ws-text)',
          borderRadius: 3,
          fontSize: 12.5,
          fontWeight: 500,
          cursor: onRunQuery ? 'pointer' : 'not-allowed',
          display: 'inline-flex', alignItems: 'center', gap: 6,
          fontFamily: 'inherit',
          flexShrink: 0,
        }}
      >
        Run query
        <ArrowRightIcon />
      </button>
    </div>
  );
}

// ── Inline icons ────────────────────────────────────────────────

function PythonIcon() {
  return (
    <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-tertiary)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 3h6a3 3 0 013 3v5H9a3 3 0 00-3 3v3H6a3 3 0 01-3-3V6a3 3 0 013-3z" />
      <path d="M15 21H9a3 3 0 01-3-3v-5h9a3 3 0 003-3V7h0a3 3 0 013 3v8a3 3 0 01-3 3z" />
      <circle cx="9" cy="7" r="0.6" fill="var(--ws-text-tertiary)" />
      <circle cx="15" cy="17" r="0.6" fill="var(--ws-text-tertiary)" />
    </svg>
  );
}

function ExternalIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 13L13 3M7 3h6v6" />
    </svg>
  );
}

function ArrowRightIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 8h10M9 4l4 4-4 4" />
    </svg>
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
        <div style={{ color: 'var(--ws-text-tertiary)', fontSize: 13 }}>
          Schema not available yet. Snapshot materialization is pending.
        </div>
      </Card>
    );
  }
  return (
    <Card title="Model API">
      <div style={stylePairGrid}>
        <SchemaColumn
          label={`Inputs (${api.inputs.length})`}
          parentName="input_df"
          columns={api.inputs}
        />
        <SchemaColumn
          label={`Outputs (${api.outputs.length})`}
          parentName="output_df"
          columns={api.outputs}
        />
      </div>
    </Card>
  );
}

function SchemaChevron({ expanded }: { expanded: boolean }) {
  return (
    <svg
      width="11" height="11" viewBox="0 0 16 16"
      fill="none" stroke="var(--ws-text-secondary)" strokeWidth="1.6"
      strokeLinecap="round" strokeLinejoin="round"
      style={{
        transform: expanded ? 'rotate(0deg)' : 'rotate(-90deg)',
        transition: 'transform 0.12s ease',
      }}
      aria-hidden="true"
    >
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}

function DatasetIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="var(--ws-text-secondary)" strokeWidth="1.4" aria-hidden="true">
      <rect x="2" y="2" width="12" height="12" rx="2" />
      <path d="M2 6h12M2 10h12M6 2v12" />
    </svg>
  );
}

function SchemaColumn({
  label, parentName, columns,
}: {
  label: string;
  parentName: string;
  columns: ModelApi['inputs'];
}) {
  const [expanded, setExpanded] = React.useState(true);
  return (
    <div>
      <div style={{ fontSize: 12, color: 'var(--ws-text-secondary)', marginBottom: 8, fontWeight: 500 }}>
        {label}
      </div>
      <div style={styleSchemaCard}>
        {/* Parent — the dataset envelope */}
        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          style={{
            ...styleSchemaParentRow,
            background: 'transparent',
            border: 'none',
            width: '100%',
            textAlign: 'left',
            cursor: 'pointer',
            fontFamily: 'inherit',
            borderBottom: expanded ? '1px solid var(--ws-bg-subtle)' : 'none',
          }}
        >
          <SchemaChevron expanded={expanded} />
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <DatasetIcon />
            <span>{parentName}</span>
          </span>
          <span style={styleSchemaTypeMuted}>
            <span style={styleSchemaBullet} />
            <span>Dataset</span>
          </span>
          <span style={styleRequired}>Required</span>
        </button>

        {/* Children — one row per column */}
        {expanded && (
          columns.length === 0 ? (
            <div style={{ padding: '10px 14px', color: 'var(--ws-text-tertiary)', fontSize: 12.5, fontStyle: 'italic' }}>
              (no columns)
            </div>
          ) : (
            columns.map((c, i) => (
              <div
                key={c.name}
                style={{
                  ...styleSchemaChildRow,
                  borderBottom: i === columns.length - 1 ? 'none' : '1px solid var(--ws-bg-subtle)',
                  paddingLeft: 38, // 14 (card edge) + 20 (chevron col) + 4 visual indent
                }}
              >
                <span /> {/* spacer for grid alignment with the chevron column */}
                <span>{c.name}</span>
                <span style={styleSchemaTypeMuted}>
                  <span style={styleSchemaBullet} />
                  <span>{c.type}</span>
                </span>
                <span style={styleRequired}>{c.nullable ? 'Optional' : 'Required'}</span>
              </div>
            ))
          )
        )}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// 3. Created from — Model Studio reference + input datasets
// ─────────────────────────────────────────────────────────────────

function DatasetLink({ dataset }: { dataset: { datasetId: string; datasetName: string | null; datasetFileId: string | null; snapshotVersion: number } }) {
  const { navigateTo } = useWorkspace();

  const open = (ev: React.MouseEvent) => {
    ev.preventDefault();
    // Open the dataset in its integral DataAssetView (kind 'dataset'), the same
    // detail view it opens to everywhere else — not the Datasets-tab browser.
    navigateTo({
      type: 'media-set',
      label: dataset.datasetName ?? 'Dataset',
      deepState: {
        kind: 'dataset',
        mediaSetFileId: dataset.datasetFileId ?? null,
        mediaSetName: dataset.datasetName ?? 'Dataset',
        datasetId: dataset.datasetId,
      },
    });
  };

  const label = dataset.datasetName ?? `${dataset.datasetId.slice(0, 8)}…`;
  const tooltip = dataset.datasetName
    ? `${dataset.datasetName} (${dataset.datasetId})`
    : dataset.datasetId;

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }} title={tooltip}>
      <span style={{ display: 'inline-flex', alignItems: 'center' }}>
        {renderDatasetIcon(14)}
      </span>
      <a
        href="#"
        onClick={open}
        style={{
          color: 'var(--ws-accent-primary)',
          textDecoration: 'none',
          fontWeight: 500,
          cursor: 'pointer',
        }}
        onMouseEnter={(e) => { (e.currentTarget as HTMLAnchorElement).style.textDecoration = 'underline'; }}
        onMouseLeave={(e) => { (e.currentTarget as HTMLAnchorElement).style.textDecoration = 'none'; }}
      >
        {label}
      </a>
      <span style={{ color: 'var(--ws-text-tertiary)', fontVariantNumeric: 'tabular-nums' }}>
        · v{dataset.snapshotVersion}
      </span>
    </div>
  );
}

function CreatedFromCard({ detail }: { detail: RunDetailResponse }) {
  const info = deriveCreatedFrom(detail);
  return (
    <Card title="Created from">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--ws-accent-info)" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" />
          </svg>
          <span style={{ fontSize: 13, color: 'var(--ws-text)', fontWeight: 500 }}>
            {info.source.label}
          </span>
        </div>
        <div>
          <div style={{ fontSize: 12, color: 'var(--ws-text-secondary)', marginBottom: 6 }}>
            Input datasets ({info.inputDatasets.length})
          </div>
          {info.inputDatasets.length === 0 ? (
            <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary)', fontStyle: 'italic' }}>
              No datasets attached
            </div>
          ) : info.inputDatasets.map((d) => (
            <DatasetLink key={d.datasetId} dataset={d} />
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
        <div style={{ marginTop: 12, fontSize: 12, color: 'var(--ws-text-tertiary)' }}>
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
      <span style={{ color: 'var(--ws-text-secondary)', fontSize: 12, marginRight: 6 }}>{label}:</span>
      <span style={{ color: 'var(--ws-text)', fontWeight: 500, fontSize: 13, fontFamily: mono ? 'ui-monospace, monospace' : undefined }}>
        {value}
      </span>
    </span>
  );
}

function Divider() {
  return <span style={{ color: 'var(--ws-border-strong)' }}>|</span>;
}

// ─────────────────────────────────────────────────────────────────
// 5. Files — table of named artifacts
// ─────────────────────────────────────────────────────────────────

function ModelFilesCard({ detail }: { detail: RunDetailResponse }) {
  const files = deriveModelFiles(detail);
  const runId = detail.run.id;
  return (
    <Card
      title="Files"
      action={files.length > 0 ? <DownloadAllButton runId={runId} /> : undefined}
    >
      {files.length === 0 ? (
        <div style={{ color: 'var(--ws-text-tertiary)', fontSize: 13 }}>
          No artifacts uploaded yet. They'll appear here once the training run completes.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', padding: '8px 0', fontSize: 11, fontWeight: 600, letterSpacing: 0.4, color: 'var(--ws-text-tertiary)', borderBottom: '1px solid var(--ws-border)' }}>
            <span>FILE PATH</span>
            <span>SIZE</span>
          </div>
          {files.map((f) => <FileRow key={f.uri} file={f} />)}
        </div>
      )}
    </Card>
  );
}

function DownloadAllButton({ runId }: { runId: string }) {
  const [busy, setBusy] = React.useState(false);

  const handle = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/ml/runs/${encodeURIComponent(runId)}/files-zip`);
      if (!res.ok) {
        const body = await res.json().catch(() => ({} as any));
        throw new Error(body?.message || body?.error || `download failed (${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const disposition = res.headers.get('Content-Disposition') ?? '';
      const m = /filename="([^"]+)"/.exec(disposition);
      const filename = m?.[1] ?? `run-${runId.slice(0, 8)}-files.zip`;
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err: any) {
      console.error('[Files download] failed:', err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={handle}
      disabled={busy}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        padding: '5px 12px',
        border: '1px solid var(--ws-border-light)',
        borderRadius: 4,
        background: 'var(--ws-bg-elevated)',
        color: busy ? 'var(--ws-text-tertiary)' : 'var(--ws-text)',
        fontSize: 12,
        fontWeight: 500,
        cursor: busy ? 'wait' : 'pointer',
        whiteSpace: 'nowrap',
      }}
    >
      <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="8" cy="8" r="6.5" fill="var(--ws-text-secondary)" stroke="none" />
        <path d="M8 5v4.5M5.5 8L8 10.5 10.5 8" stroke="var(--ws-text-on-accent)" />
      </svg>
      {busy ? 'Preparing…' : 'Download'}
    </button>
  );
}

function FileRow({ file }: { file: FileEntry }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', padding: '10px 0', fontSize: 13, borderBottom: '1px solid var(--ws-border-subtle)', alignItems: 'center' }}>
      <span style={{ color: 'var(--ws-text)', fontFamily: 'ui-monospace, monospace', fontSize: 12.5 }}>
        {file.name}
      </span>
      <span style={{ color: 'var(--ws-text-secondary)' }}>{formatFileSize(file.sizeBytes)}</span>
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
      <section className={wiz.wizCard}>
        <h3 className={wiz.wizCardHeading}>Loading run details…</h3>
        <div style={{ color: 'var(--ws-text-tertiary)', fontSize: 13 }}>
          Fetching metrics, artifacts, and schema for the selected run.
        </div>
      </section>
    </div>
  );
}

function RunResultsError({ message }: { message?: string }) {
  return (
    <div style={stylePanel}>
      <section className={wiz.wizCard}>
        <h3 className={wiz.wizCardHeading}>Run details unavailable</h3>
        <div style={{ color: 'var(--ws-accent-error)', fontSize: 13 }}>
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
  /** Switches the parent MLModelDetail's top-tab state to
   *  'live-deployment'. Wired to the Live inference "Run query" CTA in
   *  the "Using this model" card. Optional so this panel can also be
   *  rendered from contexts that don't own a tab state (storybook). */
  onNavigateToLiveDeployment?: () => void;
}

export default function RunResultsPanel({
  runId, onNavigateToLiveDeployment,
}: RunResultsPanelProps) {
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
      <UsingThisModelCard
        runId={runId}
        modelId={data.run.model_id}
        onNavigateToLiveDeployment={onNavigateToLiveDeployment}
      />
      <ModelApiCard detail={data} />
      <CreatedFromCard detail={data} />
      <VersionNotesCard detail={data} />
      <ModelFilesCard detail={data} />
      <InferenceConfigCard detail={data} />
    </div>
  );
}
